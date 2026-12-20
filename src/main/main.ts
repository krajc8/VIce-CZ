import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, shell, Tray } from 'electron';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { t } from '../shared/i18n';
import type { AppInfo, PortCzech, PortInfo, Progress, Settings } from '../shared/types';
import { autoUpdateCzech, czechInfo, czechState, disableCzech, installCzech } from './czech';
import { exists, isDir } from './fsutil';
import { scanPorts } from './ports';
import { APP_REPO } from './repo';
import { Backups, backupSaves, installSavePack, restoreBackup, saveFolders, savePacks, transferSaves } from './saves';
import { appUpdateState, checkAppUpdate, installAppUpdate, onAppUpdate, startUpdateTimer } from './selfupdate';
import { loadSettings, saveSettings } from './settings';

// skúška (npm run smoke): vlastný dočasný priečinok s dátami, nedotkne sa skutočných nastavení
const SMOKE = process.env['VICECZ_SMOKE'] ?? '';
if (SMOKE) app.setPath('userData', path.join(SMOKE, 'userData'));

const SHOTS = SMOKE ? '' : (process.env['VICECZ_SHOTS'] ?? '');
if (SHOTS) app.setPath('userData', path.join(SHOTS, 'userData'));

const HIDDEN = process.argv.includes('--hidden');
const CZECH_EVERY = 30 * 60_000;
const CZECH_WAITING_EVERY = 3 * 60_000;

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

const backups = (): Backups => new Backups(path.join(app.getPath('userData'), 'save-backups'));
const iconPath = (): string => path.join(__dirname, '..', 'r', 'renderer', 'icon.ico');

function send(channel: string, payload: unknown): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

const progress = (p: Progress): void => send('progress', p);

let portsCache: { key: string; at: number; list: PortInfo[] } | null = null;

async function ports(force = false): Promise<PortInfo[]> {
  const s = await loadSettings();
  const key = JSON.stringify(s.portRoots);
  if (!force && portsCache?.key === key && Date.now() - portsCache.at < 60_000) return portsCache.list;
  const list = await scanPorts(s.portRoots);
  portsCache = { key, at: Date.now(), list };
  return list;
}

async function portByDir(dir: string): Promise<PortInfo | null> {
  return (await ports()).find((p) => p.dir.toLowerCase() === dir.toLowerCase()) ?? null;
}

function applyAutostart(s: Settings): void {
  if (!app.isPackaged || SMOKE) return;
  // kópia zo zostavenia (release\win-unpacked) sa do spúšťania s Windows nezapisuje – patrí tam len inštalácia
  if (/[\\/]win-unpacked[\\/]/i.test(process.execPath)) return;
  app.setLoginItemSettings({ openAtLogin: s.startWithWindows, args: ['--hidden'] });
}

function registerIpc(): void {
  ipcMain.handle('app:info', (): AppInfo => ({ version: app.getVersion(), repo: APP_REPO, dataDir: app.getPath('userData') }));
  ipcMain.handle('settings:get', () => loadSettings());
  ipcMain.handle('settings:save', async (_e, s: Settings) => {
    const saved = await saveSettings(s);
    portsCache = null;
    applyAutostart(saved);
    updateTray(saved);
    return saved;
  });
  ipcMain.handle('dialog:folder', async (_e, title: string) => {
    const opts = { title, properties: ['openDirectory' as const] };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  ipcMain.handle('ports:list', () => ports(true));
  ipcMain.handle('czech:info', (_e, force: boolean) => czechInfo(force));
  ipcMain.handle('czech:states', async (): Promise<PortCzech[]> => {
    const out: PortCzech[] = [];
    for (const p of await ports()) out.push({ port: p.dir, state: await czechState(p) });
    return out;
  });
  ipcMain.handle('czech:install', async (_e, portDir: string, taskId: string) => {
    const s = await loadSettings();
    const p = await portByDir(portDir);
    return p ? installCzech(p, s.lang, taskId, progress) : { ok: false, message: portDir };
  });
  ipcMain.handle('czech:disable', async (_e, portDir: string) => {
    const s = await loadSettings();
    const p = await portByDir(portDir);
    return p ? disableCzech(p, s.lang) : { ok: false, message: portDir };
  });
  ipcMain.handle('saves:folders', async () => saveFolders(await ports()));
  ipcMain.handle('saves:transfer', async (_e, from: string, to: string) =>
    transferSaves(await ports(), backups(), from, to, (await loadSettings()).lang),
  );
  ipcMain.handle('saves:backup', async (_e, dir: string) => backupSaves(await ports(), backups(), dir, (await loadSettings()).lang));
  ipcMain.handle('saves:backups', () => backups().list());
  ipcMain.handle('saves:restore', async (_e, id: string, dir: string) =>
    restoreBackup(await ports(), backups(), id, dir, (await loadSettings()).lang),
  );
  ipcMain.handle('saves:deleteBackup', async (_e, id: string) => {
    const L = (await loadSettings()).lang;
    return (await backups().remove(id)) ? { ok: true, message: t(L, 'backupDeleted') } : { ok: false, message: t(L, 'backupNotFound') };
  });
  ipcMain.handle('saves:packs', async (_e, refresh: boolean) => savePacks(refresh, (await loadSettings()).lang));
  ipcMain.handle('saves:installPack', async (_e, name: string, dirs: string[]) =>
    installSavePack(await ports(), backups(), name, Array.isArray(dirs) ? dirs.filter((d) => typeof d === 'string') : [], (await loadSettings()).lang),
  );
  ipcMain.handle('update:get', () => appUpdateState());
  ipcMain.handle('update:check', () => checkAppUpdate());
  ipcMain.handle('update:install', () => installAppUpdate());
  ipcMain.handle('shell:folder', async (_e, dir: string) => {
    if (await isDir(dir)) await shell.openPath(dir);
    else if (exists(dir)) shell.showItemInFolder(dir);
  });
  ipcMain.handle('shell:url', async (_e, url: string) => {
    if (/^https:\/\//i.test(url)) await shell.openExternal(url);
  });
}

function showWindow(): void {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return;
  }
  win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 860,
    minHeight: 560,
    backgroundColor: '#0b0812',
    title: 'VIce-CZ',
    icon: iconPath(),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // so spúšťaním s Windows ostáva program v oblasti oznámení a kontroluje češtinu ďalej
  win.on('close', (e) => {
    if (!quitting && tray && cachedAutostart) {
      e.preventDefault();
      win?.hide();
    }
  });
  win.on('closed', () => {
    win = null;
  });
  void win.loadFile(path.join(__dirname, '..', 'r', 'renderer', 'index.html'));
}

let cachedAutostart = false;

function updateTray(s: Settings): void {
  cachedAutostart = s.startWithWindows;
  if (!tray) return;
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: t(s.lang, 'trayOpen'), click: () => showWindow() },
      { label: t(s.lang, 'trayCheck'), click: () => void czechCheck(true) },
      { type: 'separator' },
      {
        label: t(s.lang, 'trayQuit'),
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
}

let notifiedWaiting = '';
let waitingTimer: NodeJS.Timeout | null = null;

/** Kontrola novej češtiny: nainštaluje ju do portov, kde čeština je; keď beží hra, počká na jej zatvorenie. */
async function czechCheck(manual: boolean): Promise<void> {
  const s = await loadSettings();
  if (!s.czechAutoUpdate && !manual) return;
  const r = await autoUpdateCzech(await ports(true), s.lang, progress);
  let msg = '';
  if (r.installed.length > 0) msg = t(s.lang, 'czechAutoDone', { v: r.version, n: r.installed.join(', ') });
  else if (r.waiting && notifiedWaiting !== r.version) {
    notifiedWaiting = r.version;
    msg = t(s.lang, 'czechAutoWaiting', { v: r.version });
  }
  if (r.waiting && !waitingTimer) {
    waitingTimer = setTimeout(() => {
      waitingTimer = null;
      void czechCheck(false);
    }, CZECH_WAITING_EVERY);
  }
  if (!msg) {
    if (manual) send('changed', null);
    return;
  }
  send('notice', msg);
  send('changed', null);
  if ((!win || !win.isVisible()) && Notification.isSupported()) {
    const n = new Notification({ title: t(s.lang, 'notifyTitle'), body: msg, icon: iconPath() });
    n.on('click', () => showWindow());
    n.show();
  }
}

async function takeShots(): Promise<void> {
  const w = win;
  if (!w) return;
  const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  await wait(4000);
  for (const tab of ['czech', 'saves', 'settings']) {
    await w.webContents.executeJavaScript(`document.querySelector('[data-tab="${tab}"]').click()`);
    await wait(tab === 'saves' ? 2500 : 800);
    const img = await w.webContents.capturePage();
    await writeFile(path.join(SHOTS, `${tab}.png`), img.toPNG());
    // aj spodok stránky (poďakovanie, zálohy)
    await w.webContents.executeJavaScript(`document.querySelector('main').scrollTop = 1e6`);
    await wait(300);
    await writeFile(path.join(SHOTS, `${tab}-bottom.png`), (await w.webContents.capturePage()).toPNG());
  }
  app.exit(0);
}

if (!SMOKE && !SHOTS && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId('sk.krajc8.vicemods');
  app.on('second-instance', () => showWindow());
  void app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    registerIpc();
    if (SMOKE) {
      const m = await import('./smoke');
      app.exit(await m.runSmoke(SMOKE));
      return;
    }
    if (SHOTS) {
      // vývoj: snímky všetkých záložiek so skutočnými portami, bez automatických akcií
      showWindow();
      win?.webContents.once('did-finish-load', () => void takeShots());
      return;
    }
    const s = await loadSettings();
    applyAutostart(s);
    tray = new Tray(iconPath());
    tray.setToolTip('VIce-CZ');
    tray.on('click', () => showWindow());
    updateTray(s);
    onAppUpdate((u) => send('app-update', u));
    // zálohy uložení zo starého VIce-CZ-SK Launchera (jednorazovo)
    await backups()
      .importOld(path.join(app.getPath('appData'), 'GTA VI SK Launcher', 'save-backups'))
      .catch(() => 0);
    if (!HIDDEN) showWindow();
    startUpdateTimer();
    setTimeout(() => void czechCheck(false), HIDDEN ? 60_000 : 3000);
    setInterval(() => void czechCheck(false), CZECH_EVERY);
  });
  app.on('before-quit', () => {
    quitting = true;
  });
  // okno sa môže zavrieť, program beží ďalej v oblasti oznámení len so spúšťaním s Windows
  app.on('window-all-closed', () => {
    if (!cachedAutostart) app.quit();
  });
}
