import { t, type Key } from '../shared/i18n.js';
import type {
  ActionResult,
  AppUpdate,
  CzechInfo,
  CzechState,
  Lang,
  PortCzech,
  PortInfo,
  SaveBackup,
  SaveFolder,
  SavePackList,
  Settings,
  ViceApi,
} from '../shared/types.js';

declare global {
  interface Window {
    api: ViceApi;
  }
}

const api = window.api;

let L: Lang = 'sk';
let settings: Settings | null = null;
let tab = 'czech';
let ports: PortInfo[] = [];
let czech: CzechInfo | null = null;
let states: PortCzech[] = [];
let folders: SaveFolder[] = [];
let backups: SaveBackup[] = [];
let packs: SavePackList | null = null;
let busy = false;
let progressText = '';
let progressPct = -1;
let update: AppUpdate | null = null;
let dataDir = '';

// ---------- pomocné ----------

type Child = Node | string | null | false | undefined;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Readonly<Record<string, string>> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const c of children) if (c !== null && c !== false && c !== undefined) el.append(c);
  return el;
}

function tr(key: Key, vars: Readonly<Record<string, string | number>> = {}): string {
  return t(L, key, vars);
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(id);
  return el as T;
}

function button(label: string, onClick: () => void | Promise<void>, cls = 'btn'): HTMLButtonElement {
  const b = h('button', { class: cls }, label);
  b.disabled = busy;
  b.addEventListener('click', () => void onClick());
  return b;
}

/** Pruh priebehu – šírka cez CSSOM (CSP blokuje atribút style). */
function bar(pct: number): HTMLDivElement {
  const fill = h('div', {});
  fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  return h('div', { class: 'bar' }, fill);
}

function fmtSize(n: number): string {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} kB`;
  return `${n} B`;
}

function fmtDate(iso: string): string {
  if (!iso) return '–';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(L === 'cs' ? 'cs-CZ' : 'sk-SK', { dateStyle: 'short', timeStyle: 'short' });
}

function portLabel(f: SaveFolder): string {
  return f.portNames.join(' / ');
}

let toastTimer = 0;
function toast(r: ActionResult | string): void {
  const el = byId('toast');
  const msg = typeof r === 'string' ? r : r.message;
  if (!msg) return;
  el.textContent = msg;
  el.className = `toast ${typeof r === 'string' ? '' : r.ok ? 'ok' : 'bad'}`;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.add('hidden'), 8000);
}

interface ModalAction {
  label: string;
  run: () => void;
}

function modal(body: Node[], action: ModalAction): void {
  const panel = byId('modalPanel');
  const wrap = byId('modal');
  const close = (): void => wrap.classList.add('hidden');
  const ok = h('button', { class: 'btn' }, action.label);
  ok.addEventListener('click', () => {
    close();
    action.run();
  });
  const cancel = h('button', { class: 'btn ghost' }, tr('cancel'));
  cancel.addEventListener('click', close);
  panel.replaceChildren(...body, h('div', { class: 'actions' }, ok, cancel));
  wrap.classList.remove('hidden');
}

function confirmBox(text: string, run: () => void): void {
  modal([h('p', {}, text)], { label: tr('ok'), run });
}

/** Výber priečinka uložení (port). */
function pickSaveFolder(run: (dir: string, name: string) => void): void {
  const sel = h('select', {});
  for (const f of folders) sel.append(h('option', { value: f.dir }, portLabel(f)));
  modal([h('h3', {}, tr('pickTarget')), sel], {
    label: tr('ok'),
    run: () => {
      const f = folders.find((x) => x.dir === sel.value);
      if (f) run(f.dir, portLabel(f));
    },
  });
}

async function act(fn: () => Promise<ActionResult>): Promise<void> {
  if (busy) return;
  busy = true;
  progressText = '';
  progressPct = -1;
  render();
  try {
    toast(await fn());
  } catch (e) {
    toast({ ok: false, message: e instanceof Error ? e.message : String(e) });
  } finally {
    busy = false;
    progressText = '';
    await reload();
  }
}

// ---------- dáta ----------

async function reload(): Promise<void> {
  ports = await api.ports();
  [czech, states, folders, backups] = await Promise.all([api.czechInfo(false), api.czechStates(), api.saveFolders(), api.listBackups()]);
  render();
}

async function saveSet(patch: Partial<Settings>): Promise<void> {
  if (!settings) return;
  settings = await api.saveSettings({ ...settings, ...patch });
  L = settings.lang;
}

// ---------- čeština ----------

const STATE_CLASS: Readonly<Record<CzechState, string>> = {
  none: '',
  current: 'ok',
  outdated: 'warn',
  disabled: '',
  foreign: 'warn',
  unsupported: 'bad',
};

function czechActions(p: PortInfo, st: CzechState): HTMLElement[] {
  const out: HTMLElement[] = [];
  const install = (label: string, cls = 'btn small'): HTMLButtonElement => button(label, () => act(() => api.installCzech(p.dir, `cz-${p.dir}`)), cls);
  if (st === 'none') out.push(install(tr('install')));
  if (st === 'disabled') out.push(install(tr('enable')));
  if (st === 'outdated') out.push(install(tr('update')));
  if (st === 'foreign') out.push(install(tr('replace')));
  if (st === 'current') out.push(install(tr('reinstall'), 'btn ghost small'));
  if (st === 'current' || st === 'outdated' || st === 'foreign') out.push(button(tr('disable'), () => act(() => api.disableCzech(p.dir)), 'btn danger small'));
  out.push(button(tr('openFolder'), () => api.openFolder(p.dir), 'btn ghost small'));
  return out;
}

function renderCzech(root: HTMLElement): void {
  const info = h('div', { class: 'card' }, h('h2', {}, tr('czechTitle')), h('p', { class: 'muted' }, tr('czechIntro')));
  if (czech?.available) {
    const pct = czech.totalTexts > 0 ? ((czech.checkedKeys / czech.totalTexts) * 100).toFixed(1) : '0';
    info.append(
      h('p', {}, h('b', {}, tr('czechVersion', { v: czech.version, d: fmtDate(czech.date) }))),
      h('p', {}, tr('czechStats', { c: czech.checkedKeys.toLocaleString(L), t: czech.totalTexts.toLocaleString(L), p: pct, f: czech.fixedTexts.toLocaleString(L) })),
      bar(Number(pct)),
    );
  } else {
    info.append(h('p', { class: 'muted' }, tr('czechNotAvailable'), czech?.error ? ` (${czech.error})` : ''));
  }
  const auto = h('input', { type: 'checkbox' });
  auto.checked = settings?.czechAutoUpdate ?? true;
  auto.addEventListener('change', () => void saveSet({ czechAutoUpdate: auto.checked }));
  const check = button(
    tr('czechCheck'),
    async () => {
      czech = await api.czechInfo(true);
      await reload();
    },
    'btn ghost small',
  );
  info.append(h('div', { class: 'row mt' }, check, h('label', { class: 'chk m0' }, auto, tr('czechAuto'))));
  if (progressText) info.append(h('p', { class: 'progress' }, progressText, progressPct >= 0 ? ` ${progressPct} %` : ''));
  root.append(info);

  if (ports.length === 0) {
    root.append(h('div', { class: 'card muted' }, tr('noPorts')));
    return;
  }
  const list = h('div', { class: 'list' });
  for (const p of ports) {
    const st = states.find((s) => s.port === p.dir)?.state ?? 'none';
    list.append(
      h(
        'div',
        { class: 'item' },
        h('div', { class: 'grow' }, h('div', { class: 'name' }, p.name), h('div', { class: 'path', title: p.dir }, p.dir)),
        h('span', { class: `badge ${STATE_CLASS[st]}` }, tr(`state_${st}`)),
        ...czechActions(p, st),
      ),
    );
  }
  root.append(list);
}

// ---------- uložené hry ----------

function renderFolders(root: HTMLElement): void {
  const list = h('div', { class: 'list' });
  for (const f of folders) {
    const info = f.files > 0 ? tr('savesFiles', { n: f.files, s: fmtSize(f.size), d: fmtDate(f.modified) }) : tr('savesEmpty');
    list.append(
      h(
        'div',
        { class: 'item' },
        h('div', { class: 'grow' }, h('div', { class: 'name' }, portLabel(f)), h('div', { class: 'path', title: f.dir }, f.dir), h('div', { class: 'small muted' }, info)),
        f.files > 0 ? button(tr('backupNow'), () => act(() => api.backupSaves(f.dir)), 'btn ghost small') : null,
        f.exists ? button(tr('openFolder'), () => api.openFolder(f.dir), 'btn ghost small') : null,
      ),
    );
  }
  root.append(list);
}

function renderTransfer(root: HTMLElement): void {
  if (folders.length < 2) return;
  const from = h('select', {});
  const to = h('select', {});
  for (const f of folders) {
    from.append(h('option', { value: f.dir }, `${portLabel(f)}${f.files > 0 ? ` (${fmtDate(f.modified)})` : ''}`));
    to.append(h('option', { value: f.dir }, portLabel(f)));
  }
  // predvolene: najnovšie uloženia → iný priečinok
  const newest = [...folders].sort((a, b) => b.modified.localeCompare(a.modified))[0];
  if (newest) from.value = newest.dir;
  const other = folders.find((f) => f.dir !== from.value);
  if (other) to.value = other.dir;
  const nameOf = (dir: string): string => {
    const f = folders.find((x) => x.dir === dir);
    return f ? portLabel(f) : dir;
  };
  const go = button(tr('transferGo'), () =>
    confirmBox(tr('transferConfirm', { a: nameOf(from.value), b: nameOf(to.value) }), () => void act(() => api.transferSaves(from.value, to.value))),
  );
  root.append(
    h(
      'div',
      { class: 'card' },
      h('h3', {}, tr('transferTitle')),
      h('div', { class: 'row' }, h('span', {}, tr('transferFrom')), from, h('span', {}, tr('transferTo')), to, go),
    ),
  );
}

function renderBackups(root: HTMLElement): void {
  const card = h('div', { class: 'card' }, h('h3', {}, tr('backupsTitle')));
  if (backups.length === 0) card.append(h('p', { class: 'muted' }, tr('backupsEmpty')));
  const list = h('div', { class: 'list' });
  for (const b of backups.slice(0, 50)) {
    const restore =
      folders.length > 0
        ? button(
            tr('restore'),
            () =>
              pickSaveFolder((dir, name) =>
                confirmBox(tr('restoreConfirm', { d: fmtDate(b.createdAt), p: name }), () => void act(() => api.restoreBackup(b.id, dir))),
              ),
            'btn ghost small',
          )
        : null;
    const remove = button(tr('remove'), () => confirmBox(tr('removeConfirm', { d: fmtDate(b.createdAt) }), () => void act(() => api.deleteBackup(b.id))), 'btn danger small');
    list.append(
      h(
        'div',
        { class: 'item' },
        h('div', { class: 'grow' }, h('div', {}, h('b', {}, fmtDate(b.createdAt)), ' · ', b.note), h('div', { class: 'small muted' }, `${b.files} · ${fmtSize(b.size)}`)),
        restore,
        remove,
      ),
    );
  }
  card.append(list);
  root.append(card);
}

function renderPacks(root: HTMLElement): void {
  const card = h('div', { class: 'card' }, h('h3', {}, tr('packsTitle')));
  if (!packs) {
    card.append(
      button(
        tr('packsLoad'),
        async () => {
          packs = await api.savePacks(true);
          render();
        },
        'btn ghost small',
      ),
    );
    root.append(card);
    return;
  }
  const url = packs.sourceUrl;
  const src = h('a', {}, packs.source);
  src.addEventListener('click', () => void api.openUrl(url));
  card.append(h('p', { class: 'muted' }, tr('packsIntro', { s: '' }).replace(/[\s.]+$/, ''), ' ', src));
  if (packs.error) card.append(h('p', { class: 'muted' }, packs.error));
  else if (packs.packs.length === 0) card.append(h('p', { class: 'muted' }, tr('packsEmpty')));
  const list = h('div', { class: 'list' });
  for (const p of packs.packs) {
    const label = p.name.replace(/\.zip$/i, '');
    const install =
      folders.length > 0
        ? button(
            tr('packInstall'),
            () => pickSaveFolder((dir, name) => confirmBox(tr('packConfirm', { n: label, p: name }), () => void act(() => api.installSavePack(p.name, [dir])))),
            'btn small',
          )
        : null;
    list.append(
      h('div', { class: 'item' }, h('div', { class: 'grow' }, h('div', {}, label), p.size > 0 ? h('div', { class: 'small muted' }, fmtSize(p.size)) : null), install),
    );
  }
  card.append(list);
  root.append(card);
}

function renderSaves(root: HTMLElement): void {
  root.append(h('div', { class: 'card' }, h('h2', {}, tr('savesTitle')), h('p', { class: 'muted' }, tr('savesIntro'))));
  if (folders.length === 0) root.append(h('div', { class: 'card muted' }, tr('noPorts')));
  renderTransfer(root);
  renderFolders(root);
  renderPacks(root);
  renderBackups(root);
}

// ---------- nastavenia ----------

function renderSettings(root: HTMLElement): void {
  if (!settings) return;
  const s = settings;
  const roots = h('div', { class: 'list' });
  for (const r of s.portRoots) {
    const remove = button(
      tr('setRemove'),
      async () => {
        await saveSet({ portRoots: s.portRoots.filter((x) => x !== r) });
        await reload();
      },
      'btn danger small',
    );
    roots.append(h('div', { class: 'item' }, h('div', { class: 'grow path', title: r }, r), remove));
  }
  const add = button(tr('setAddRoot'), async () => {
    const d = await api.pickFolder(tr('pickRoot'));
    if (d && !s.portRoots.includes(d)) {
      await saveSet({ portRoots: [...s.portRoots, d] });
      await reload();
    }
  });
  const auto = h('input', { type: 'checkbox' });
  auto.checked = s.startWithWindows;
  auto.addEventListener('change', () => void saveSet({ startWithWindows: auto.checked }));
  const found = ports.map((p) =>
    h('div', { class: 'small' }, h('b', {}, p.name), ` – ${p.dir}`, h('div', { class: 'muted' }, `saves: ${p.savesDir} · mods: ${p.modsDir}`)),
  );
  root.append(
    h('div', { class: 'card' }, h('h3', {}, tr('setRoots')), h('p', { class: 'muted' }, tr('setRootsHelp')), roots, h('div', { class: 'row mt' }, add)),
    h('div', { class: 'card' }, h('label', { class: 'chk m0' }, auto, tr('setAutostart'))),
    h('div', { class: 'card' }, h('h3', {}, tr('setPorts')), h('div', { class: 'list' }, ...found), h('p', { class: 'small muted' }, tr('setData', { d: dataDir }))),
  );
}

// ---------- celé okno ----------

function renderBanner(): void {
  const el = byId('banner');
  const u = update;
  if (!u || (u.phase !== 'available' && u.phase !== 'downloading' && u.phase !== 'ready')) {
    el.classList.add('hidden');
    return;
  }
  el.replaceChildren();
  if (u.phase === 'downloading') {
    el.append(tr('updDownloading', { p: u.percent }));
  } else {
    const b = h('button', { class: 'btn small' }, tr('updInstall'));
    b.addEventListener('click', () => void api.installAppUpdate().then((r) => (r.ok ? undefined : toast({ ok: false, message: tr('updError', { e: r.message }) }))));
    el.append(h('span', {}, tr('updAvailable', { v: u.latest })), b);
    if (u.message) el.append(h('span', { class: 'muted' }, u.message));
  }
  el.classList.remove('hidden');
}

function render(): void {
  byId('tabCzech').textContent = tr('tabCzech');
  byId('tabSaves').textContent = tr('tabSaves');
  byId('tabSettings').textContent = tr('tabSettings');
  document.documentElement.lang = L;
  byId<HTMLSelectElement>('langSelect').value = L;
  for (const b of document.querySelectorAll<HTMLButtonElement>('.tab')) b.classList.toggle('active', b.dataset['tab'] === tab);
  for (const name of ['czech', 'saves', 'settings']) {
    const v = byId(`view-${name}`);
    v.classList.toggle('hidden', name !== tab);
    if (name !== tab) continue;
    v.replaceChildren();
    if (name === 'czech') renderCzech(v);
    else if (name === 'saves') renderSaves(v);
    else renderSettings(v);
  }
  renderBanner();
  byId('footer').replaceChildren(h('span', {}, `VIce-CZ ${update ? tr('version', { v: update.current }) : ''}`));
}

async function init(): Promise<void> {
  dataDir = (await api.appInfo()).dataDir;
  settings = await api.getSettings();
  L = settings.lang;
  update = await api.appUpdate();
  for (const b of document.querySelectorAll<HTMLButtonElement>('.tab')) {
    b.addEventListener('click', () => {
      tab = b.dataset['tab'] ?? 'czech';
      render();
    });
  }
  byId<HTMLSelectElement>('langSelect').addEventListener('change', (e) => {
    const v: Lang = (e.target as HTMLSelectElement).value === 'cs' ? 'cs' : 'sk';
    void saveSet({ lang: v }).then(render);
  });
  api.onProgress((p) => {
    progressText = p.message;
    progressPct = p.total > 0 ? Math.floor((p.received / p.total) * 100) : -1;
    if (tab === 'czech') render();
  });
  api.onNotice((m) => toast({ ok: true, message: m }));
  api.onChanged(() => void reload());
  api.onAppUpdate((u) => {
    update = u;
    renderBanner();
  });
  render();
  await reload();
}

void init();
