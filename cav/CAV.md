# VaultCAV fork of kuzzh/obsidian-startpage

Nora's start page in VaultCAV. Plugin id `startpage-cav`, installed only in `.obsidian-nora`.

- Base: upstream 0.7.2. Upstream remote: `upstream` (kuzzh). Merge upstream changes only when useful.
- Our code: skin `src/core/skins/cavskin.ts` + `src/styles/cav.css`, locale `locales/ro.json`, small hooks in
  `startpagecreator.ts` (skin choice, no search on keypress), `startpageview.ts` (view type), `i18n.ts`, `types.ts`, `main.ts`, `manifest.json`.
- Build: `cav/build-in-vm.sh` (see its header).
- Roadmap: F4 Romanian, no search/new note/footer, tabs (done in 0.7.2-cav.1) · F1 „Fixate” from `Matthy/(System/(home/Fixate.md`, live (0.7.2-cav.2) ·
  F2+F3 per-tab modes `cavTabModes` (clienti / dosare / documente) (0.7.2-cav.3) ·
  F5 everything found, not configured (0.7.2-cav.4, 3 Dec 2026): tabs = root folders with files minus `cavHiddenFolders`
  (`tabFolderPaths` = order only), mode inferred from notes (`fel`), Clienți as a gallery of square images or initials,
  Dosare/Consultanță with a second row of tabs per client folder, re-render also on metadata changes, active tab kept by id ·
  F6 Tipizate gallery (0.7.2-cav.5, 3 Dec 2026): mode `tipizate` (default `cavTabModes`), chat-style cards (first-page picture from
  `cavTemplateThumbs`, made by `_claude/!projects/!Tipizate/!scripts_Tipizate/thumbs.py`; type badge; title; subtitle = first-level
  subfolder), button „Folosește” → copy „<name> <date>” in `cavInboxFolder` + open with the default program ·
  0.7.2-cav.6: only buttons act (no card click), „Modifică” opens the template itself, sub-tabs per area (shared `subTabs` helper with Dosare) ·
  0.7.2-cav.8: every tab scrolls (the whole panel is one scroll area, sub-tab row sticky, position kept across re-renders) ·
  0.7.2-cav.9: mode `research` (default for Research; `cavTabModes` defaults now merge over saved settings): sub-tabs per area,
  kind tag (Legislație/Jurisprudență/Doctrină/Ghid) read from the name by `sourceKind`; coloured type badge for every non-note file in lists ·
  0.7.2-cav.10: switch „Ultimul an” (`cavLastYear`, default on, saved) on clienti/dosare tabs: last 365 days by `ultima_activitate` or termen ahead, strict; clients via their dosare; sub-tabs filtered ·
  0.7.2-cav.11: files Obsidian can't show (docx, xlsx…) open straight in their program (via openNote they left an empty tab → a second start page).
- Idea (Matthy, 3 Dec 2026), only if the clients get very many: replace the sub-tab chips with a left sidebar listing them. Until then the chip row wraps and stays sticky (his choice).
- Idea (Matthy, 3 Dec 2026): a tab „Instanțe” (only the name so far; content not discussed).
