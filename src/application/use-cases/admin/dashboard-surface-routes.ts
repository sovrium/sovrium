/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ONE `/_admin`-stripped sub-path question the console still parses.
 *
 * ─── WHY ONE PARSER IS ENOUGH ──────────────────────────────────────────────
 *
 * The console's surfaces, the Data destinations, the design-system pages and the per-type pages,
 * are authored pages of the embedded preset, matched by the ordinary page router against a declared
 * `path` — including the two families whose segments are open-valued, which `page.params` vouches
 * for by naming the read endpoint their domain comes from.
 *
 * The question here is the MOUNT's, and it is not about routing at all: it is
 * the one place the console is allowed to look at the operator's schema, in
 * order to merge the table a Records grid is about to bind.
 */

/**
 * Parse a RECORDS sub-path — `/records/{table}` or `/records/{table}/{id}` — to
 * the table it names, or `undefined`.
 *
 * ─── WHY ONLY THE RECORDS SEGMENT ──────────────────────────────────────────
 *
 * Every other Data destination is an authored page of the embedded preset, matched by the ordinary
 * page router, so no general `/{page}[/{object}]` parser is needed.
 *
 * ─── WHAT THE ONE CALLER NEEDS IT FOR ──────────────────────────────────────
 *
 * The deliberate platform seam: a config page cannot inject the OPERATOR's
 * table into `app.tables`, so the mount merges it when the requested path names
 * one (`routeBoundOperatorTables`, `embedded-app-mount.ts`). That is the
 * one place the mount knows the operator schema, and it is documented as such
 * rather than hidden.
 *
 * ─── TWO SHAPES, ONE TABLE ─────────────────────────────────────────────────
 *
 * The records grid (`/records/{table}`) and the read-only page per record
 * (`/records/{table}/{id}`) both bind `$param.table`, so both need the table
 * merged. The record id is not read here: whether the table holds it is the
 * renderer's question, answered 404 like an unknown table. Four segments or more
 * name no console page and answer `undefined`, so nothing is merged into a
 * request that is about to 404 anyway.
 *
 * Only the `records` segment. The section's former `/tables/…` addresses are
 * answered 301 by the console's `redirects` before any page resolves, so a
 * request reaching the mount under `tables` is about to 404 and needs no merge.
 *
 *  - `/records/contacts`     → `'contacts'`
 *  - `/records/contacts/7`   → `'contacts'`
 *  - `/records`              → undefined (the directory; no table to merge)
 *  - `/records/a/b/c`        → undefined
 *  - `/submissions/contact`  → undefined (not a records page)
 */
export function parseRecordsGridRoute(dashboardPath: string): string | undefined {
  const segments = dashboardPath.split('/').filter((segment) => segment.length > 0)
  if (segments.length < 2 || segments.length > 3 || segments[0] !== 'records') return undefined
  return segments[1]
}
