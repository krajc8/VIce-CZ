import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { PortInfo, PortKind } from '../shared/types';
import { autoUpdateCzech, czechState, disableCzech, installCzech } from './czech';
import { dirStats, sha256File } from './fsutil';
import { scanPorts } from './ports';
import { Backups, installSavePack, restoreBackup, saveFolders, savePacks, transferSaves, unpackSaveZip } from './saves';

/**
 * Skúška celého programu bez okna (npm run smoke) v dočasnom priečinku: falošné porty VODKA, LarpCity
 * a VIctory Bogdy (LOCALAPPDATA presmeruje scripts/smoke.mjs), falošné vydanie češtiny,
 * prenos/záloha/obnova uložení a skutočné stiahnutie hotovej uloženej hry z GitHubu.
 */
export async function runSmoke(root: string): Promise<number> {
  let failed = 0;
  const check = (ok: boolean, what: string): void => {
    console.log(`${ok ? 'OK  ' : 'CHYBA'} ${what}`);
    if (!ok) failed += 1;
  };
  const write = async (p: string, data: string | Buffer): Promise<void> => {
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, data);
  };
  const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

  // ---- falošné porty ----
  const ports = path.join(root, 'ports');
  const vodka = path.join(ports, 'vodka-rdna');
  const gameData = path.join(root, 'game', 'data');
  await write(path.join(vodka, 'vodka.exe'), 'x');
  await write(path.join(vodka, 'vodka-launcher.exe'), 'x');
  await write(path.join(vodka, 'vodka-portable.txt'), '');
  await write(path.join(vodka, 'launcher-config.json'), JSON.stringify({ paths: { gameDir: path.join(root, 'game'), dataDir: gameData } }));
  const larp = path.join(ports, 'Larp');
  await write(path.join(larp, 'bin', 'larp.exe'), 'x');
  await write(path.join(larp, 'data', '7952987A', 'saves', '0009', 'slot1.sav'), 'LARP-SAVE-1');
  await write(path.join(larp, 'data', '7952987A', 'saves', '0009', 'slot2.sav'), 'LARP-SAVE-2');
  await write(path.join(gameData, '7952987A', 'saves', '0009', 'old.sav'), 'VODKA-OLD');
  const local = process.env['LOCALAPPDATA'] ?? '';
  const bogdyRoot = path.join(local, 'VIctoryBogdy');
  const bogdyV1 = path.join(bogdyRoot, 'launcher', 'versions', 'v9.0.0');
  await write(path.join(bogdyV1, 'victory-amd.exe'), 'x');
  await fs.mkdir(path.join(bogdyV1, 'mods'), { recursive: true });
  await write(path.join(bogdyRoot, 'launcher', 'config.json'), JSON.stringify({ selected: 'v9.0.0' }));

  let list = await scanPorts([ports]);
  const kinds = (l: PortInfo[]): string => l.map((p) => `${p.name}:${p.kind}`).join(', ');
  console.log(`porty: ${kinds(list)}`);
  const byKind = (k: PortKind): PortInfo | undefined => list.find((p) => p.kind === k);
  check(list.length === 3 && !!byKind('vodka') && !!byKind('larp') && !!byKind('bogdy'), 'nájdené 3 porty (VODKA, Larp, Bogdy)');
  check(byKind('vodka')?.savesDir === path.join(gameData, '7952987A', 'saves'), 'VODKA ukladá podľa launcher-config.json');
  check(byKind('bogdy')?.savesDir === path.join(bogdyRoot, 'data', '7952987A', 'saves'), 'Bogdy ukladá do %LOCALAPPDATA%\\VIctoryBogdy\\data');
  check(byKind('bogdy')?.name === 'VIctory Bogdy v9.0.0', 'Bogdy má meno s verziou');

  // ---- falošné vydanie češtiny ----
  const rel = process.env['VICECZ_CZECH_DIR'] ?? path.join(root, 'cestina');
  const publish = async (n: number): Promise<void> => {
    const pack = Buffer.from(`LTPACK-${n}`);
    const hook = Buffer.from(`HOOK-${n}`);
    const bhook = Buffer.from(`BOGDYHOOK-${n}`);
    await write(path.join(rel, 'lt_ui.bin'), pack);
    await write(path.join(rel, 'lt_hook.dll'), hook);
    await write(path.join(rel, 'lt_hook_bogdy.dll'), bhook);
    await write(
      path.join(rel, 'cestina.json'),
      JSON.stringify({
        version: `2026.12.20-000${n}`,
        date: new Date().toISOString(),
        totalTexts: 100,
        fixedTexts: 40,
        checkedKeys: 60,
        ltUiSha256: sha(pack),
        ltUiSize: pack.length,
        hookSha256: sha(hook),
        hookSize: hook.length,
        bogdyHookSha256: sha(bhook),
        bogdyHookSize: bhook.length,
      }),
    );
  };
  await publish(1);
  const sink = (): void => undefined;
  for (const p of list) {
    const r = await installCzech(p, 'sk', 't', sink);
    check(r.ok && (await czechState(p)) === 'current', `čeština do ${p.name}: ${r.message}`);
  }
  const b = byKind('bogdy');
  if (b) check((await sha256File(path.join(b.modsDir, 'lt_hook.dll'))) === sha(Buffer.from('BOGDYHOOK-1')), 'Bogdy dostal upravený hook');
  const l = byKind('larp');
  if (l) {
    check((await disableCzech(l, 'sk')).ok && (await czechState(l)) === 'disabled', 'vypnutie češtiny v Larp');
  }

  // nová verzia češtiny: aktualizuje sa tam, kde je zapnutá; vypnutú nechá tak
  await publish(2);
  let auto = await autoUpdateCzech(list, 'sk', sink);
  check(auto.installed.length === 2 && !auto.waiting, `automatická aktualizácia: ${auto.installed.join(', ')}`);
  if (l) check((await czechState(l)) === 'disabled', 'vypnutá čeština ostala vypnutá');

  // launcher Bogdy stiahol novú verziu portu: čeština sa doinštaluje sama
  const bogdyV2 = path.join(bogdyRoot, 'launcher', 'versions', 'v9.1.0');
  await write(path.join(bogdyV2, 'victory-amd.exe'), 'x');
  await write(path.join(bogdyRoot, 'launcher', 'config.json'), JSON.stringify({ selected: 'v9.1.0' }));
  list = await scanPorts([ports]);
  check(list.some((p) => p.dir === bogdyV2) && !list.some((p) => p.dir === bogdyV1), 'nová verzia Bogdy nahradila starú');
  auto = await autoUpdateCzech(list, 'sk', sink);
  check(auto.installed.some((n) => n.includes('v9.1.0')), 'čeština doinštalovaná do novej verzie Bogdy');

  // ---- uložené hry ----
  const backups = new Backups(path.join(root, 'userData', 'save-backups'));
  const vp = list.find((p) => p.kind === 'vodka');
  const lp = list.find((p) => p.kind === 'larp');
  const bp = list.find((p) => p.kind === 'bogdy');
  if (vp && lp && bp) {
    const folders = await saveFolders(list);
    check(folders.length === 3 && folders.filter((f) => f.exists).length === 2, 'tri priečinky uložení, Bogdy zatiaľ prázdny');
    let r = await transferSaves(list, backups, lp.savesDir, vp.savesDir, 'sk');
    const got = await fs.readFile(path.join(vp.savesDir, '0009', 'slot1.sav'), 'utf8').catch(() => '');
    check(r.ok && got === 'LARP-SAVE-1', `prenos Larp → VODKA: ${r.message}`);
    let bl = await backups.list();
    check(bl.length === 1 && bl[0]?.files === 1, 'pôvodné uloženia VODKY sú v zálohe');
    r = await transferSaves(list, backups, lp.savesDir, bp.savesDir, 'sk');
    check(r.ok && (await dirStats(bp.savesDir)).files === 2, 'prenos Larp → Bogdy (prázdny cieľ, bez zálohy)');
    check((await backups.list()).length === 1, 'prázdny cieľ sa nezálohoval');
    r = await transferSaves(list, backups, path.join(root, 'cudzi'), vp.savesDir, 'sk');
    check(!r.ok, 'cudzí priečinok odmietnutý');
    const first = bl[0];
    if (first) {
      r = await restoreBackup(list, backups, first.id, vp.savesDir, 'sk');
      const back = await fs.readFile(path.join(vp.savesDir, '0009', 'old.sav'), 'utf8').catch(() => '');
      check(r.ok && back === 'VODKA-OLD' && (await dirStats(vp.savesDir)).files === 1, 'obnova zálohy VODKY');
    }
    bl = await backups.list();
    check(bl.length === 2, 'pred obnovou vznikla ďalšia záloha');
    check(!(await restoreBackup(list, backups, '../x', vp.savesDir, 'sk')).ok, 'neplatné ID zálohy odmietnuté');

    // ZIP s uloženiami (ako z GitHubu)
    const zdir = path.join(root, 'zip');
    await write(path.join(zdir, 'Pack', 'saves', '0009', 'p.sav'), 'PACK');
    const zip = path.join(root, 'pack.zip');
    execFileSync(path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-cf', zip, '-C', zdir, 'Pack']);
    const un = await unpackSaveZip(zip, path.join(root, 'unz'));
    check(un.endsWith(path.join('Pack', 'saves')), 'ZIP s priečinkom saves o úroveň nižšie sa rozbalil');

    // skutočný zoznam a stiahnutie z GitHubu
    const pl = await savePacks(true, 'sk');
    check(pl.packs.length > 0, `zoznam uložených hier z GitHubu: ${pl.packs.length} ${pl.error}`);
    const small = [...pl.packs].filter((p) => p.size > 0).sort((a, c) => a.size - c.size)[0] ?? pl.packs[0];
    if (small) {
      r = await installSavePack(list, backups, small.name, [bp.savesDir], 'sk');
      check(r.ok && (await dirStats(bp.savesDir)).files > 0, `stiahnutá uložená hra „${small.name}“: ${r.message}`);
    }
  }

  // ---- zálohy starého launchera ----
  const old = path.join(root, 'old-launcher', 'save-backups', 'Larp-123', '2026-12-16T22-26-45-329Z');
  await write(path.join(old, 'saves', '0009', 'x.sav'), 'OLD');
  await write(path.join(old, 'backup.json'), JSON.stringify({ createdAt: '2026-12-16T22:26:45.329Z', note: 'ručná záloha' }));
  const n = await backups.importOld(path.join(root, 'old-launcher', 'save-backups'));
  const again = await backups.importOld(path.join(root, 'old-launcher', 'save-backups'));
  check(n === 1 && again === 0 && (await backups.list()).some((x) => x.note === 'Larp: ručná záloha'), 'prevzaté zálohy starého launchera (raz)');

  console.log(failed === 0 ? 'VŠETKO OK' : `CHÝB: ${failed}`);
  return failed === 0 ? 0 : 1;
}
