#!/bin/bash
# Layout sweep: can every screen be scrolled to its end, and is nothing stuck
# under a bottom bar? Phone 390x844, laptop 1280x650, desktop 1440x900; the
# pre-launch (profile-only) pages and the full app; artist, agent, promoter
# and a free artist. Runs on LOCAL DEV only: app on :3002, backend on :5002
# (VITE_API_URL=http://localhost:5002/api), dev database. Exit 1 on any FAIL.
# Born 2026-12-21 after a member could not scroll the pre-launch home on desktop.
set -u
cd "$(dirname "$0")"
OUT=${1:-/tmp/tora-layout-sweep}; rm -rf "$OUT"; mkdir -p "$OUT"
curl -sf http://localhost:5002/api/health >/dev/null || { echo "backend :5002 is not running"; exit 2; }
curl -sf http://localhost:3002 >/dev/null || { echo "app :3002 is not running"; exit 2; }
state() { node devState.cjs "$@" >/dev/null || exit 2; }
run() { node sweep.mjs "$OUT" "$1" "$2" "$PWD/$3" 2>&1 | tee -a "$OUT/sweep.log" | grep -E "^(FAIL|ok)"; }

# Phase 1 (pre-launch) as promoter, agent (no roster, then with artists on TORA), artist
for e in lowhum.fm elliot.marsh jennifer.chang levent.oskay; do state $e@torashoot.local access PROFILE_ONLY; state $e@torashoot.local page OFF; done
run lowhum.fm@torashoot.local promoter-phase1 plan-phase1.mjs
run elliot.marsh@torashoot.local agent-phase1 plan-phase1.mjs
run jennifer.chang@torashoot.local agent-roster-phase1 plan-phase1.mjs
run levent.oskay@torashoot.local artist-phase1 plan-phase1.mjs
for e in lowhum.fm elliot.marsh jennifer.chang levent.oskay; do state $e@torashoot.local access FULL; state $e@torashoot.local page DEMO; done

# Full app: Yearly artist, agent, promoter, and a Free artist
state levent.oskay@torashoot.local tier FREE
for a in han.seoa:artist elliot.marsh:agent shin.woojin:promoter levent.oskay:artist-free; do
  run ${a%%:*}@torashoot.local ${a##*:} plan-full.mjs
  run ${a%%:*}@torashoot.local ${a##*:}-profile plan-profile.mjs
done
state levent.oskay@torashoot.local tier YEARLY

FAILS=$(grep -c "^FAIL" "$OUT/sweep.log"); OKS=$(grep -c "^ok" "$OUT/sweep.log")
echo "layout sweep: $OKS ok, $FAILS FAIL (screenshots + json in $OUT)"
[ "$FAILS" -eq 0 ]
