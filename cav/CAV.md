# VaultCAV fork of kuzzh/obsidian-startpage

Nora's start page in VaultCAV. Plugin id `startpage-cav`, installed only in `.obsidian-nora`.

- Base: upstream 0.7.2. Upstream remote: `upstream` (kuzzh). Merge upstream changes only when useful.
- Our code: skin `src/core/skins/cavskin.ts` + `src/styles/cav.css`, locale `locales/ro.json`, small hooks in
  `startpagecreator.ts` (skin choice, no search on keypress), `startpageview.ts` (view type), `i18n.ts`, `types.ts`, `main.ts`, `manifest.json`.
- Build: `cav/build-in-vm.sh` (see its header).
- Roadmap: F4 Romanian, no search/new note/footer, tabs (done in 0.7.2-cav.1) · F1 „Fixate” from `Matthy/(System/(home/Fixate.md`, live (0.7.2-cav.2) ·
  F3 per-tab content (notes only / documents) · F2 Clienți/Dosare with Nora's notes only.
