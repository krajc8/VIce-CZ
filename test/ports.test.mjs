// Rozpoznanie portov a cesty k uloženiam (bez Electronu).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const tmp = mkdtempSync(join(tmpdir(), 'vicecz-test-'));
process.env.LOCALAPPDATA = join(tmp, 'local');
process.env.APPDATA = join(tmp, 'roaming');
const { scanPorts, detectPort } = require('../dist/main/ports.js');
const { validPackName } = require('../dist/main/saves.js');

function file(p, data = 'x') {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, data);
}

test.after(() => rmSync(tmp, { recursive: true, force: true }));

test('VODKA bez prenosného režimu číta dataDir z %APPDATA%\app.skuza.vodka', async () => {
  const dir = join(tmp, 'a', 'VODKA');
  file(join(dir, 'vodka.exe'));
  file(join(tmp, 'roaming', 'app.skuza.vodka', 'launcher-config.json'), JSON.stringify({ paths: { dataDir: join(tmp, 'gd') } }));
  mkdirSync(join(tmp, 'gd'), { recursive: true });
  const p = await detectPort(dir);
  assert.equal(p.kind, 'vodka');
  assert.equal(p.savesDir, join(tmp, 'gd', '7952987A', 'saves'));
  assert.equal(p.modsDir, join(dir, 'mods'));
});

test('LarpCity a iný port s priečinkom mods, launcher nie je port', async () => {
  const root = join(tmp, 'b');
  file(join(root, 'Larp-1.4', 'bin', 'larp.exe'));
  file(join(root, 'yotikz', 'Yotikz.exe'));
  mkdirSync(join(root, 'yotikz', 'mods'), { recursive: true });
  file(join(root, 'nieco', 'Some-Launcher.exe'));
  mkdirSync(join(root, 'nieco', 'mods'), { recursive: true });
  const list = await scanPorts([root]);
  assert.deepEqual(list.map((p) => `${p.name}:${p.kind}`), ['Larp-1.4:larp', 'yotikz:other']);
  assert.equal(list[0].savesDir, join(root, 'Larp-1.4', 'data', '7952987A', 'saves'));
});

test('Bogdy: len vybraná verzia, staré verzie sa pri prehľadávaní preskočia', async () => {
  const b = join(tmp, 'local', 'VIctoryBogdy');
  file(join(b, 'launcher', 'versions', 'v1.0.0', 'victory-amd.exe'));
  file(join(b, 'launcher', 'versions', 'v2.0.0', 'victory-amd.exe'));
  file(join(b, 'launcher', 'config.json'), JSON.stringify({ selected: 'v1.0.0' }));
  const list = await scanPorts([join(tmp, 'local')]);
  assert.deepEqual(list.map((p) => p.name), ['VIctory Bogdy v1.0.0']);
  assert.equal(list[0].kind, 'bogdy');
  assert.equal(list[0].savesDir, join(b, 'data', '7952987A', 'saves'));
});

test('názvy uložených hier z GitHubu', () => {
  assert.ok(validPackName('100% save.zip'));
  assert.ok(!validPackName('../x.zip'));
  assert.ok(!validPackName('a/b.zip'));
  assert.ok(!validPackName('save.exe'));
});
