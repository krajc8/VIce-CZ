import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { t } from '../shared/i18n';
import type { ActionResult, Lang, PortInfo, SaveBackup, SaveFolder, SavePack, SavePackList } from '../shared/types';
import { dirStats, errorText, exists, gameRunning, isDir, isRecord, listDirs, readJson, samePath, str, writeJson } from './fsutil';
import { UA } from './net';

const META = 'backup.json';

/** Uloženia sa porovnávajú podľa priečinka: viac portov môže zdieľať jeden (napr. VODKA a hra v C:\Games\GTA-VI\data). */
function key(dir: string): string {
  return path.resolve(dir).toLowerCase();
}

export async function saveFolders(ports: readonly PortInfo[]): Promise<SaveFolder[]> {
  const byPath = new Map<string, SaveFolder>();
  for (const p of ports) {
    const k = key(p.savesDir);
    const known = byPath.get(k);
    if (known) {
      known.ports.push(p.dir);
      known.portNames.push(p.name);
      continue;
    }
    const ok = await isDir(p.savesDir);
    const st = ok ? await dirStats(p.savesDir) : { files: 0, size: 0, modified: 0 };
    byPath.set(k, {
      dir: p.savesDir,
      ports: [p.dir],
      portNames: [p.name],
      exists: ok,
      files: st.files,
      size: st.size,
      modified: st.modified > 0 ? new Date(st.modified).toISOString() : '',
    });
  }
  return [...byPath.values()];
}

/** Priečinok uložení musí patriť niektorému nájdenému portu (renderer nemôže podstrčiť ľubovoľnú cestu). */
function folderOf(ports: readonly PortInfo[], dir: string): { dir: string; name: string } | null {
  const hit = ports.filter((p) => samePath(p.savesDir, dir));
  const first = hit[0];
  return first ? { dir: first.savesDir, name: hit.map((p) => p.name).join(' / ') } : null;
}

// ---------- zálohy ----------

export class Backups {
  constructor(private readonly root: string) {}

  async list(): Promise<SaveBackup[]> {
    const out: SaveBackup[] = [];
    for (const dir of await listDirs(this.root)) {
      const meta = await readJson(path.join(dir, META));
      const st = await dirStats(path.join(dir, 'saves'));
      out.push({
        id: path.basename(dir),
        createdAt: isRecord(meta) ? str(meta['createdAt']) : '',
        note: isRecord(meta) ? str(meta['note']) : '',
        source: isRecord(meta) ? str(meta['source']) : '',
        files: st.files,
        size: st.size,
      });
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async make(src: string, note: string): Promise<string> {
    const now = new Date();
    let id = now.toISOString().replace(/[:.]/g, '-');
    while (exists(path.join(this.root, id))) id += '_';
    const dir = path.join(this.root, id);
    await fs.mkdir(dir, { recursive: true });
    await fs.cp(src, path.join(dir, 'saves'), { recursive: true });
    await writeJson(path.join(dir, META), { createdAt: now.toISOString(), note, source: src });
    return id;
  }

  /** Zálohuje priečinok, len ak v ňom niečo je. */
  async makeIfAny(src: string, note: string): Promise<boolean> {
    if ((await dirStats(src)).files === 0) return false;
    await this.make(src, note);
    return true;
  }

  dirOf(id: string): string | null {
    return /^[\w-]+$/.test(id) && exists(path.join(this.root, id, 'saves')) ? path.join(this.root, id) : null;
  }

  async remove(id: string): Promise<boolean> {
    const dir = this.dirOf(id);
    if (!dir) return false;
    await fs.rm(dir, { recursive: true, force: true });
    return true;
  }

  /**
   * Prevezme zálohy starého programu VIce-CZ-SK Launcher (<staré>\<build>\<čas>\{saves, backup.json}).
   * Pôvodné sa nemažú. Robí sa raz (značka imported-launcher.txt).
   */
  async importOld(oldRoot: string): Promise<number> {
    const mark = path.join(this.root, '..', 'imported-launcher.txt');
    if (exists(mark) || !(await isDir(oldRoot))) return 0;
    let n = 0;
    for (const build of await listDirs(oldRoot)) {
      for (const b of await listDirs(build)) {
        if (!(await isDir(path.join(b, 'saves')))) continue;
        const meta = await readJson(path.join(b, META));
        const id = `old-${path.basename(build)}-${path.basename(b)}`.replace(/[^\w-]+/g, '_');
        const dest = path.join(this.root, id);
        if (exists(dest)) continue;
        await fs.mkdir(dest, { recursive: true });
        await fs.cp(path.join(b, 'saves'), path.join(dest, 'saves'), { recursive: true });
        const note = isRecord(meta) ? str(meta['note']) : '';
        await writeJson(path.join(dest, META), {
          createdAt: isRecord(meta) ? str(meta['createdAt']) : '',
          note: `${path.basename(build).replace(/-[^-]*$/, '')}: ${note}`,
          source: isRecord(meta) ? str(meta['source']) : '',
        });
        n += 1;
      }
    }
    await fs.mkdir(path.dirname(mark), { recursive: true });
    await fs.writeFile(mark, `${new Date().toISOString()} ${n}\n`);
    return n;
  }
}

/** Nahradí obsah priečinka `to` kópiou `from`. Kópia sa robí vedľa, pri chybe ostane cieľ nedotknutý. */
async function replaceDir(from: string, to: string): Promise<void> {
  const tmp = `${to}.vicecz-new`;
  await fs.rm(tmp, { recursive: true, force: true });
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.cp(from, tmp, { recursive: true });
  await fs.rm(to, { recursive: true, force: true });
  await fs.rename(tmp, to);
}

export async function transferSaves(ports: readonly PortInfo[], backups: Backups, from: string, to: string, L: Lang): Promise<ActionResult> {
  const a = folderOf(ports, from);
  const b = folderOf(ports, to);
  if (!a || !b) return { ok: false, message: t(L, 'unknownFolder') };
  if (samePath(a.dir, b.dir)) return { ok: false, message: t(L, 'sameFolder', { a: a.name, b: b.name }) };
  const st = await dirStats(a.dir);
  if (st.files === 0) return { ok: false, message: t(L, 'noSaves', { name: a.name }) };
  if (await gameRunning()) return { ok: false, message: t(L, 'gameRunning') };
  try {
    const kept = await backups.makeIfAny(b.dir, `${b.name}: ${t(L, 'noteTransfer', { a: a.name })}`);
    await replaceDir(a.dir, b.dir);
    return { ok: true, message: t(L, 'transferDone', { a: a.name, b: b.name, n: st.files }) + (kept ? t(L, 'transferKept', { b: b.name }) : '') };
  } catch (e) {
    return { ok: false, message: t(L, 'transferFailed', { e: errorText(e) }) };
  }
}

export async function backupSaves(ports: readonly PortInfo[], backups: Backups, dir: string, L: Lang): Promise<ActionResult> {
  const f = folderOf(ports, dir);
  if (!f) return { ok: false, message: t(L, 'unknownFolder') };
  try {
    if (!(await backups.makeIfAny(f.dir, `${f.name}: ${t(L, 'noteManual')}`))) return { ok: false, message: t(L, 'noSaves', { name: f.name }) };
    return { ok: true, message: t(L, 'backupDone') };
  } catch (e) {
    return { ok: false, message: t(L, 'backupFailed', { e: errorText(e) }) };
  }
}

export async function restoreBackup(ports: readonly PortInfo[], backups: Backups, id: string, dir: string, L: Lang): Promise<ActionResult> {
  const src = backups.dirOf(id);
  if (!src) return { ok: false, message: t(L, 'backupNotFound') };
  const f = folderOf(ports, dir);
  if (!f) return { ok: false, message: t(L, 'unknownFolder') };
  if (await gameRunning()) return { ok: false, message: t(L, 'gameRunning') };
  try {
    await backups.makeIfAny(f.dir, `${f.name}: ${t(L, 'noteRestore')}`);
    await replaceDir(path.join(src, 'saves'), f.dir);
    return { ok: true, message: t(L, 'restoreDone') };
  } catch (e) {
    return { ok: false, message: t(L, 'restoreFailed', { e: errorText(e) }) };
  }
}

// ---------- hotové uložené hry z GitHubu (zoznam Americas Launchera) ----------

const PACK_REPO = 'isaac-btw/AmericasLauncher';
const PACK_RAW = `https://raw.githubusercontent.com/${PACK_REPO}/main/saves/`;
const PACK_API = `https://api.github.com/repos/${PACK_REPO}/contents/saves`;
const PACK_MAX_BYTES = 100 * 1024 * 1024;
const HEADERS: Readonly<Record<string, string>> = { 'User-Agent': UA };

let packCache: SavePack[] = [];

export function validPackName(n: string): boolean {
  return /\.zip$/i.test(n) && !/[\\/]|\.\./.test(n) && n.length < 200;
}

async function fetchPackList(): Promise<SavePack[]> {
  // API dá aj veľkosti; pri vyčerpanom limite (60/h bez tokenu) poslúži index.json z raw.githubusercontent.com
  try {
    const res = await fetch(PACK_API, { headers: { ...HEADERS, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20_000) });
    if (res.ok) {
      const data: unknown = await res.json();
      if (Array.isArray(data)) {
        const out: SavePack[] = [];
        for (const e of data) {
          if (!isRecord(e) || e['type'] !== 'file') continue;
          const name = str(e['name']);
          if (validPackName(name)) out.push({ name, size: typeof e['size'] === 'number' ? e['size'] : 0 });
        }
        if (out.length > 0) return out;
      }
    }
  } catch {
    // skúsime index.json
  }
  const res = await fetch(`${PACK_RAW}index.json`, { headers: HEADERS, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data: unknown = await res.json();
  if (!Array.isArray(data)) throw new Error('index.json');
  return data.filter((n): n is string => typeof n === 'string' && validPackName(n)).map((name) => ({ name, size: 0 }));
}

export async function savePacks(refresh: boolean, L: Lang): Promise<SavePackList> {
  const base = { source: 'Americas Launcher (isaac-btw)', sourceUrl: `https://github.com/${PACK_REPO}/tree/main/saves` };
  if (packCache.length > 0 && !refresh) return { ...base, packs: packCache, error: '' };
  try {
    packCache = (await fetchPackList()).sort((a, b) => a.name.localeCompare(b.name, L, { numeric: true }));
    return { ...base, packs: packCache, error: '' };
  } catch (e) {
    return { ...base, packs: packCache, error: t(L, 'packListFailed', { e: errorText(e) }) };
  }
}

const SYSTEM_TAR = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe');

function tar(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(SYSTEM_TAR, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, out, stderr) => {
      if (err) reject(new Error(`tar: ${stderr.trim() || err.message}`));
      else resolve(out);
    });
  });
}

/** Rozbalí ZIP do tmp a vráti priečinok saves z neho. Cesty v ZIP-e sa overia pred rozbalením. */
export async function unpackSaveZip(zip: string, tmp: string): Promise<string> {
  const entries = (await tar(['-tf', zip])).split(/\r?\n/).filter((l) => l.trim() !== '');
  const bad = entries.find((e) => path.isAbsolute(e) || /^[a-z]:/i.test(e) || e.split(/[\\/]/).includes('..'));
  if (bad !== undefined) throw new Error(`ZIP: ${bad}`);
  const out = path.join(tmp, 'x');
  await fs.mkdir(out, { recursive: true });
  await tar(['-xf', zip, '-C', out]);
  // ZIP má vnútri priečinok „saves“ (niekde o úroveň nižšie); ak chýba, berie sa koreň
  let saves = out;
  for (const cand of [path.join(out, 'saves'), ...(await listDirs(out)).map((d) => path.join(d, 'saves'))]) {
    if (await isDir(cand)) {
      saves = cand;
      break;
    }
  }
  if ((await dirStats(saves)).files === 0) throw new Error('ZIP bez uložených súborov');
  return saves;
}

async function fetchPack(name: string, tmp: string): Promise<string> {
  const res = await fetch(PACK_RAW + encodeURIComponent(name), { headers: HEADERS, signal: AbortSignal.timeout(5 * 60_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength > PACK_MAX_BYTES) throw new Error('> 100 MB');
  if (buf.subarray(0, 2).toString('latin1') !== 'PK') throw new Error('nie je ZIP');
  const zip = path.join(tmp, 'pack.zip');
  await fs.writeFile(zip, buf);
  return unpackSaveZip(zip, tmp);
}

/** Nainštaluje hotovú uloženú hru do vybraných priečinkov uložení. Súčasné uloženia sa pred výmenou zálohujú. */
export async function installSavePack(ports: readonly PortInfo[], backups: Backups, name: string, dirs: readonly string[], L: Lang): Promise<ActionResult> {
  if (!validPackName(name)) return { ok: false, message: t(L, 'packBadName') };
  const targets = dirs.map((d) => folderOf(ports, d)).filter((f): f is { dir: string; name: string } => f !== null);
  if (targets.length === 0) return { ok: false, message: t(L, 'unknownFolder') };
  if (await gameRunning()) return { ok: false, message: t(L, 'gameRunning') };
  const label = name.replace(/\.zip$/i, '');
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'vicecz-save-'));
  try {
    const src = await fetchPack(name, tmp);
    for (const f of targets) {
      await backups.makeIfAny(f.dir, `${f.name}: ${t(L, 'notePack', { n: label })}`);
      await replaceDir(src, f.dir);
    }
    return { ok: true, message: t(L, 'packDone', { name: label, ports: targets.map((f) => f.name).join(', ') }) };
  } catch (e) {
    return { ok: false, message: t(L, 'packFailed', { e: errorText(e) }) };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
  }
}
