import { app } from 'electron';
import path from 'node:path';
import type { Lang, Settings } from '../shared/types';
import { exists, isInside, isRecord, readJson, str, strList, writeJson } from './fsutil';
import { suggestedRoots } from './ports';

function file(): string {
  return path.join(app.getPath('userData'), 'settings.json');
}

function defaultLang(): Lang {
  return app.getLocale().toLowerCase().startsWith('cs') ? 'cs' : 'sk';
}

export function sanitize(v: unknown): Settings {
  const r = isRecord(v) ? v : {};
  const lang: Lang = r['lang'] === 'cs' ? 'cs' : r['lang'] === 'sk' ? 'sk' : defaultLang();
  return {
    lang,
    portRoots: [...new Set(strList(r['portRoots']).map((p) => p.trim()).filter(Boolean))],
    czechAutoUpdate: r['czechAutoUpdate'] !== false,
    startWithWindows: r['startWithWindows'] !== false,
  };
}

/**
 * Prvé spustenie: prevezme priečinky a jazyk zo starého programu VIce-CZ-SK Mods (rovnaké appId,
 * nová verzia ho nahradila), inak navrhne bežné miesta s portami.
 */
async function firstRun(): Promise<Settings> {
  const old = await readJson(path.join(app.getPath('appData'), 'VIce-CZ-SK Mods', 'settings.json'));
  const s = sanitize(isRecord(old) ? { lang: str(old['lang']), portRoots: old['portRoots'], czechAutoUpdate: old['czechAutoUpdate'] } : {});
  // navrhnuté miesto sa pridá, len keď sa neprekrýva s prevzatými priečinkami
  for (const d of await suggestedRoots()) if (!s.portRoots.some((r) => isInside(r, d) || isInside(d, r))) s.portRoots.push(d);
  return s;
}

let cached: Settings | null = null;

export async function loadSettings(): Promise<Settings> {
  if (cached) return cached;
  if (!exists(file())) {
    cached = await firstRun();
    await writeJson(file(), cached);
  } else {
    cached = sanitize(await readJson(file()));
  }
  return cached;
}

export async function saveSettings(s: Settings): Promise<Settings> {
  cached = sanitize(s);
  await writeJson(file(), cached);
  return cached;
}
