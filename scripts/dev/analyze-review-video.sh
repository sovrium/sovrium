#!/usr/bin/env bash
#
# Copyright (c) 2025-2026 ESSENTIAL SERVICES
# Licensed under the Business Source License 1.1 (see LICENSE.md).
#
# analyze-review-video.sh — turn a screen-capture of a Sovrium surface into
# Claude-readable material (transcript + frames), written INTO the review's dated
# folder alongside review.md. The folder is local working material: gitignored whole,
# never committed. What a review settles goes into a story, a spec, a decision or an issue.
#
# See docs/user-stories/REVIEWS.md for the full convention.
#
# Usage:
#   bash scripts/dev/analyze-review-video.sh <video> <console|template> <surface> [date] [interval-s]
#
# Examples:
#   bash scripts/dev/analyze-review-video.sh docs/user-stories/as-business-admin/admin/console/design-system/reviews/2026-09-16/capture.mov console design-system
#   bash scripts/dev/analyze-review-video.sh ~/Desktop/crm.mov template demo-crm 2026-07-24 10
#
# Env:
#   SOVRIUM_WHISPER_MODEL  explicit path to a GGML model (.bin). Overrides auto-detection.
#   SOVRIUM_WHISPER_LANG   transcript language (default: fr)
#
# Model: prefers ggml-large-v3 (highest accuracy) under ./models/, then any ggml-*.bin found.
#
# Note: uses BSD `sed -i ''` (macOS). This is a local dev utility, not part of `bun run quality`.

set -euo pipefail

# ---- locate repo root (script lives in scripts/dev/) ----------------------------
# Two levels up, not one: this file moved from scripts/ to scripts/dev/ and the
# ".." was left behind, which resolved REPO_ROOT to scripts/ and wrote every review
# under scripts/docs/user-stories/... instead of docs/user-stories/... . The guard
# below is what makes that class of breakage loud instead of silent.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
[ -f "$REPO_ROOT/package.json" ] || {
  printf 'Error: %s\n' "repo root not found (no package.json at $REPO_ROOT)" >&2
  exit 1
}
cd "$REPO_ROOT"

# ---- args -----------------------------------------------------------------------
VIDEO="${1:-}"
KIND="${2:-}"
SURFACE="${3:-}"
DATE="${4:-$(date +%F)}"
INTERVAL="${5:-5}"
LANG="${SOVRIUM_WHISPER_LANG:-fr}"

usage() {
  echo "Usage: bash scripts/dev/analyze-review-video.sh <video> <console|template> <surface> [date] [interval-s]" >&2
  exit 1
}

[ -n "$VIDEO" ] && [ -n "$KIND" ] && [ -n "$SURFACE" ] || usage
[ -f "$VIDEO" ] || { printf 'Error: %s\n' "video not found: $VIDEO" >&2; exit 1; }

case "$KIND" in
  # The operator console, by area (`design-system`, `dashboard`, …).
  console) REVIEW_DIR="docs/user-stories/as-business-admin/admin/console/$SURFACE/reviews/$DATE" ;;
  template) REVIEW_DIR="docs/user-stories/template-apps/$SURFACE/reviews/$DATE" ;;
  *) printf 'Error: %s\n' "kind must be 'console' or 'template' (got: $KIND)" >&2; usage ;;
esac

command -v ffmpeg >/dev/null || { printf 'Error: %s\n' "ffmpeg not found (brew install ffmpeg)" >&2; exit 1; }

# ---- whisper model detection (prefers large-v3) ---------------------------------
find_model() {
  if [ -n "${SOVRIUM_WHISPER_MODEL:-}" ] && [ -f "${SOVRIUM_WHISPER_MODEL}" ]; then
    printf '%s' "$SOVRIUM_WHISPER_MODEL"; return 0
  fi
  local c
  for c in \
    "$REPO_ROOT"/models/ggml-large-v3.bin \
    "$HOME"/.cache/whisper/ggml-large-v3.bin \
    "$REPO_ROOT"/models/ggml-*.bin \
    "$HOME"/.cache/whisper/ggml-*.bin \
    "$HOME"/Library/Application\ Support/whisper/ggml-*.bin \
    "$REPO_ROOT"/ggml-*.bin; do
    [ -f "$c" ] && { printf '%s' "$c"; return 0; }
  done
  return 1
}

# ---- review skeleton ------------------------------------------------------------
generate_skeleton() {
  local out="$1"
  if [ -f "$out" ]; then echo "  ↳ $out already exists — keeping it"; return; fi
  cat > "$out" <<'SKEL'
# Review — __SURFACE__ — __DATE__

> Local working material, gitignored whole: the capture video · `audio.wav` · `frames/` ·
> this file · `transcript.srt` · `evidence/*.jpg`
> Status: raw → to triage into a plan
> Owner-agent hints: UI/UX/copy → product-surface-pilot · missing capability → product-specs-architect

## Summary

_2–3 sentences on the overall state and the headline problems._

## Findings

| # | Route / screen | Severity | Finding | Evidence | Proposed action | Agent |
|---|----------------|----------|---------|----------|-----------------|-------|
| 1 |  |  |  | `evidence/…` · mm:ss |  |  |
SKEL
  sed -i '' -e "s|__SURFACE__|$SURFACE|g" -e "s|__DATE__|$DATE|g" "$out"
}

# ---- run ------------------------------------------------------------------------
echo "▶ Review: $KIND / $SURFACE / $DATE  →  $REVIEW_DIR"
mkdir -p "$REVIEW_DIR/frames" "$REVIEW_DIR/evidence"
: > "$REVIEW_DIR/evidence/.gitkeep"

echo "1/3 · extracting audio (16 kHz mono) …"
ffmpeg -hide_banner -loglevel warning -y -i "$VIDEO" \
  -ar 16000 -ac 1 -c:a pcm_s16le "$REVIEW_DIR/audio.wav"

echo "2/3 · transcript …"
if MODEL="$(find_model)"; then
  echo "  ↳ model: $MODEL (lang=$LANG)"
  # -mc 0 (--max-context) is load-bearing, not tuning. whisper.cpp defaults to -1
  # (unlimited text context), which lets the decoder carry context across the long
  # silences of a narrated screen capture and fall into repetition loops — the same
  # sentence emitted dozens of times with millisecond-wide cues. Resetting context
  # per segment costs a little cross-sentence coherence and buys a usable transcript.
  whisper-cli -m "$MODEL" -l "$LANG" -mc 0 -f "$REVIEW_DIR/audio.wav" \
    --output-srt -of "$REVIEW_DIR/transcript"
else
  echo "  ⚠ no GGML model found — skipping transcript."
  echo "    Set SOVRIUM_WHISPER_MODEL=/path/ggml-large-v3.bin or put ggml-large-v3.bin under ./models/."
fi

echo "3/3 · frames (1 every ${INTERVAL}s) …"
ffmpeg -hide_banner -loglevel warning -y -i "$VIDEO" \
  -vf "fps=1/$INTERVAL,scale=1280:-1" -q:v 3 "$REVIEW_DIR/frames/frame_%04d.jpg"

generate_skeleton "$REVIEW_DIR/review.md"

echo
printf '%s\n' "Review written to $REVIEW_DIR/"
echo "   To read: review.md · transcript.srt · evidence/ · frames/"
echo "   The folder stays on this machine: it is gitignored, never committed."
echo
echo "Next: ask Claude → \"lis $REVIEW_DIR/ (transcript + frames) et remplis review.md\""
