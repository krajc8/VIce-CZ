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

/** Prepínač (checkbox) v štýle hry. */
function toggle(checked: boolean, label: string, onChange: (v: boolean) => void): HTMLLabelElement {
  const input = h('input', { type: 'checkbox' });
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));
  return h('label', { class: 'switch' }, input, h('span', { class: 'knob' }), h('span', {}, label));
}

function pageHead(kicker: string, title: string, intro: string): HTMLElement {
  return h('header', { class: 'page-head' }, h('div', { class: 'kicker' }, kicker), h('h1', {}, title), h('p', {}, intro));
}

function stat(value: string, label: string): HTMLElement {
  return h('div', { class: 'stat' }, h('b', {}, value), h('span', {}, label));
}

function renderCzechHero(root: HTMLElement): void {
  const pct = czech && czech.totalTexts > 0 ? (czech.checkedKeys / czech.totalTexts) * 100 : 0;
  const pctText = pct.toLocaleString(L, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const ring = h('div', { class: 'ring' }, h('div', { class: 'ring-in' }, h('b', {}, pctText), h('small', {}, `% ${tr('heroDone')}`)));
  ring.style.setProperty('--p', String(Math.max(0, Math.min(100, pct))));

  const body = h('div', { class: 'hero-body' });
  if (czech?.available) {
    body.append(
      h('div', { class: 'kicker' }, tr('czechVersion', { v: czech.version, d: fmtDate(czech.date) })),
      h('h2', {}, tr('czechTitle')),
      h('p', { class: 'muted' }, tr('czechIntro')),
      h(
        'div',
        { class: 'stats' },
        stat(czech.checkedKeys.toLocaleString(L), tr('statChecked', { t: czech.totalTexts.toLocaleString(L) })),
        stat(czech.fixedTexts.toLocaleString(L), tr('statFixed')),
        stat(fmtDate(czech.date), tr('statDate')),
      ),
    );
  } else {
    body.append(
      h('div', { class: 'kicker' }, tr('heroKicker')),
      h('h2', {}, tr('czechTitle')),
      h('p', { class: 'muted' }, tr('czechNotAvailable'), czech?.error ? ` (${czech.error})` : ''),
    );
  }
  const check = button(
    tr('czechCheck'),
    async () => {
      czech = await api.czechInfo(true);
      await reload();
    },
    'btn ghost small',
  );
  body.append(h('div', { class: 'row mt' }, check, toggle(settings?.czechAutoUpdate ?? true, tr('czechAuto'), (v) => void saveSet({ czechAutoUpdate: v }))));
  if (progressText) body.append(h('p', { class: 'progress' }, progressText, progressPct >= 0 ? ` ${progressPct} %` : ''), bar(progressPct >= 0 ? progressPct : 0));
  root.append(h('div', { class: 'card hero' }, ring, body));
}

function renderSteps(root: HTMLElement): void {
  const step = (n: string, title: Key, desc: Key): HTMLElement =>
    h('div', { class: 'step' }, h('span', { class: 'step-no' }, n), h('div', {}, h('b', {}, tr(title)), h('span', {}, tr(desc))));
  root.append(h('div', { class: 'steps', 'aria-label': tr('stepsTitle') }, step('1', 'step1', 'step1d'), step('2', 'step2', 'step2d'), step('3', 'step3', 'step3d')));
}

function renderPorts(root: HTMLElement): void {
  const current = states.filter((s) => s.state === 'current').length;
  root.append(h('div', { class: 'section-head' }, h('h3', {}, tr('portsTitle')), h('span', { class: 'muted small' }, tr('portsCount', { n: ports.length, c: current }))));
  if (ports.length === 0) {
    root.append(h('div', { class: 'card muted' }, tr('noPorts')));
    return;
  }
  const grid = h('div', { class: 'ports' });
  for (const p of ports) {
    const st = states.find((s) => s.port === p.dir)?.state ?? 'none';
    grid.append(
      h(
        'div',
        { class: `port st-${st}` },
        h('div', { class: 'port-top' }, h('div', { class: 'name' }, p.name), h('span', { class: `badge ${STATE_CLASS[st]}` }, tr(`state_${st}`))),
        h('div', { class: 'path', title: p.dir }, p.dir),
        h('div', { class: 'row port-actions' }, ...czechActions(p, st)),
      ),
    );
  }
  root.append(grid);
}

/** Poďakovanie prvému vydavateľovi češtiny (rovnaký text ako v pôvodnom launcheri). */
function renderCredits(root: HTMLElement): void {
  const url = 'https://github.com/Adriandix';
  const [before = '', after = ''] = t(L, 'creditsMain').split('{name}');
  root.append(
    h(
      'div',
      { class: 'card credits' },
      h('div', { class: 'credits-badge', 'aria-hidden': 'true' }, '♥'),
      h(
        'div',
        { class: 'grow' },
        h('h3', {}, tr('creditsTitle')),
        h('div', { class: 'credits-name' }, 'Adriandix', h('span', { class: 'tag' }, tr('creditsFirst'))),
        h('p', {}, before, h('b', {}, 'Adriandix'), after),
        h('p', { class: 'muted small' }, tr('creditsOthers')),
        h('div', { class: 'row mt' }, button(tr('creditsGithub'), () => api.openUrl(url), 'btn ghost small')),
      ),
    ),
  );
}

function renderCzech(root: HTMLElement): void {
  renderCzechHero(root);
  renderSteps(root);
  renderPorts(root);
  renderCredits(root);
}

// ---------- uložené hry ----------

function renderFolders(root: HTMLElement): void {
  const list = h('div', { class: 'ports' });
  for (const f of folders) {
    const info = f.files > 0 ? tr('savesFiles', { n: f.files, s: fmtSize(f.size), d: fmtDate(f.modified) }) : tr('savesEmpty');
    list.append(
      h(
        'div',
        { class: `port ${f.files > 0 ? 'st-current' : 'st-none'}` },
        h('div', { class: 'port-top' }, h('div', { class: 'name' }, portLabel(f))),
        h('div', { class: 'path', title: f.dir }, f.dir),
        h('div', { class: 'small muted' }, info),
        h(
          'div',
          { class: 'row port-actions' },
          f.files > 0 ? button(tr('backupNow'), () => act(() => api.backupSaves(f.dir)), 'btn ghost small') : null,
          f.exists ? button(tr('openFolder'), () => api.openFolder(f.dir), 'btn ghost small') : null,
        ),
      ),
    );
  }
  root.append(h('div', { class: 'section-head' }, h('h3', {}, tr('savesFolders'))), list);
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
      { class: 'card transfer' },
      h('h3', {}, tr('transferTitle')),
      h('p', { class: 'muted small' }, tr('transferHint')),
      h(
        'div',
        { class: 'transfer-row' },
        h('label', { class: 'field' }, h('span', {}, tr('transferFrom')), from),
        h('span', { class: 'arrow', 'aria-hidden': 'true' }, '➜'),
        h('label', { class: 'field' }, h('span', {}, tr('transferTo')), to),
        go,
      ),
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
  root.append(pageHead('02', tr('savesTitle'), tr('savesIntro')));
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
  const found = ports.map((p) =>
    h('div', { class: 'small' }, h('b', {}, p.name), ` – ${p.dir}`, h('div', { class: 'muted' }, `saves: ${p.savesDir} · mods: ${p.modsDir}`)),
  );
  root.append(
    pageHead('03', tr('settingsTitle'), tr('settingsIntro')),
    h('div', { class: 'card' }, h('h3', {}, tr('setRoots')), h('p', { class: 'muted' }, tr('setRootsHelp')), roots, h('div', { class: 'row mt' }, add)),
    h('div', { class: 'card' }, toggle(s.startWithWindows, tr('setAutostart'), (v) => void saveSet({ startWithWindows: v }))),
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
  byId('tabCzechSub').textContent = tr('tabCzechSub');
  byId('tabSavesSub').textContent = tr('tabSavesSub');
  byId('tabSettingsSub').textContent = tr('tabSettingsSub');
  byId('langLabel').textContent = tr('langLabel');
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
  byId('footer').replaceChildren(
    h('div', { class: 'ver' }, `VIce-CZ ${update ? tr('version', { v: update.current }) : ''}`),
    h('div', { class: 'note' }, tr('footerNote')),
  );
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
      document.querySelector('main')?.scrollTo(0, 0);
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
