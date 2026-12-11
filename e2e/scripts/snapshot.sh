#!/usr/bin/env bash
# Snapshot the live app tree into e2e/.snapshot/app, build it there and (optionally) serve it on :4174.
# The app agent edits src/ concurrently and owns ports 4173/5173, so the suite NEVER builds from or serves the live tree.
#
#   scripts/snapshot.sh sync     # rsync + node_modules symlink
#   scripts/snapshot.sh build    # sync + vite build (in the snapshot)   == "take a (new) snapshot"
#   scripts/snapshot.sh serve    # serve the EXISTING snapshot's dist on :4174 (foreground; used by Playwright's webServer).
#                                # Never re-syncs, so a test session sees one frozen app version. Builds a snapshot only if none exists.
#                                # E2E_RESNAPSHOT=1 forces a fresh snapshot first.
#
# `tsc -b` is deliberately skipped: its tsbuildinfo lives in node_modules/.tmp, which is symlinked to the live tree
# (shared state with the app agent). The app's own `npm run typecheck` is the type gate; this builds with vite only.
set -euo pipefail

E2E_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ROOT="$(cd "$E2E_DIR/.." && pwd)"
SNAP="${E2E_SNAP_DIR:-$E2E_DIR/.snapshot/app}" # E2E_SNAP_DIR=.snapshot/baseline serves the A/B baseline build
PORT="${E2E_PORT:-4174}"
cmd="${1:-serve}"

sync_tree() {
  mkdir -p "$SNAP"
  rsync -a --delete \
    --exclude node_modules --exclude e2e --exclude dist --exclude .git --exclude .vitest --exclude .vite \
    "$ROOT"/ "$SNAP"/
  ln -sfn "$ROOT/node_modules" "$SNAP/node_modules"
  # record what was snapshotted (for reports)
  { date -u +"%Y-%m-%dT%H:%M:%SZ"; (cd "$ROOT" && find src docs -type f -exec stat -f '%m' {} + 2>/dev/null | sort -n | tail -1); } > "$E2E_DIR/.snapshot/STAMP" 2>/dev/null || true
  echo "[snapshot] synced $ROOT -> $SNAP"
}

build_tree() {
  (cd "$SNAP" && ./node_modules/.bin/vite build --logLevel warn)
  echo "[snapshot] built $SNAP/dist"
}

case "$cmd" in
  sync) sync_tree ;;
  build) sync_tree; build_tree ;;
  serve)
    if [ ! -f "$SNAP/dist/index.html" ] || [ "${E2E_RESNAPSHOT:-0}" = "1" ]; then sync_tree; build_tree; fi
    cd "$SNAP"
    exec ./node_modules/.bin/vite preview --port "$PORT" --strictPort --host localhost
    ;;
  *) echo "usage: $0 sync|build|serve" >&2; exit 2 ;;
esac
