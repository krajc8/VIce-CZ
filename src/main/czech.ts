import { app } from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { t } from '../shared/i18n';
import type { ActionResult, CzechInfo, CzechState, Lang, PortInfo, Progress } from '../shared/types';
import { APP_REPO } from './repo';
import { errorText, exists, gameRunning, isDir, isRecord, num, readJson, sha256File, stamp, str } from './fsutil';
import { download, fetchJson } from './net';
import { bogdyRoot } from './ports';

/**
 * Čeština sa vydáva na GitHube v repozitári programu ako vydanie so značkou `cestina`
 * (prerelease, súbory sa pri novej verzii prepíšu): cestina.json, lt_ui.bin, lt_hook.dll.
 * cestina.json obsahuje verziu, štatistiku a SHA-256 oboch súborov.
 */
const RELEASE_BASE = `https://github.com/${APP_REPO}/releases/download/cestina`;
const HOOK = 'lt_hook.dll';
/** Hook upravený pre VIctory Bogdy (pozná obraz hry `bogdy-image-*.dll`); v porte sa volá tiež lt_hook.dll. */
const BOGDY_HOOK = 'lt_hook_bogdy.dll';
/** Značka v %LOCALAPPDATA%\VIctoryBogdy: čeština bola zapnutá, po aktualizácii portu sa doinštaluje. */
const BOGDY_MARK = 'vice-cz-cestina.txt';
const PACK = 'lt_ui.bin';
const DISABLED_HOOK = 'CZ-disabled-lt_hook.dll';
/** Značka v priečinku portu: SHA-256 hooku, ktorý tam nainštaloval tento program (aj keď vydanie má už novší hook). */
const OWN_MARK = 'vice-cz-cestina.json';

async function ownHookSha(port: PortInfo): Promise<string> {
  const v = await readJson(path.join(port.dir, OWN_MARK));
  return isRecord(v) ? str(v['hookSha256']) : '';
}

interface Manifest {
  version: string;
  date: string;
  totalTexts: number;
  fixedTexts: number;
  checkedKeys: number;
  ltUiSha256: string;
  ltUiSize: number;
  hookSha256: string;
  hookSize: number;
  /** '' = vydanie ešte nemá hook pre Bogdy. */
  bogdyHookSha256: string;
  bogdyHookSize: number;
}

function parseManifest(v: unknown): Manifest | null {
  if (!isRecord(v)) return null;
  const m: Manifest = {
    version: str(v['version']),
    date: str(v['date']),
    totalTexts: num(v['totalTexts']),
    fixedTexts: num(v['fixedTexts']),
    checkedKeys: num(v['checkedKeys']),
    ltUiSha256: str(v['ltUiSha256']).toLowerCase(),
    ltUiSize: num(v['ltUiSize']),
    hookSha256: str(v['hookSha256']).toLowerCase(),
    hookSize: num(v['hookSize']),
    bogdyHookSha256: str(v['bogdyHookSha256']).toLowerCase(),
    bogdyHookSize: num(v['bogdyHookSize']),
  };
  if (!/^[0-9a-f]{64}$/.test(m.bogdyHookSha256)) m.bogdyHookSha256 = '';
  return m.version && /^[0-9a-f]{64}$/.test(m.ltUiSha256) && /^[0-9a-f]{64}$/.test(m.hookSha256) ? m : null;
}

/** Vo vývojovom režime sa dá skúšať s lokálnym balíkom (výstup `npm run cestina` v priečinku cestina-release). */
function localDir(): string | null {
  const env = process.env['VICECZ_CZECH_DIR'];
  if (env) return env;
  return app.isPackaged ? null : path.join(app.getAppPath(), 'cestina-release');
}

function cacheRoot(): string {
  return path.join(app.getPath('userData'), 'cestina');
}

let manifestCache: { at: number; m: Manifest | null; error: string } | null = null;

async function loadManifest(force: boolean): Promise<{ m: Manifest | null; error: string }> {
  if (!force && manifestCache && Date.now() - manifestCache.at < 10 * 60_000) return manifestCache;
  let m: Manifest | null = null;
  let error = '';
  const local = localDir();
  if (local && exists(path.join(local, 'cestina.json'))) {
    m = parseManifest(await readJson(path.join(local, 'cestina.json')));
  } else {
    try {
      m = parseManifest(await fetchJson(`${RELEASE_BASE}/cestina.json`));
      if (m) await fs.writeFile(path.join(await ensureDir(cacheRoot()), 'cestina.json'), JSON.stringify(m, null, 2));
    } catch (e) {
      error = errorText(e);
      // offline: posledná známa verzia
      m = parseManifest(await readJson(path.join(cacheRoot(), 'cestina.json')));
    }
  }
  manifestCache = { at: Date.now(), m, error };
  return manifestCache;
}

async function ensureDir(d: string): Promise<string> {
  await fs.mkdir(d, { recursive: true });
  return d;
}

export async function czechInfo(force: boolean): Promise<CzechInfo> {
  const { m, error } = await loadManifest(force);
  return {
    available: m !== null,
    version: m?.version ?? '',
    date: m?.date ?? '',
    totalTexts: m?.totalTexts ?? 0,
    fixedTexts: m?.fixedTexts ?? 0,
    checkedKeys: m?.checkedKeys ?? 0,
    error,
  };
}

/** Port vie načítať lt_hook.dll z priečinka mods (VODKA, LarpCity, VIctory a porty s priečinkom mods). */
async function supported(port: PortInfo): Promise<boolean> {
  return port.kind !== 'other' || (await isDir(port.modsDir));
}

/** SHA-256 hooku, ktorý patrí do portu ('' = vydanie preň hook nemá). */
function hookShaFor(m: Manifest, port: PortInfo): string {
  return port.kind === 'bogdy' ? m.bogdyHookSha256 : m.hookSha256;
}

function bogdyMark(): string | null {
  const r = bogdyRoot();
  return r ? path.join(r, BOGDY_MARK) : null;
}

export async function czechState(port: PortInfo): Promise<CzechState> {
  if (!(await supported(port))) return 'unsupported';
  const hook = path.join(port.modsDir, HOOK);
  if (!exists(hook)) return exists(path.join(port.dir, DISABLED_HOOK)) ? 'disabled' : 'none';
  const { m } = await loadManifest(false);
  if (!m) return 'current';
  if (port.kind === 'bogdy' && !m.bogdyHookSha256) return 'unsupported';
  const own = await sha256File(hook);
  // pôvodný hook v porte Bogdy je naša staršia inštalácia – nahradí sa hookom pre Bogdy
  const ours = own === hookShaFor(m, port) || (port.kind === 'bogdy' && own === m.hookSha256) || (own !== null && own === (await ownHookSha(port)));
  if (!ours) return 'foreign';
  if (own !== hookShaFor(m, port)) return 'outdated';
  const pack = [path.join(port.dir, 'packs', PACK), path.join(port.modsDir, PACK)].find(exists);
  if (!pack) return 'outdated';
  return (await sha256File(pack)) === m.ltUiSha256 ? 'current' : 'outdated';
}

/** Súbory češtiny v lokálnej cache (stiahne a overí, ak chýbajú). */
async function ensureFiles(m: Manifest, bogdy: boolean, L: Lang, taskId: string, sink: (p: Progress) => void): Promise<{ pack: string; hook: string }> {
  const hookName = bogdy ? BOGDY_HOOK : HOOK;
  const local = localDir();
  if (local && exists(path.join(local, PACK))) return { pack: path.join(local, PACK), hook: path.join(local, hookName) };
  const dir = await ensureDir(path.join(cacheRoot(), m.version.replace(/[^\w.-]/g, '_')));
  const files: ReadonlyArray<{ name: string; sha: string; size: number }> = [
    { name: PACK, sha: m.ltUiSha256, size: m.ltUiSize },
    bogdy ? { name: BOGDY_HOOK, sha: m.bogdyHookSha256, size: m.bogdyHookSize } : { name: HOOK, sha: m.hookSha256, size: m.hookSize },
  ];
  for (const f of files) {
    const dest = path.join(dir, f.name);
    if ((await sha256File(dest)) === f.sha) continue;
    const tmp = `${dest}.part`;
    const got = await download(`${RELEASE_BASE}/${f.name}`, tmp, f.size, (received, total) =>
      sink({ taskId, message: t(L, 'downloading', { name: f.name }), received, total }),
    );
    if (got !== f.sha) {
      await fs.rm(tmp, { force: true });
      throw new Error(t(L, 'errChecksum'));
    }
    await fs.rename(tmp, dest);
  }
  // staré verzie z cache preč
  for (const e of await fs.readdir(cacheRoot(), { withFileTypes: true })) {
    if (e.isDirectory() && path.join(cacheRoot(), e.name) !== dir) {
      await fs.rm(path.join(cacheRoot(), e.name), { recursive: true, force: true });
    }
  }
  return { pack: path.join(dir, PACK), hook: path.join(dir, hookName) };
}

/** Rovnaké rozmiestnenie ako launcher: hook do mods\, lt_ui.bin do packs\, mods\ a koreňa portu. */
export async function installCzech(port: PortInfo, L: Lang, taskId: string, sink: (p: Progress) => void): Promise<ActionResult> {
  if (await gameRunning()) return { ok: false, message: t(L, 'gameRunning') };
  if (!(await supported(port))) return { ok: false, message: t(L, 'czechUnsupported') };
  const { m } = await loadManifest(false);
  if (!m) return { ok: false, message: t(L, 'czechNotPublished') };
  if (port.kind === 'bogdy' && !m.bogdyHookSha256) return { ok: false, message: t(L, 'czechNoBogdy') };
  const hookSha = hookShaFor(m, port);
  try {
    const src = await ensureFiles(m, port.kind === 'bogdy', L, taskId, sink);
    const packs = path.join(port.dir, 'packs');
    await fs.mkdir(port.modsDir, { recursive: true });
    await fs.mkdir(packs, { recursive: true });
    for (const dest of [path.join(packs, PACK), path.join(port.dir, PACK), path.join(port.modsDir, PACK)]) {
      if (exists(dest) && !exists(`${dest}.cz-backup`) && (await sha256File(dest)) !== m.ltUiSha256) {
        await fs.copyFile(dest, `${dest}.cz-backup`);
      }
      await fs.copyFile(src.pack, dest);
    }
    const hook = path.join(port.modsDir, HOOK);
    if (exists(hook)) {
      const old = await sha256File(hook);
      if (old !== hookSha && old !== m.hookSha256) await fs.copyFile(hook, `${hook}.bak-${stamp()}`);
    }
    await fs.copyFile(src.hook, hook);
    if ((await sha256File(hook)) !== hookSha) throw new Error(t(L, 'errChecksum'));
    await fs.rm(path.join(port.dir, DISABLED_HOOK), { force: true });
    await fs.writeFile(path.join(port.dir, OWN_MARK), JSON.stringify({ version: m.version, hookSha256: hookSha }, null, 2));
    const mark = port.kind === 'bogdy' ? bogdyMark() : null;
    if (mark) await fs.writeFile(mark, `${m.version}\n${port.dir}\n`);
    return { ok: true, message: t(L, 'czechDone') };
  } catch (e) {
    return { ok: false, message: t(L, 'errInstall', { e: errorText(e) }) };
  }
}

/** Vypne češtinu (hook sa len odloží, dá sa znova zapnúť). */
export async function disableCzech(port: PortInfo, L: Lang): Promise<ActionResult> {
  if (await gameRunning()) return { ok: false, message: t(L, 'gameRunning') };
  const hook = path.join(port.modsDir, HOOK);
  if (!exists(hook)) return { ok: true, message: t(L, 'czechDisabled') };
  try {
    const target = path.join(port.dir, DISABLED_HOOK);
    await fs.rm(target, { force: true });
    await fs.rename(hook, target);
    const mark = port.kind === 'bogdy' ? bogdyMark() : null;
    if (mark) await fs.rm(mark, { force: true });
    return { ok: true, message: t(L, 'czechDisabled') };
  } catch (e) {
    return { ok: false, message: t(L, 'errInstall', { e: errorText(e) }) };
  }
}

export interface AutoResult {
  version: string;
  /** Porty, do ktorých sa nová verzia nainštalovala. */
  installed: string[];
  /** Nová verzia čaká, lebo beží hra. */
  waiting: boolean;
}

/** Porty so staršou češtinou aktualizuje (len keď hra nebeží). Novú verziu Bogdy doinštaluje, ak tam čeština bola. */
export async function autoUpdateCzech(ports: readonly PortInfo[], L: Lang, sink: (p: Progress) => void): Promise<AutoResult> {
  const { m } = await loadManifest(true);
  const out: AutoResult = { version: m?.version ?? '', installed: [], waiting: false };
  if (!m) return out;
  const todo: PortInfo[] = [];
  for (const p of ports) {
    const st = await czechState(p);
    const mark = p.kind === 'bogdy' ? bogdyMark() : null;
    const bogdyNew = st === 'none' && mark !== null && exists(mark) && m.bogdyHookSha256 !== '';
    if (st === 'outdated' || bogdyNew) todo.push(p);
  }
  if (todo.length === 0) return out;
  if (await gameRunning()) return { ...out, waiting: true };
  for (const p of todo) {
    const r = await installCzech(p, L, 'czech-auto', sink);
    if (r.ok) out.installed.push(p.name);
  }
  return out;
}
