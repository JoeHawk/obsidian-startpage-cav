#!/usr/bin/env bash
# Build the VaultCAV start page fork and install it in Nora's settings.
# What: npm can't run inside a connected folder (deletes are blocked there), so the source is copied
#       to the VM home, built there, and only main.js, styles.css, manifest.json go back.
# Usage (device_bash on Matthy's PC):  bash "$HOME/mnt/_vaultCAV/Matthy/.startpage-cav/cav/build-in-vm.sh" [--install]
#       --install also copies the build to .obsidian-nora/plugins/startpage-cav/ (Obsidian closed on Nora's laptop).
set -euo pipefail
SRC="$HOME/mnt/_vaultCAV/Matthy/.startpage-cav"
DEST="$HOME/mnt/_vaultCAV/.obsidian-nora/plugins/startpage-cav"
BUILD="$HOME/build-startpage-cav"
mkdir -p "$BUILD"
rsync -a --delete --exclude .git --exclude node_modules --exclude dist "$SRC/" "$BUILD/"
cd "$BUILD"
[ -d node_modules ] || npm ci --no-audit --no-fund
npm run build
if [ "${1:-}" = "--install" ]; then
  mkdir -p "$DEST"
  cp dist/main.js dist/styles.css dist/manifest.json "$DEST/"
  md5sum dist/main.js "$DEST/main.js"
fi
