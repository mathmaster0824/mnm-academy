#!/usr/bin/env bash
set -euo pipefail

bundle_dir=${1:?Pass the prepared test bundle directory}
MNM_BULK_VIDEO_APP_ROOT="$bundle_dir/public"
MNM_CHROMIUM=${MNM_CHROMIUM:-$(node -p "require('playwright').chromium.executablePath()")}
export MNM_BULK_VIDEO_APP_ROOT MNM_CHROMIUM

firebase_args=(
  emulators:exec
  --only firestore
  --project demo-mnm-class-video
  --config "$bundle_dir/firebase/firebase.json"
  'node tests/class-bulk-video-emulator.cjs'
)
firebase "${firebase_args[@]}"
