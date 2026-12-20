# VIce-CZ

Jednoduchý program pre GTA VI: **čeština** s automatickými aktualizáciami a **uložené hry** medzi portami.

- **Čeština:** ručne opravovaný preklad, inštalácia jedným klikom do každého nájdeného portu (VODKA, LarpCity, VIctory Bogdy, VIctory a ďalšie porty s priečinkom `mods`). Nová verzia sa nainštaluje sama: pri štarte, každých 30 minút a po zatvorení hry (keď hra beží, súbory sa nemenia). So „spúšťať s Windows“ beží program skrytý v oblasti oznámení a pri novej češtine ukáže oznámenie.
- **Uložené hry:** prehľad priečinkov uložení všetkých portov (porty so spoločným priečinkom sú na jednej karte), prenos z jedného portu do druhého, zálohy, obnova zálohy do ľubovoľného portu. Pred každou zmenou sa súčasné uloženia zálohujú.
- **Uložené hry z GitHubu:** hotové uloženia (napr. po kapitolách) zo zoznamu [Americas Launchera](https://github.com/isaac-btw/AmericasLauncher/tree/main/saves). ZIP sa pred rozbalením skontroluje.
- **Program sa aktualizuje sám** z [GitHub Releases](https://github.com/krajc8/VIce-CZ/releases) (repozitár `krajc8/VIce-CZ`).

## Poďakovanie

- **[Adriandix](https://github.com/Adriandix)**, prvý vydavateľ češtiny: od neho pochádza základný súbor prekladu. Celá táto lokalizácia stavia na jeho práci a ďalej ju opravujeme a dopĺňame.
- Autorom portov **VODKA**, **VIctory**, **VIctory Bogdy**, **Larp** a **LarpCity** za ich prácu.
- Komunite **[PortWatch](https://portwatch-vi.xyz)** za hodnotenia portov a projektu **[Americas Launcher](https://github.com/isaac-btw/AmericasLauncher)** za hotové uložené hry.

Neoficiálny fanúšikovský projekt, nie je spojený s Rockstar Games.

## Kde sú uložené hry

Všetky porty ukladajú do `<dáta>\7952987A\saves`:

| Port | `<dáta>` |
| --- | --- |
| VODKA | `paths.dataDir` z `launcher-config.json` (prenosný režim vedľa `vodka.exe`, inak `%APPDATA%\app.skuza.vodka` / `app.vglalala.vodka-rdna`), inak `<hra>\data` |
| VIctory Bogdy (launcher 2.x/3.x) | `%LOCALAPPDATA%\VIctoryBogdy\data` (spoločné pre všetky verzie) |
| VIctory | `<port>\data`, inak `%LOCALAPPDATA%\victory\data` |
| LarpCity a ostatné | `<port>\data` |

Bogdy sa nájde sám podľa vybranej verzie v `%LOCALAPPDATA%\VIctoryBogdy\launcher\config.json`. Ostatné porty sa hľadajú v priečinkoch z Nastavení (aj o dve úrovne nižšie, priečinky so zálohami sa preskočia).

## Čeština vo VIctory Bogdy

Bogdy načíta hru ako modul `bogdy-image-<hash>.dll`, pôvodný `lt_hook.dll` pozná len `victory-/larp-/darner-image`. `npm run cestina` preto vyrobí aj `lt_hook_bogdy.dll` (meno `darner-image` je prepísané na `bogdy-image`, pred úpravou sa overia pôvodné bajty). Keď launcher Bogdy stiahne novú verziu portu, program češtinu doinštaluje sám (značka `%LOCALAPPDATA%\VIctoryBogdy\vice-cz-cestina.txt`).

## Vývoj

```
npm install
npm start              # spustí program
npm run typecheck      # striktný TypeScript
npm test               # rozpoznanie portov
npm run smoke          # celá skúška bez okna (falošné porty a čeština, prenos/záloha/obnova, stiahnutie uloženia z GitHubu)
npm run dist           # inštalačka do release/
```

### Vydanie češtiny

```
npm run cestina           # pripraví cestina-release/ (lt_ui.bin z tools\SubtitleTranslator\czpack, hook z hook\lt_hook.dll)
npm run cestina:publish   # nahrá ju na GitHub (vydanie `cestina`; token z GH_TOKEN, .github-token alebo prihlásenia v Gite)
```

### Vydanie programu

Zvýš `version` v `package.json`, potom `npm run dist` a `npm run dist:publish` (vydanie `vX.Y.Z` s inštalačkou `VIce-CZ-Setup-X.Y.Z.exe`).

Licencia: MIT.
