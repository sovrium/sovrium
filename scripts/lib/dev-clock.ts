/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The fixed "now" of a parity run, read once and handed to BOTH clocks.
 *
 * A parity run compares a live template against boards drawn on one day. The
 * browser's clock is pinned by the harness (`--clock`, `context.clock`); the
 * SERVER's is pinned by the engine's `SOVRIUM_DEV_CLOCK`, which a preview reads
 * at boot (`bun run app:template <slug> --clock <iso>`). Both flags parse the
 * instant here, so the two sides of a run cannot disagree about what a valid
 * instant is.
 *
 * Imported by `scripts/harness/console-capture/` and `scripts/dev/app-template.ts`.
 */

/** The engine's development-clock variable: an ISO 8601 instant read at boot. */
export const DEV_CLOCK_ENV = 'SOVRIUM_DEV_CLOCK'

/**
 * Parse `--clock`. An ISO instant WITH an offset or `Z` only: a bare local time
 * would be read in whatever zone the machine is in, and the two sides of a
 * parity run must agree on "now" to the second.
 */
export const parseClock = (raw: string): Date => {
  if (!/(?:Z|[+-]\d{2}:\d{2})$/.test(raw) || Number.isNaN(Date.parse(raw)))
    throw new Error(
      `--clock must be an ISO instant with an offset or Z (e.g. 2026-09-24T10:00:00+02:00), got \`${raw}\``
    )
  return new Date(raw)
}
