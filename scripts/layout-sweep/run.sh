#!/bin/bash
# Layout sweep: can every screen be scrolled to its end, and is nothing stuck
# under a bottom bar? Phone 390x844, laptop 1280x650, desktop 1440x900; the
# pre-launch (profile-only) pages and the full app; artist, agent, promoter
# and a free artist. Exit 1 on any FAIL.
#   npm run sweep   on the local test world: nothing to start, no real database
#   ./run.sh        on LOCAL DEV: app on :3002, backend on :5002
#                   (VITE_API_URL=http://localhost:5002/api), dev database
# Born 2026-12-21 after a member could not scroll the pre-launch home on desktop.
set -u
cd "$(dirname "$0")"
OUT=${1:-/tmp/tora-layout-sweep}; rm -rf "$OUT"; mkdir -p "$OUT"
[ -n "${TORA_LOCAL_WORLD:-}" ] || curl -sf http://localhost:5002/api/health >/dev/null || { echo "backend :5002 is not running"; exit 2; }
[ -n "${TORA_LOCAL_WORLD:-}" ] || curl -sf http://localhost:3002 >/dev/null || { echo "app :3002 is not running"; exit 2; }
state() { node devState.cjs "$@" >/dev/null || exit 2; }
run() { node sweep.mjs "$OUT" "$1" "$2" "$PWD/$3" 2>&1 | tee -a "$OUT/sweep.log" | grep -E "^(FAIL|ok)"; [ "${PIPESTATUS[0]}" -eq 0 ] || touch "$OUT/.crashed"; }
# Accounts don't depend on each other: up to 3 at once (each is a headless Chrome).
trap 'trap - INT TERM; kill 0; exit 130' INT TERM # background runs ignore Ctrl-C by themselves
queue() { while [ "$(jobs -rp | wc -l)" -ge 3 ]; do sleep 1; done; "$@" & }

# Phase 1 (pre-launch) as promoter, agent (no roster, then with artists on TORA), artist
for e in lowhum.fm elliot.marsh jennifer.chang levent.oskay; do state $e@torashoot.local access PROFILE_ONLY; state $e@torashoot.local page OFF; done
queue run lowhum.fm@torashoot.local promoter-phase1 plan-phase1.mjs
queue run elliot.marsh@torashoot.local agent-phase1 plan-phase1.mjs
queue run jennifer.chang@torashoot.local agent-roster-phase1 plan-phase1.mjs
queue run levent.oskay@torashoot.local artist-phase1 plan-phase1.mjs
wait
for e in lowhum.fm elliot.marsh jennifer.chang levent.oskay; do state $e@torashoot.local access FULL; state $e@torashoot.local page DEMO; done

# Full app: Yearly artist, agent, promoter, a Free artist, and a radio's own profile
state levent.oskay@torashoot.local tier FREE
full() { run "$1@torashoot.local" "$2" plan-full.mjs; run "$1@torashoot.local" "$2-profile" plan-profile.mjs; }
queue full han.seoa artist
queue full elliot.marsh agent
queue full shin.woojin promoter
queue full levent.oskay artist-free
queue run lowhum.fm@torashoot.local radio-profile plan-profile.mjs
wait
state levent.oskay@torashoot.local tier YEARLY

FAILS=$(grep -c "^FAIL" "$OUT/sweep.log"); OKS=$(grep -c "^ok" "$OUT/sweep.log")
echo "layout sweep: $OKS ok, $FAILS FAIL (screenshots + json in $OUT)"
[ -e "$OUT/.crashed" ] && { echo "a run crashed: see $OUT/sweep.log"; exit 1; }
[ "$FAILS" -eq 0 ]
