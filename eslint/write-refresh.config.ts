/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The browser half of the write-refresh contract (DEC-1667, ADR-068 D4 to D7,
 * `.claude/rules/data-loading.md` §4 and §5): six `sovrium/*` rules over the
 * islands.
 *
 * - `sovrium/planned-query-only` — an island reads through `planned-query.ts`,
 *   declaring what it reads; every island file but the wrapper itself.
 * - `sovrium/no-hand-cache-write` — the cache is written after a write by
 *   `applyWrite` only; every island file but `runtime/apply-write*.ts`.
 * - `sovrium/no-document-reload` — no `location.reload()` and no document
 *   navigation outside `followAddress`; its permanent exceptions are named in
 *   the rule, with their reasons.
 * - `sovrium/no-island-read-fetch` — the sibling of `planned-query-only` for a
 *   hand-written READ `fetch(` (no init, or no `method`, or GET/HEAD); every
 *   island file but `islands/runtime/`, the transport the planned reads and
 *   the write primitive are built on. A write `fetch` is not its business, so
 *   it never reports what `no-hand-cache-write` reports. Existing sites are
 *   frozen (ADR-072); each moves onto `usePlannedQuery`.
 * - `sovrium/island-write-through-runtime` — a record write (a write `fetch` to the
 *   records API, the records RPC client, the record mutation hooks) goes through the
 *   write runtime: its headers are a `beginWrite` handle's, and its answer is settled
 *   (DL5.3). Every island file but the runtime's own `runtime/apply-write*.ts` — NOT
 *   all of `runtime/`. Its ONE permanent exception is the unload flush in
 *   {@link UNLOAD_FLUSH}; its frozen sites are {@link ISLAND_WRITE_BYPASSES}, each
 *   with its reason, held equal to `eslint-suppressions.json` by the rule's real-tree
 *   test.
 *
 * - `sovrium/island-read-forwards-signal` — every `queryFn` takes TanStack's
 *   abort `signal` and passes it on, so a read its reader left is cancelled
 *   (DL4.3). Every island file, the runtime included.
 *
 * Existing sites are frozen in `eslint-suppressions.json` (ESLint's own
 * suppressions file, which only shrinks: a new site fails, and
 * `bun run lint:prune-suppressions` banks a drained one). Tests are out of
 * scope: a unit test may drive the cache or a fake `location` freely.
 *
 *
 * NO `plugins` KEY — see `eslint/rules/plugin.ts`.
 */

import type { Linter } from 'eslint'

const ISLANDS = ['src/presentation/islands/**/*.ts', 'src/presentation/islands/**/*.tsx']
const TESTS = ['**/*.test.ts', '**/*.test.tsx']

/**
 * The record writes allowed to bypass the write runtime FOR GOOD, with the reason: a
 * `keepalive: true` write in one of these files is not reported (any other write there is).
 */
export const UNLOAD_FLUSH: Readonly<Record<string, string>> = {
  'src/presentation/islands/data-table/text-cell-editor.tsx':
    'the pending cell edit flushed with `keepalive` while the page unloads: no page is left to ' +
    'settle the answer or load the runtime, and a TanStack mutation would be aborted with the island',
}

/**
 * Every record write frozen in `eslint-suppressions.json` for
 * `sovrium/island-write-through-runtime`, with why it is a bypass. ALL are to convert.
 * Shrink-only: a converted file leaves this table, and `bun run lint:prune-suppressions`
 * banks it, in the same commit; the rule's real-tree test fails while either disagrees with
 * the tree.
 */
export const ISLAND_WRITE_BYPASSES: Readonly<Record<string, string>> = {
  'src/presentation/islands/ai-chat-island/drafts-panel.tsx':
    'to convert: each accepted AI draft is created by a bare POST to the records API, no mutation id ' +
    '(its `/api/ai/drafts` call is not a record write)',
  'src/presentation/islands/overlays/dialog-confirm-action.ts':
    "to convert: a confirm dialog's record DELETE sent bare, the deleted record stays in every list",
  'src/presentation/islands/overlays/record-drawer-crud.ts':
    "to convert: a drawer footer's DELETE and PATCH sent bare, then announced on the event bus",
  'src/presentation/islands/overlays/record-drawer-record-menu.tsx':
    "to convert: the drawer menu's DELETE sent bare, then `sovrium:crud-success` dispatched by hand",
  'src/presentation/islands/overlays/record-drawer-save.ts':
    "to convert: the drawer's create POST and edit PATCH sent bare",
  'src/presentation/islands/runtime/record-button-core.tsx':
    'to convert: a record button press (an automation run on the record) sent with no mutation id; ' +
    '`action-executor.ts` names the same kind of press with `automation-press-headers`',
  'src/presentation/islands/runtime/ai-proposal-review.ts':
    'to convert: accepting an AI proposal PATCHes the record with a press mutation id and announces ' +
    'on the bus instead of `beginWrite` / `settle`',
  'src/presentation/islands/data-table/island/create-record-data.ts':
    '`postRecord` takes its headers from an OPTIONAL parameter (default `{}`), so a caller can send ' +
    'the create bare; to convert by making the handle required',
  'src/presentation/islands/crud-form-island/use-auto-save.ts':
    "to convert: the form's auto-save runs `useUpdateRecord` with no write headers " +
    '(`hooks/use-field-persistence.ts` passes them and is compliant)',
  'src/presentation/islands/form-controls/signature-canvas.ts':
    'to convert: a signature POST to `/records/:id/signatures/:field` writes the field with no mutation id',
}

export default [
  {
    files: ISLANDS,
    ignores: [...TESTS, 'src/presentation/islands/runtime/planned-query.ts'],
    rules: { 'sovrium/planned-query-only': 'error' },
  },
  {
    files: ISLANDS,
    // The seed reader (`runtime/seed-page-data.ts`) joins this list in the commit that
    // creates it: an ignore over a file that does not exist yet exempts nothing and reads as cover.
    ignores: [...TESTS, 'src/presentation/islands/runtime/apply-write*.ts'],
    rules: { 'sovrium/no-hand-cache-write': 'error' },
  },
  {
    files: ISLANDS,
    ignores: TESTS,
    rules: { 'sovrium/no-document-reload': 'error' },
  },
  {
    files: ISLANDS,
    ignores: [...TESTS, 'src/presentation/islands/runtime/**'],
    rules: { 'sovrium/no-island-read-fetch': 'error' },
  },
  {
    files: ISLANDS,
    ignores: [...TESTS, 'src/presentation/islands/runtime/apply-write*.ts'],
    rules: {
      'sovrium/island-write-through-runtime': ['error', { unloadFlush: Object.keys(UNLOAD_FLUSH) }],
    },
  },
  {
    files: ISLANDS,
    ignores: TESTS,
    rules: { 'sovrium/island-read-forwards-signal': 'error' },
  },
] satisfies Linter.Config[]
