import path from 'node:path';
import type { PortInfo, PortKind } from '../shared/types';
import { exists, isDir, isInside, isRecord, listDirs, listFiles, readJson, readText, str } from './fsutil';

/** Title ID hry GTA VI – rovnaké vo všetkých portoch (<data>\7952987A\saves). */
export const TITLE_ID = '7952987A';

/** Spustiteľné súbory, ktoré nie sú port (hra, inštalátory, pomocné programy, launchery). */
const NOT_PORT_EXE = /^(game_scarlett_master|unins|setup|install|crash|update|vc_?redist|dxsetup|7z|python|.*launcher)/i;

function localAppData(): string {
  return process.env['LOCALAPPDATA'] ?? '';
}

/** Priečinok launchera VIctory Bogdy 2.x/3.x (%LOCALAPPDATA%\VIctoryBogdy). */
export function bogdyRoot(): string | null {
  const l = localAppData();
  return l ? path.join(l, 'VIctoryBogdy') : null;
}

function isBogdyDir(dir: string): boolean {
  const root = bogdyRoot();
  return root !== null && isInside(path.join(root, 'launcher', 'versions'), dir) && !isInside(dir, path.join(root, 'launcher', 'versions'));
}

/** Priečinok je použiteľný, ak existuje on alebo jeho nadradený priečinok. */
function usable(dir: string): boolean {
  return dir !== '' && path.isAbsolute(dir) && (exists(dir) || exists(path.dirname(dir)));
}

interface VodkaPaths {
  dataDir: string;
  modsDir: string;
}

/**
 * VODKA: launcher-config.json je vedľa vodka.exe (prenosný režim), inak v %APPDATA% ich launchera.
 * Dáta (uloženia) podľa paths.dataDir, inak <hra>\data, <port>\data alebo <config>\data – rovnako ako launcher VODKA.
 */
async function vodkaPaths(dir: string): Promise<VodkaPaths> {
  const portable = exists(path.join(dir, 'vodka-portable.txt')) || exists(path.join(dir, 'launcher-config.json'));
  const roaming = process.env['APPDATA'] ?? dir;
  const rdna = /rdna/i.test(path.basename(dir)) || exists(path.join(dir, 'vodka-rdna-fix'));
  const base = portable ? dir : path.join(roaming, rdna ? 'app.vglalala.vodka-rdna' : 'app.skuza.vodka');
  const cfg = await readJson(path.join(base, 'launcher-config.json'));
  const paths = isRecord(cfg) && isRecord(cfg['paths']) ? cfg['paths'] : {};
  const cfgData = str(paths['dataDir']);
  const gameDir = str(paths['gameDir']);
  let dataDir: string;
  if (usable(cfgData)) dataDir = cfgData;
  else if (gameDir && exists(path.join(gameDir, 'data'))) dataDir = path.join(gameDir, 'data');
  else if (exists(path.join(dir, 'data'))) dataDir = path.join(dir, 'data');
  else dataDir = path.join(base, 'data');
  const cfgMods = str(paths['modsDir']);
  const appMods = localAppData() ? path.join(localAppData(), 'VODKA', 'mods') : '';
  const modsDir = usable(cfgMods) ? cfgMods : !portable && appMods && exists(appMods) ? appMods : path.join(dir, 'mods');
  return { dataDir, modsDir };
}

/** <data>\7952987A\saves; ak hra použila iné Title ID, vezme prvé existujúce <data>\*\saves. */
async function savesIn(dataDir: string): Promise<string> {
  const preferred = path.join(dataDir, TITLE_ID, 'saves');
  if (await isDir(preferred)) return preferred;
  for (const t of await listDirs(dataDir)) {
    const s = path.join(t, 'saves');
    if (await isDir(s)) return s;
  }
  return preferred;
}

async function dataDirFor(kind: PortKind, dir: string): Promise<string> {
  if (kind === 'bogdy') return path.join(bogdyRoot() ?? dir, 'data');
  if (kind === 'vodka') return (await vodkaPaths(dir)).dataDir;
  if (kind === 'victory' && !exists(path.join(dir, 'data')) && localAppData()) return path.join(localAppData(), 'victory', 'data');
  return path.join(dir, 'data');
}

interface Detected {
  kind: PortKind;
  exe: string;
}

async function detectKind(dir: string): Promise<Detected | null> {
  const files = await listFiles(dir);
  const lower = files.map((f) => f.toLowerCase());
  if (lower.includes('vodka.exe')) return { kind: 'vodka', exe: 'vodka.exe' };
  const exes = files.filter((f) => /\.exe$/i.test(f) && !NOT_PORT_EXE.test(f));
  if (exists(path.join(dir, 'bin', 'larp.exe'))) return { kind: 'larp', exe: path.join('bin', 'larp.exe') };
  const buildTxt = lower.includes('build.txt') ? ((await readText(path.join(dir, 'BUILD.txt'))) ?? '') : '';
  const larpExe = exes.find((f) => /larp/i.test(f));
  if (larpExe || /larpcity/i.test(buildTxt)) return { kind: 'larp', exe: larpExe ?? exes[0] ?? '' };
  const victoryExe = exes.find((f) => /victory|revive/i.test(f));
  if (victoryExe) return { kind: isBogdyDir(dir) ? 'bogdy' : 'victory', exe: victoryExe };
  // iný port: .exe v koreni a priečinok mods
  const first = exes.sort((a, b) => a.length - b.length)[0];
  if (first && (await isDir(path.join(dir, 'mods')))) return { kind: 'other', exe: first };
  return null;
}

/** Je priečinok portom? */
export async function detectPort(dir: string): Promise<PortInfo | null> {
  const d = await detectKind(dir);
  if (!d) return null;
  const vodka = d.kind === 'vodka' ? await vodkaPaths(dir) : null;
  const name = d.kind === 'bogdy' ? `VIctory Bogdy ${path.basename(dir)}` : path.basename(dir);
  return {
    dir,
    name,
    kind: d.kind,
    exe: d.exe ? path.join(dir, d.exe) : '',
    modsDir: vodka?.modsDir ?? path.join(dir, 'mods'),
    savesDir: await savesIn(vodka?.dataDir ?? (await dataDirFor(d.kind, dir))),
  };
}

/**
 * Launcher VIctory Bogdy si port sťahuje do %LOCALAPPDATA%\VIctoryBogdy\launcher\versions\<verzia>
 * a vybranú verziu má v launcher\config.json („selected“).
 */
export async function bogdyPortDir(): Promise<string | null> {
  const root = bogdyRoot();
  if (!root) return null;
  const versions = path.join(root, 'launcher', 'versions');
  if (!(await isDir(versions))) return null;
  const hasExe = async (d: string): Promise<boolean> => (await listFiles(d)).some((f) => /^victory[\w-]*\.exe$/i.test(f));
  const cfg = await readJson(path.join(root, 'launcher', 'config.json'));
  const selected = isRecord(cfg) ? str(cfg['selected']) : '';
  if (selected && !/[\\/]/.test(selected)) {
    const d = path.join(versions, selected);
    if ((await isDir(d)) && (await hasExe(d))) return d;
  }
  const dirs = (await listDirs(versions)).sort((a, b) => path.basename(b).localeCompare(path.basename(a), undefined, { numeric: true }));
  for (const d of dirs) if (await hasExe(d)) return d;
  return null;
}

const MAX_DIRS = 400;
const SKIP_DIR = /(backup|zaloh)|^(\.|node_modules$|cache$|logs?$|mods$|plugins$|packs$|data$|bin$|d3d12$|licenses$|webview$|shader-)/i;

/** Nájde porty v zadaných priečinkoch (samotný priečinok, 1. a 2. úroveň podpriečinkov) + vybraný VIctory Bogdy. */
export async function scanPorts(roots: readonly string[]): Promise<PortInfo[]> {
  const found = new Map<string, PortInfo>();
  let visited = 0;
  const visit = async (dir: string, depth: number): Promise<void> => {
    if (visited++ > MAX_DIRS) return;
    if (isBogdyDir(dir)) return; // staré verzie Bogdy sa nezobrazujú, vybraná sa pridá nižšie
    const p = await detectPort(dir);
    if (p) {
      found.set(dir.toLowerCase(), p);
      return;
    }
    if (depth === 0) return;
    for (const sub of await listDirs(dir)) {
      if (!SKIP_DIR.test(path.basename(sub))) await visit(sub, depth - 1);
    }
  };
  for (const root of roots) if (await isDir(root)) await visit(root, 2);
  const bogdy = await bogdyPortDir();
  if (bogdy) {
    const p = await detectPort(bogdy);
    if (p) found.set(bogdy.toLowerCase(), p);
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** Pri prvom spustení: bežné miesta, kde ľudia majú hru a porty (len existujúce). */
export async function suggestedRoots(): Promise<string[]> {
  const out: string[] = [];
  for (const letter of 'CDEFGH') {
    for (const sub of ['Games', 'GTA-VI-Builds', path.join('Games', 'GTA-VI-Builds'), 'GTA VI', 'GTA-VI']) {
      const d = `${letter}:\\${sub}`;
      if ((await isDir(d)) && !out.some((o) => isInside(o, d))) out.push(d);
    }
  }
  return out;
}
