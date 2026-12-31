#!/usr/bin/env bash
#
# Copyright (c) 2025-2026 ESSENTIAL SERVICES
# Licensed under the Business Source License 1.1 (see LICENSE.md).
#
# patient-hdiutil.sh: macOS's `hdiutil`, with more patience for one failure.
#
# To make the .dmg, Tauri's `bundle_dmg.sh` mounts a writable image, fills it,
# and detaches it. Another process of the machine can still hold the volume at
# that moment: `hdiutil detach` then exits 16, "Resource busy". Tauri's script
# asks three times within about six seconds, gives up, and the whole build
# fails, after the app was compiled, signed and notarized.
#
# The macOS build lanes put this script first on the PATH under the name
# `hdiutil`. A `detach` that exits 16 is asked again, up to 5 times, 10 seconds
# apart: about two minutes over the three calls Tauri's script makes. It is the
# same image that is waited for, so nothing is compiled, signed or notarized
# twice, and a failed try leaves nothing to clean up. Never `-force`: a volume
# that stays busy fails the build.
#
# Every other `hdiutil` command, and every other exit code, passes through
# unchanged.
#
# Env (for the tests): PATIENT_HDIUTIL_REAL, PATIENT_HDIUTIL_WAIT_SECONDS.

set -u

REAL="${PATIENT_HDIUTIL_REAL:-/usr/bin/hdiutil}"
WAIT_SECONDS="${PATIENT_HDIUTIL_WAIT_SECONDS:-10}"
MAX_TRIES=5
BUSY=16

if [ "${1:-}" != 'detach' ]; then
  exec "${REAL}" "$@"
fi

for try in $(seq 1 "${MAX_TRIES}"); do
  "${REAL}" "$@"
  code=$?
  if [ "${code}" -ne "${BUSY}" ] || [ "${try}" -eq "${MAX_TRIES}" ]; then
    break
  fi
  echo "hdiutil detach: still busy, try ${try} of ${MAX_TRIES}; next one in ${WAIT_SECONDS} s" >&2
  sleep "${WAIT_SECONDS}"
done

# The bundler shows this script's output only when the build fails, so a
# detach that needed more than one try is said on the run's summary page.
if [ "${try}" -gt 1 ] && [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
  echo "macOS disk image: \`hdiutil detach\` was busy, exit ${code} after ${try} tries." \
    >> "${GITHUB_STEP_SUMMARY}"
fi
exit "${code}"
