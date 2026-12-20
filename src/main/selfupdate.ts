import { app } from 'electron';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ActionResult, AppUpdate } from '../shared/types';
import { errorText } from './fsutil';
import { download, githubRelease, type RemoteAsset } from './net';
import { APP_REPO } from './repo';

/**
 * Aktualizácie programu z GitHub Releases: značka vX.Y.Z s inštalačkou VIce-CZ-Setup-X.Y.Z.exe.
 * Vydanie češtiny (značka `cestina`) je prerelease, ako „najnovšie“ sa nikdy neberie.
 */
const CHECK_EVERY = 4 * 60 * 60 * 1000;

let state: AppUpdate = {
  phase: 'idle',
  current: app.getVersion(),
  latest: '',
  notes: '',
  url: `https://github.com/${APP_REPO}/releases`,
  percent: 0,
  message: '',
};
let asset: RemoteAsset | null = null;
let installer = '';
let listener: ((u: AppUpdate) => void) | null = null;
let checking: Promise<AppUpdate> | null = null;

function set(patch: Partial<AppUpdate>): AppUpdate {
  state = { ...state, ...patch };
  listener?.(state);
  return state;
}

export function appUpdateState(): AppUpdate {
  return state;
}

export function onAppUpdate(cb: (u: AppUpdate) => void): void {
  listener = cb;
}

/** 1.2.3 vs 1.10.0 – číselne po častiach. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

async function doCheck(): Promise<AppUpdate> {
  if (state.phase === 'downloading' || state.phase === 'ready') return state;
  set({ phase: 'checking', message: '' });
  try {
    const rel = await githubRelease(APP_REPO, '');
    if (!rel || !/^v?\d+\.\d+/.test(rel.tag)) return set({ phase: 'unpublished' });
    const latest = rel.tag.replace(/^v/i, '');
    const url = `https://github.com/${APP_REPO}/releases/tag/${encodeURIComponent(rel.tag)}`;
    const notes = (rel.notes ?? '').trim().slice(0, 4000);
    if (compareVersions(latest, state.current) <= 0) {
      asset = null;
      return set({ phase: 'current', latest, url, notes });
    }
    asset = rel.assets.find((a) => /setup.*\.exe$/i.test(a.name)) ?? null;
    return set({ phase: 'available', latest, url, notes, percent: 0 });
  } catch (e) {
    return set({ phase: 'error', message: errorText(e) });
  }
}

export function checkAppUpdate(): Promise<AppUpdate> {
  checking ??= doCheck().finally(() => {
    checking = null;
  });
  return checking;
}

export function startUpdateTimer(): void {
  setTimeout(() => void checkAppUpdate(), 5000);
  setInterval(() => void checkAppUpdate(), CHECK_EVERY);
}

/** Stiahne inštalačku, overí ju (SHA-256 z GitHubu, ak ho má) a spustí tichú inštaláciu; program sa zavrie. */
export async function installAppUpdate(): Promise<ActionResult> {
  if (state.phase !== 'available' && state.phase !== 'ready') return { ok: false, message: '' };
  if (!asset) return { ok: false, message: state.url };
  try {
    if (state.phase !== 'ready' || !installer) {
      set({ phase: 'downloading', percent: 0 });
      const dir = path.join(app.getPath('temp'), 'vicecz-update');
      await fs.rm(dir, { recursive: true, force: true });
      const file = path.join(dir, asset.name.replace(/[\\/:*?"<>|]/g, '_'));
      const got = await download(asset.url, file, asset.size, (r, total) => set({ percent: total > 0 ? Math.floor((r / total) * 100) : 0 }));
      if (asset.sha256 && asset.sha256 !== got) throw new Error('SHA-256');
      installer = file;
      set({ phase: 'ready', percent: 100 });
    }
    if (!app.isPackaged) return { ok: true, message: installer };
    const child = spawn(installer, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore' });
    child.unref();
    setTimeout(() => app.exit(0), 400);
    return { ok: true, message: '' };
  } catch (e) {
    installer = '';
    set({ phase: 'available', percent: 0, message: errorText(e) });
    return { ok: false, message: errorText(e) };
  }
}
