import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, promises as fs } from 'node:fs';
import path from 'node:path';

export function exists(p: string): boolean {
  return existsSync(p);
}

export async function isDir(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

export async function listDirs(root: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(root, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => path.join(root, e.name));
  } catch {
    return [];
  }
}

export async function listFiles(root: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(root, { withFileTypes: true });
    return entries.filter((e) => e.isFile()).map((e) => e.name);
  } catch {
    return [];
  }
}

export async function readText(p: string): Promise<string | null> {
  try {
    return (await fs.readFile(p, 'utf8')).replace(/^﻿/, '');
  } catch {
    return null;
  }
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export async function readJson(p: string): Promise<unknown> {
  const t = await readText(p);
  if (t === null) return null;
  try {
    return JSON.parse(t) as unknown;
  } catch {
    return null;
  }
}

/** Zápis cez dočasný súbor, aby sa pri páde nepoškodil pôvodný. */
export async function writeJson(p: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmp, p);
}

export function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

export function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

export function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** SHA-256 súboru (malými písmenami), null ak súbor neexistuje. */
export async function sha256File(p: string): Promise<string | null> {
  try {
    await fs.access(p);
  } catch {
    return null;
  }
  return new Promise<string>((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(p)
      .on('data', (c) => h.update(c))
      .on('error', reject)
      .on('end', () => resolve(h.digest('hex')));
  });
}

export function stamp(): string {
  const d = new Date();
  const z = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function samePath(a: string, b: string): boolean {
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}

/** child leží vnútri parent (alebo je to ten istý priečinok). */
export function isInside(parent: string, child: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function run(file: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, [...args], { windowsHide: true, maxBuffer: 32 * 1024 * 1024 }, (err, out, stderr) => {
      if (err) reject(new Error(`${path.basename(file)}: ${String(stderr).trim() || err.message}`));
      else resolve(String(out));
    });
  });
}

/** Bežiace procesy (názvy .exe malými písmenami). */
export async function runningProcesses(): Promise<Set<string>> {
  try {
    const out = await run('tasklist.exe', ['/fo', 'csv', '/nh']);
    const names = new Set<string>();
    for (const line of out.split(/\r?\n/)) {
      const m = /^"([^"]+)"/.exec(line);
      if (m?.[1]) names.add(m[1].toLowerCase());
    }
    return names;
  } catch {
    return new Set();
  }
}

const GAME_PROCESS = /^(game_scarlett_master|larp|yotikz|vodka(-[\w]+)?|victory[\w-]*|nvictory[\w-]*)\.exe$/;

/** Beží hra alebo niektorý port? Vtedy sa súbory češtiny ani uloženia nemenia. */
export async function gameRunning(): Promise<boolean> {
  // skúška (npm run smoke) pracuje len s falošnými portmi – skutočná hra jej neprekáža
  if (process.env['VICECZ_SMOKE']) return false;
  for (const name of await runningProcesses()) {
    // okná launcherov (vodka-launcher.exe, VIctory-Bogdy-Launcher.exe) nie sú hra
    if (GAME_PROCESS.test(name) && !name.includes('launcher')) return true;
  }
  return false;
}

export interface DirStats {
  files: number;
  size: number;
  modified: number;
}

export async function dirStats(dir: string): Promise<DirStats> {
  let files = 0;
  let size = 0;
  let modified = 0;
  const walk = async (d: string): Promise<void> => {
    let entries;
    try {
      entries = await fs.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) {
        const st = await fs.stat(p).catch(() => null);
        if (!st) continue;
        files += 1;
        size += st.size;
        modified = Math.max(modified, st.mtimeMs);
      }
    }
  };
  await walk(dir);
  return { files, size, modified };
}
