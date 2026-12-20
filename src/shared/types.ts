export type Lang = 'sk' | 'cs';

/** vodka = VODKA (aj vodka-rdna), bogdy = VIctory Bogdy z launchera 2.x, victory = iný VIctory, larp = LarpCity a odvodené, other = iný port. */
export type PortKind = 'vodka' | 'bogdy' | 'victory' | 'larp' | 'other';

export interface PortInfo {
  /** Priečinok portu (jednoznačný kľúč). */
  dir: string;
  name: string;
  kind: PortKind;
  /** Hlavný .exe portu (plná cesta) alebo ''. */
  exe: string;
  /** Priečinok mods, odkiaľ port načíta lt_hook.dll. */
  modsDir: string;
  /** Priečinok uložení <data>\7952987A\saves (nemusí ešte existovať). */
  savesDir: string;
}

export interface Settings {
  lang: Lang;
  /** Priečinky, v ktorých sa hľadajú porty (aj 2 úrovne nižšie). VIctory Bogdy sa nájde sám. */
  portRoots: string[];
  /** Nová verzia češtiny sa nainštaluje sama do portov, kde už čeština je. */
  czechAutoUpdate: boolean;
  /** Program sa spúšťa s Windows skrytý v oblasti oznámení a kontroluje češtinu na pozadí. */
  startWithWindows: boolean;
}

export type CzechState = 'none' | 'current' | 'outdated' | 'disabled' | 'foreign' | 'unsupported';

export interface CzechInfo {
  available: boolean;
  version: string;
  date: string;
  totalTexts: number;
  fixedTexts: number;
  checkedKeys: number;
  /** Chyba pri poslednom načítaní z GitHubu ('' = v poriadku). */
  error: string;
}

export interface PortCzech {
  port: string;
  state: CzechState;
}

export interface ActionResult {
  ok: boolean;
  message: string;
}

export interface Progress {
  taskId: string;
  message: string;
  received: number;
  total: number;
}

/** Priečinok uložení; porty, ktoré ho zdieľajú, sú v jednom riadku. */
export interface SaveFolder {
  dir: string;
  ports: string[];
  portNames: string[];
  exists: boolean;
  files: number;
  size: number;
  /** ISO dátum poslednej zmeny alebo ''. */
  modified: string;
}

export interface SaveBackup {
  id: string;
  createdAt: string;
  note: string;
  files: number;
  size: number;
  /** Priečinok uložení, z ktorého záloha vznikla. */
  source: string;
}

export interface SavePack {
  name: string;
  size: number;
}

export interface SavePackList {
  source: string;
  sourceUrl: string;
  packs: SavePack[];
  error: string;
}

export type UpdatePhase = 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'error' | 'unpublished';

export interface AppUpdate {
  phase: UpdatePhase;
  current: string;
  latest: string;
  notes: string;
  url: string;
  percent: number;
  message: string;
}

export interface AppInfo {
  version: string;
  repo: string;
  dataDir: string;
}

export interface ViceApi {
  appInfo(): Promise<AppInfo>;
  getSettings(): Promise<Settings>;
  saveSettings(s: Settings): Promise<Settings>;
  pickFolder(title: string): Promise<string | null>;
  ports(): Promise<PortInfo[]>;
  czechInfo(force: boolean): Promise<CzechInfo>;
  czechStates(): Promise<PortCzech[]>;
  installCzech(port: string, taskId: string): Promise<ActionResult>;
  disableCzech(port: string): Promise<ActionResult>;
  saveFolders(): Promise<SaveFolder[]>;
  transferSaves(from: string, to: string): Promise<ActionResult>;
  backupSaves(dir: string): Promise<ActionResult>;
  listBackups(): Promise<SaveBackup[]>;
  restoreBackup(id: string, dir: string): Promise<ActionResult>;
  deleteBackup(id: string): Promise<ActionResult>;
  savePacks(refresh: boolean): Promise<SavePackList>;
  installSavePack(name: string, dirs: string[]): Promise<ActionResult>;
  appUpdate(): Promise<AppUpdate>;
  checkAppUpdate(): Promise<AppUpdate>;
  installAppUpdate(): Promise<ActionResult>;
  openFolder(dir: string): Promise<void>;
  openUrl(url: string): Promise<void>;
  onProgress(cb: (p: Progress) => void): () => void;
  onNotice(cb: (msg: string) => void): () => void;
  onAppUpdate(cb: (u: AppUpdate) => void): () => void;
  onChanged(cb: () => void): () => void;
}
