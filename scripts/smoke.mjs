// Skúška programu bez okna v dočasnom priečinku (falošné porty, falošná čeština, skutočné stiahnutie uloženej hry).
// Spúšťa zostavený program (dist) cez Electron; VICECZ_SMOKE_EXE = zabalený program (release/win-unpacked).
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(join(tmpdir(), 'vicecz-smoke-'));
const electron = createRequire(import.meta.url)('electron');
const exe = process.env.VICECZ_SMOKE_EXE || electron;
const args = process.env.VICECZ_SMOKE_EXE ? [] : [root];
const env = { ...process.env, VICECZ_SMOKE: tmp, VICECZ_CZECH_DIR: join(tmp, 'cestina'), LOCALAPPDATA: join(tmp, 'local'), ELECTRON_ENABLE_LOGGING: '1' };
delete env.ELECTRON_RUN_AS_NODE;
const r = spawnSync(exe, args, { env, stdio: 'inherit', timeout: 180_000 });
rmSync(tmp, { recursive: true, force: true });
process.exit(r.status ?? 1);
