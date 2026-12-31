/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  expectTokenBound,
  expectTokenNotBound,
  isTokenBound,
} from '@/specs/fixtures/token-contract'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { AiTestHelper } from '@/specs/fixtures/ai'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for rendering the AI-compute refinement status in the grid.
 *
 * Source story: docs/user-stories/as-developer/pages/data-components/data-table.md
 *   → US-PAGES-DATA-COMPONENTS-DATA-TABLE-AI-STATUS
 *
 * ## Why a reader needs the status
 *
 * AI-compute fields resolve in two tiers (DEC-030): a deterministic baseline is written
 * synchronously, then a worker refines it with the real provider. On a provider failure the
 * baseline stays and the status becomes `failed`, with the error. The baseline therefore SURVIVES a
 * failed refinement, and it is honest, plausible-looking content: without a marker, a reader
 * looking at the cell has no way to know it was never refined.
 *
 * That holds for every AI field: the baseline of an `ai-extract`, an `ai-translate` or an
 * `ai-sentiment` reads as an answer. The grid therefore marks the values that are not refined.
 *
 * The grid reads the LIST endpoint (`/records?page=&limit=`), so the status block travels on that
 * response as it does on `GET /api/tables/:t/records/:id`. The record drawer, which reads the
 * single-record endpoint, has its own specs in
 * `specs/pages/overlays/record-drawer-ai-refinement-status.spec.ts`.
 *
 * ## The wire contract these specs render
 *
 * ```jsonc
 * "_aiCompute": { "summary": { "status": "failed", "error": "provider unavailable" } }
 * ```
 *
 * `status` is one of FOUR values — `pending` | `refined` | `failed` | `skipped`
 * (`AiComputeStatusValue`). `skipped` is the user-override state: the worker
 * re-read the value, found a user edit, and declined to clobber it. The
 * projection carries `status` and an optional `error`; it drops `attempt`.
 *
 * ## The affordance, and why it is chrome
 *
 * ADR-024 A7 decides this. Its operational test is *who chose the vocabulary*: colour is admitted
 * where it renders **data** the app author declared, and refused where it renders **the platform**.
 * `pending` / `refined` / `failed` / `skipped` is a vocabulary **Sovrium** chose, so a refinement
 * indicator is chrome and stays monochrome, however much it looks like a status chip. **`error`**
 * is the one colour chrome may use, so a genuine failure may carry it.
 *
 * That yields:
 *
 * | status    | affordance                                                        |
 * | --------- | ----------------------------------------------------------------- |
 * | `refined` | **none** — the value stands alone                                 |
 * | `skipped` | **none** — the value is the user's own, and is trustworthy        |
 * | `pending` | monochrome marker, named "refining"                               |
 * | `failed`  | `error`-toned marker naming the failure, the fallback, the reason |
 *
 * `refined` and `skipped` carrying NOTHING is load-bearing: a healthy value is never decorated, and
 * that is asserted as a count of zero rather than assumed.
 *
 * Per ADR-024 D4 the failed state **says what happened and what to do next** —
 * it does not merely mark itself. The next step it points to uses capability
 * that already ships (the field is editable; a user edit marks `skipped`), so
 * no retry endpoint is implied.
 *
 * ## How these assertions avoid being vacuous
 *
 * **All four rows carry a BYTE-IDENTICAL stored value.** That is the whole design of the fixture.
 * Because the text is the same in every row, no comparison can pass on the value — any difference a
 * reader perceives must come from the affordance itself. `expect(failedText).not.toBe(refinedText)`
 * is therefore load-bearing.
 *
 * Assertions read RENDERED TEXT, ACCESSIBLE NAMES and COMPUTED STYLES — never a
 * class name and never a bare attribute. An attribute assertion would pass
 * against an implementation that threads a prop and paints nothing.
 *
 * **The explanation is read as one string, not located as one element.** -004 follows
 * `aria-describedby` from the marker to whatever it describes, concatenates that text once, and
 * asserts each fact against the one string: independent of how the markup splits the prose, scoped
 * to the marker, and unable to be answered by the marker's own name. `not refined` is not accepted
 * as the explanation of the fallback: "this value was not refined" and "what you are looking at is
 * the locally computed fallback" are different facts, and only the second one is what D4 asks for.
 *
 * Colour is asserted as a token contract (`specs/fixtures/token-contract.ts`): the pending marker
 * binds the muted-foreground role, the failed marker binds an error role and not the muted one. A
 * role holds whatever the theme resolves it to, where a resolved pixel would not.
 *
 * Single-dialect (postgres default): what a cell renders is a client-side
 * concern, and the status table is plain portable columns either way.
 */

// ---------------------------------------------------------------------------
// Colour roles — `--color-*` theme variable first, the shadcn variable as fallback.
// ---------------------------------------------------------------------------

/** The muted ink chrome uses for a neutral marker. */
const MUTED_INK = ['--color-muted-foreground', '--muted-foreground'] as const

/**
 * Whether a marker's ink is an error role: shadcn's `destructive`, or the theme's error foreground.
 */
const paintsErrorInk = async (marker: Locator): Promise<boolean> =>
  (await isTokenBound(marker, 'color', ['--color-destructive'])) ||
  isTokenBound(marker, 'color', ['--color-error-fg', '--sv-error-fg'])

// ---------------------------------------------------------------------------
// Fixture — four rows, ONE stored value, four provenances.
// ---------------------------------------------------------------------------

const APP_NAME = 'data-table-ai-status-app'

/**
 * The single summary string every row stores. Identical everywhere ON PURPOSE: it is what forces
 * every comparison in this file to be answered by the affordance rather than by the text. It is
 * plausible prose that reads as refined whether or not it ever was.
 */
const SHARED_SUMMARY = 'Coastal ecosystems face accelerating change.'

/** The provider failure recorded on the `failed` row, surfaced to the reader. */
const RECORDED_ERROR = 'provider unavailable'

/** `FAILED-ROW`'s id, as the record API serialises it on the LIST endpoint. */
const FAILED_ROW_ID = '2'

const aiStatusApp = {
  name: APP_NAME,
  tables: [
    {
      name: 'articles',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'body', type: 'long-text' },
        {
          name: 'summary',
          type: 'ai-summary',
          sourceFields: ['body'],
          computeOn: 'create',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    // The pays-nothing control: a table declaring NO ai-* field at all.
    {
      name: 'plain',
      fields: [{ name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    // No page reads it: it holds the one owed refinement that tells the
    // pending cases when the start-up resume is over (see bootWithProviderPastResume).
    {
      name: 'resume_probe',
      fields: [
        { name: 'note', type: 'long-text' },
        { name: 'digest', type: 'ai-summary', sourceFields: ['note'], computeOn: 'create' },
      ],
    },
  ],
  pages: [
    {
      id: 'articles',
      name: 'articles',
      path: '/articles',
      meta: { lang: 'en-US', title: 'Articles', description: 'Article summaries' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'articles' },
          columns: [
            { field: 'name', label: 'Name' },
            { field: 'summary', label: 'Summary' },
          ],
        },
      ],
    },
    {
      id: 'plain',
      name: 'plain',
      path: '/plain',
      meta: { lang: 'en-US', title: 'Plain', description: 'A table with no AI fields' },
      components: [
        {
          type: 'table',
          dataSource: { table: 'plain' },
          columns: [{ field: 'title', label: 'Title' }],
        },
      ],
    },
  ],
} as const

/**
 * Four articles whose `summary` is byte-identical. The rows are seeded directly
 * rather than created through the API so the stored value is fixed by the
 * fixture and no baseline computation can vary it between runs.
 */
const ARTICLE_ROWS = [
  `INSERT INTO articles (id, name, body, summary) VALUES
     (1, 'REFINED-ROW', 'A long article about coastal ecosystems.', '${SHARED_SUMMARY}'),
     (2, 'FAILED-ROW',  'A long article about coastal ecosystems.', '${SHARED_SUMMARY}'),
     (3, 'PENDING-ROW', 'A long article about coastal ecosystems.', '${SHARED_SUMMARY}'),
     (4, 'SKIPPED-ROW', 'A long article about coastal ecosystems.', '${SHARED_SUMMARY}')`,
  `INSERT INTO plain (id, title) VALUES (1, 'No AI here')`,
]

/**
 * One status row per article, keyed `(app_id, table_name, record_id,
 * field_name)`. Seeded directly so all four lifecycle states are present
 * deterministically in one render: nothing races these rows or
 * overwrites them mid-assertion. The cases that read no `pending` status boot
 * with no provider (`useAi: false`); the ones that do boot with a provider,
 * past the start-up resume (`bootWithProviderPastResume`).
 */
const STATUS_ROWS = [
  `INSERT INTO system.ai_compute_status
     (app_id, table_name, record_id, field_name, status, attempt, error) VALUES
     ('${APP_NAME}', 'articles', '1', 'summary', 'refined', 1, NULL),
     ('${APP_NAME}', 'articles', '2', 'summary', 'failed',  1, '${RECORDED_ERROR}'),
     ('${APP_NAME}', 'articles', '3', 'summary', 'pending', 1, NULL),
     ('${APP_NAME}', 'articles', '4', 'summary', 'skipped', 1, NULL)`,
]

/** The line the start-up resume logs once every owed refinement it found has run. */
const RESUME_COMPLETED = /\[ai-compute\] resumed [1-9]\d* pending refinement\(s\) at start-up/

/**
 * Boot with an AI provider configured, for the cases that read a `pending`
 * status: with no provider, every read reports an AI field `failed`, naming
 * the missing provider, never `pending`. A configured server resumes, once at
 * start and in the background, every refinement still marked `pending`; a
 * resume that read the status table after the test seeds it would refine the
 * pending row. So the server boots twice: the first boot creates the tables,
 * a probe row is left owed, and the second boot's resume refines it. The
 * barrier is the resume's own completion line, read from the server's output,
 * which it logs once it has listed and refined every owed mark, however many
 * pages of them there are; the second boot is spawned for that reason, since
 * an in-process server has no output to read. The probe guarantees the line is
 * logged (the resume logs it at info level only when it refined something) and
 * is the control that the resume ran. After the line nothing else runs a
 * refinement (the seeded rows carry their value, so a write fires none).
 */
async function bootWithProviderPastResume(
  startServerWithSchema: (
    app: typeof aiStatusApp,
    options?: { readonly freshDatabase?: boolean; readonly mode?: 'spawn' | 'inprocess' }
  ) => Promise<unknown>,
  executeQuery: ExecuteQueryFn,
  ai: AiTestHelper,
  serverOutput: () => string
): Promise<void> {
  await ai.seedResponse('Resume probe', 'Resume probe, refined.')
  await startServerWithSchema(aiStatusApp, { freshDatabase: true })
  await executeQuery(
    "INSERT INTO resume_probe (id, note, digest) VALUES (1, 'Resume probe note.', 'Resume probe note.')"
  )
  await executeQuery(`INSERT INTO system.ai_compute_status
     (app_id, table_name, record_id, field_name, status, attempt) VALUES
     ('${APP_NAME}', 'resume_probe', '1', 'digest', 'pending', 0)`)
  await startServerWithSchema(aiStatusApp, { mode: 'spawn' })
  await expect
    .poll(() => RESUME_COMPLETED.test(serverOutput()), {
      message: 'the start-up resume logged its completion',
      timeout: 15_000,
    })
    .toBe(true)
  await expect
    .poll(
      async () =>
        (
          await executeQuery(
            "SELECT status FROM system.ai_compute_status WHERE table_name = 'resume_probe'"
          )
        ).rows[0]?.status,
      { timeout: 15_000 }
    )
    .toBe('refined')
}

const gridReady = async (page: Page, path: string, lastRow: string): Promise<void> => {
  await page.goto(path)
  await expect(page.getByRole('table')).toBeVisible()
  // Cells are painted by a hydrated island; wait for the last row so the client
  // renderer has definitely replaced the SSR skeleton before anything is read.
  await expect(page.getByRole('row').filter({ hasText: lastRow })).toBeVisible()
}

/** The row for one article, by its name cell. */
const rowFor = (page: Page, name: string): Locator =>
  page.getByRole('row').filter({ hasText: name })

/** The summary cell within a row. */
const summaryCell = (page: Page, name: string): Locator =>
  rowFor(page, name).locator('[data-field="summary"]')

/**
 * Every refinement-status affordance inside a cell, whatever shape it takes. Selected by ACCESSIBLE
 * ROLE rather than by a class or a data attribute: a marker a screen-reader user cannot perceive
 * tells them nothing, and an attribute-based count would pass against markup that paints nothing.
 */
const statusMarkers = (cell: Locator): Locator => cell.getByRole('img')

/**
 * The accessible names the two marked states may answer to. Named once rather than inlined per
 * assertion so a marker locator and an explanation assertion can never accidentally be written to
 * match the same words.
 */
const FAILED_MARKER = /not refined|refinement failed|unrefined/i
const PENDING_MARKER = /refining|in progress/i

/**
 * The explanation a control exposes through `aria-describedby`, read as ONE
 * string.
 *
 * Concatenating rather than locating is the point. An explanation may be one
 * element or five — a heading plus a sentence plus the provider's reason — and
 * how it is split is a presentation choice no spec should pin. Reading the text
 * once and asserting facts against that string states the requirement (a reader
 * can see why the value is unrefined) without constraining the markup that
 * carries it, and it cannot trip Playwright's strict mode.
 *
 * Going through `aria-describedby` also does something a page-wide text search
 * cannot: it proves the explanation is CONNECTED to the marker. An unscoped
 * `getByText` would be satisfied by the same words appearing anywhere on the
 * page, including in an unrelated toast — and would leave a screen-reader user
 * with a marker whose meaning is nowhere announced.
 */
const describedText = async (control: Locator): Promise<string> => {
  const ids = (await control.getAttribute('aria-describedby'))?.trim()
  if (!ids) {
    throw new Error(
      'The marker exposes no aria-describedby, so its explanation is connected to it for no reader.'
    )
  }
  const parts = await Promise.all(
    ids.split(/\s+/).map(async (id) => {
      const target = control.page().locator(`[id="${id}"]`)
      await expect(target).toBeVisible()
      return (await target.innerText()).trim()
    })
  )
  return parts.join(' ')
}

test.describe('US-PAGES-DATA-COMPONENTS-DATA-TABLE-AI-STATUS: AI refinement status', () => {
  test(
    'APP-PAGES-DATATABLE-AISTATUS-001: an unrefined value that failed refinement is distinguishable from a refined one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two rows whose stored summary is byte-identical — one refined,
      // one where the provider failed and the baseline survived as the value.
      await startServerWithSchema(aiStatusApp, { useAi: false })
      await executeQuery(ARTICLE_ROWS)
      await executeQuery(STATUS_ROWS)

      // WHEN: the grid renders both rows together
      await gridReady(page, '/articles', 'SKIPPED-ROW')

      const refined = summaryCell(page, 'REFINED-ROW')
      const failed = summaryCell(page, 'FAILED-ROW')

      // THEN: the stored VALUE cannot be the discriminator — both cells contain the same plausible
      // prose. This is why the affordance has to carry the distinction.
      await expect(refined).toContainText(SHARED_SUMMARY)
      await expect(failed).toContainText(SHARED_SUMMARY)

      // AND: a reader perceives the two cells differently anyway. With the text held identical,
      // this can only pass if something else marks the failure.
      const refinedText = (await refined.innerText()).trim()
      const failedText = (await failed.innerText()).trim()
      expect(failedText).not.toBe(refinedText)

      // AND: the failure is named, not merely hinted — the marker says the value
      // was not refined rather than leaving the reader to infer it.
      await expect(failed.getByRole('img', { name: FAILED_MARKER })).toBeVisible()

      // AND: the refined cell carries NO marker at all. Asserted as zero rather
      // than assumed: this is the control that stops the fix from decorating
      // every healthy value to make the failed one stand out.
      await expect(statusMarkers(refined)).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DATATABLE-AISTATUS-002: a value still being refined is distinguishable from both refined and failed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, ai, serverOutput }) => {
      // GIVEN: a third row holding the same stored value, still `pending`
      await bootWithProviderPastResume(startServerWithSchema, executeQuery, ai, serverOutput)
      await executeQuery(ARTICLE_ROWS)
      await executeQuery(STATUS_ROWS)

      // WHEN: the grid renders
      await gridReady(page, '/articles', 'SKIPPED-ROW')

      const refined = summaryCell(page, 'REFINED-ROW')
      const failed = summaryCell(page, 'FAILED-ROW')
      const pending = summaryCell(page, 'PENDING-ROW')

      // THEN: the in-flight state is named for what it is — work still running,
      // not a failure and not a finished value.
      await expect(pending.getByRole('img', { name: PENDING_MARKER })).toBeVisible()

      // AND: all three states read differently from one another. The stored text
      // is identical in all three, so a three-way distinction can only come from
      // the affordance — a single generic badge on every non-refined cell would
      // fail the pending-vs-failed comparison.
      const refinedText = (await refined.innerText()).trim()
      const failedText = (await failed.innerText()).trim()
      const pendingText = (await pending.innerText()).trim()
      expect(new Set([refinedText, failedText, pendingText]).size).toBe(3)
    }
  )

  test(
    'APP-PAGES-DATATABLE-AISTATUS-003: a successfully refined value carries no persistent chrome',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: all four lifecycle states present in one grid
      await startServerWithSchema(aiStatusApp, { useAi: false })
      await executeQuery(ARTICLE_ROWS)
      await executeQuery(STATUS_ROWS)

      // WHEN: the grid renders
      await gridReady(page, '/articles', 'SKIPPED-ROW')

      // THEN: the refined value stands alone — a healthy value is not decorated.
      await expect(statusMarkers(summaryCell(page, 'REFINED-ROW'))).toHaveCount(0)

      // AND: so does a user-overridden value. `skipped` means the worker found a
      // user edit and declined to clobber it, so the value is the reader's own
      // and is trustworthy — marking it would be noise, and would also teach
      // readers to ignore the marker that matters.
      await expect(statusMarkers(summaryCell(page, 'SKIPPED-ROW'))).toHaveCount(0)

      // AND: across the whole grid exactly two cells are marked — the failed one
      // and the pending one. This is the no-op control stated globally: it fails
      // both if nothing is marked and if everything is.
      await expect(page.locator('[data-field="summary"]').getByRole('img')).toHaveCount(2)
    }
  )

  test(
    'APP-PAGES-DATATABLE-AISTATUS-004: the failed state says what happened, what is shown, and what to do next',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a row whose refinement failed with a recorded provider reason
      await startServerWithSchema(aiStatusApp, { useAi: false })
      await executeQuery(ARTICLE_ROWS)
      await executeQuery(STATUS_ROWS)

      // WHEN: the reader opens the marker on the failed cell
      await gridReady(page, '/articles', 'SKIPPED-ROW')
      const failed = summaryCell(page, 'FAILED-ROW')
      const marker = failed.getByRole('img', { name: FAILED_MARKER })
      await marker.hover()

      // THEN: the marker leads somewhere. Read once, as one string, from whatever
      // the marker declares it is described by — so the three facts below are
      // asserted about the EXPLANATION rather than about the page, and however
      // the implementation splits that prose across elements is its own business.
      const explanation = await describedText(marker)

      // AND: it explains that the displayed value is the computed fallback —
      // ADR-024 D4: an empty or failed state keeps the sentence that tells
      // someone what is going on, rather than merely marking itself. "Not
      // refined" deliberately does NOT satisfy this: that is the marker's own
      // name, and a reader who knows only that has not been told what they are
      // looking at.
      expect(explanation).toMatch(/fallback|computed locally|computed without the provider/i)

      // AND: the recorded provider reason reaches the reader. It is carried on
      // the wire as `_aiCompute.summary.error` and is the input a reader needs
      // to decide whether to wait or to act. Asserted verbatim — this string
      // exists nowhere in the app unless it was carried through and rendered.
      expect(explanation).toContain(RECORDED_ERROR)

      // AND: a next step is offered that uses capability which already ships —
      // the field is editable, and a user edit marks the row `skipped`. No retry
      // endpoint is implied by this criterion. `\bedit\b` rather than `edit`, so
      // "credit" and friends cannot answer for it.
      expect(explanation).toMatch(/\bedit\b|set (a |the )?value/i)
    }
  )

  test(
    'APP-PAGES-DATATABLE-AISTATUS-005: the status marker is chrome — monochrome, with error the one exception',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, ai, serverOutput }) => {
      // GIVEN: the pending and failed rows rendered together
      await bootWithProviderPastResume(startServerWithSchema, executeQuery, ai, serverOutput)
      await executeQuery(ARTICLE_ROWS)
      await executeQuery(STATUS_ROWS)

      // WHEN: the grid renders
      await gridReady(page, '/articles', 'SKIPPED-ROW')

      // THEN: the pending marker is quiet chrome: it binds the muted foreground
      // role, as shadcn's default draws secondary text. Sovrium chose this
      // vocabulary, not the app author, so no hue of the platform's choosing is
      // spent on it. Asserted as the role it binds, so it holds whatever colour
      // syntax the implementation emits.
      //
      // Both markers are selected BY NAME and their singularity is asserted
      // before anything is measured. The token read evaluates against one
      // element, so a cell holding a second `role="img"` for any reason would
      // otherwise fail with a strict-mode violation that names neither the colour
      // nor the marker — a diagnosis pointing at the wrong thing entirely.
      const pendingMarker = summaryCell(page, 'PENDING-ROW').getByRole('img', {
        name: PENDING_MARKER,
      })
      await expect(pendingMarker).toHaveCount(1)
      await expectTokenBound(pendingMarker, 'color', MUTED_INK)

      // AND: the failed marker carries the error role, the one colour quiet
      // chrome may use (shadcn's `destructive`), and not the muted one: a
      // refinement that did not happen is exactly the consequence it exists for.
      const failedMarker = summaryCell(page, 'FAILED-ROW').getByRole('img', { name: FAILED_MARKER })
      await expect(failedMarker).toHaveCount(1)
      await expectTokenNotBound(failedMarker, 'color', MUTED_INK)
      await expect.poll(async () => paintsErrorInk(failedMarker)).toBe(true)
    }
  )

  test(
    'APP-PAGES-DATATABLE-AISTATUS-006: a table with no AI-compute fields pays nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a sibling table declaring no ai-* field at all
      await startServerWithSchema(aiStatusApp, { useAi: false })
      await executeQuery(ARTICLE_ROWS)
      await executeQuery(STATUS_ROWS)

      // WHEN: its grid renders
      await gridReady(page, '/plain', 'No AI here')

      // THEN: no refinement affordance appears anywhere on the page. The gate is
      // `tableHasAiComputeFields` (status-projection.ts) — a non-AI table never
      // reads the status table, so it can never acquire a marker.
      await expect(page.getByRole('table').getByRole('img')).toHaveCount(0)

      // AND: the record response omits the block entirely rather than sending an
      // empty one. Pinned here because it is the contract the gate promises and
      // the reason a non-AI table costs nothing to render.
      const plainGet = await request.get('/api/tables/plain/records/1')
      expect(plainGet.status()).toBe(200)
      expect(await plainGet.json()).not.toHaveProperty('_aiCompute')

      // AND: the AI table's own grid data carries the status, so the marker has a source: the LIST
      // endpoint the grid reads serves `_aiCompute`.
      const listResp = await request.get('/api/tables/articles/records?page=1&limit=10')
      expect(listResp.status()).toBe(200)
      const list = (await listResp.json()) as {
        records?: { id: string | number; _aiCompute?: Record<string, { status: string }> }[]
      }
      // Matched through `String(r.id)`, as every spec on this endpoint does: the LIST path
      // serialises `id` as a STRING while the single-record GET returns it as a number, so a strict
      // `=== 2` here would fail on the id type and report it as a missing status block.
      const failedRecord = list.records?.find((r) => String(r.id) === FAILED_ROW_ID)
      expect(failedRecord?._aiCompute?.summary?.status).toBe('failed')
    }
  )

  // ── @regression — consolidated workflow ────────────────────────────────────

  test(
    'APP-PAGES-DATATABLE-AISTATUS-REGRESSION: a reader can tell refined, unrefined and in-flight values apart',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery, ai, serverOutput }) => {
      await bootWithProviderPastResume(startServerWithSchema, executeQuery, ai, serverOutput)
      await executeQuery(ARTICLE_ROWS)
      await executeQuery(STATUS_ROWS)
      await gridReady(page, '/articles', 'SKIPPED-ROW')

      const refined = summaryCell(page, 'REFINED-ROW')
      const failed = summaryCell(page, 'FAILED-ROW')
      const pending = summaryCell(page, 'PENDING-ROW')

      await test.step('APP-PAGES-DATATABLE-AISTATUS-001: a failed value is distinguishable from a refined one', async () => {
        await expect(refined).toContainText(SHARED_SUMMARY)
        await expect(failed).toContainText(SHARED_SUMMARY)
        expect((await failed.innerText()).trim()).not.toBe((await refined.innerText()).trim())
        await expect(failed.getByRole('img', { name: FAILED_MARKER })).toBeVisible()
        await expect(statusMarkers(refined)).toHaveCount(0)
      })

      await test.step('APP-PAGES-DATATABLE-AISTATUS-002: a pending value is distinguishable from both', async () => {
        await expect(pending.getByRole('img', { name: PENDING_MARKER })).toBeVisible()
        const texts = [
          (await refined.innerText()).trim(),
          (await failed.innerText()).trim(),
          (await pending.innerText()).trim(),
        ]
        expect(new Set(texts).size).toBe(3)
      })

      await test.step('APP-PAGES-DATATABLE-AISTATUS-003: refined and user-overridden values carry no chrome', async () => {
        await expect(statusMarkers(refined)).toHaveCount(0)
        await expect(statusMarkers(summaryCell(page, 'SKIPPED-ROW'))).toHaveCount(0)
        await expect(page.locator('[data-field="summary"]').getByRole('img')).toHaveCount(2)
      })

      await test.step('APP-PAGES-DATATABLE-AISTATUS-004: the failed state explains itself', async () => {
        const marker = failed.getByRole('img', { name: FAILED_MARKER })
        await marker.hover()
        const explanation = await describedText(marker)
        expect(explanation).toMatch(/fallback|computed locally|computed without the provider/i)
        expect(explanation).toContain(RECORDED_ERROR)
        expect(explanation).toMatch(/\bedit\b|set (a |the )?value/i)
      })

      await test.step('APP-PAGES-DATATABLE-AISTATUS-005: markers are monochrome except error', async () => {
        const pendingMarker = pending.getByRole('img', { name: PENDING_MARKER })
        const failedMarker = failed.getByRole('img', { name: FAILED_MARKER })
        await expect(pendingMarker).toHaveCount(1)
        await expect(failedMarker).toHaveCount(1)
        await expectTokenBound(pendingMarker, 'color', MUTED_INK)
        await expectTokenNotBound(failedMarker, 'color', MUTED_INK)
        await expect.poll(async () => paintsErrorInk(failedMarker)).toBe(true)
      })

      await test.step('APP-PAGES-DATATABLE-AISTATUS-006: a non-AI table pays nothing', async () => {
        const plainGet = await request.get('/api/tables/plain/records/1')
        expect(await plainGet.json()).not.toHaveProperty('_aiCompute')
        await gridReady(page, '/plain', 'No AI here')
        await expect(page.getByRole('table').getByRole('img')).toHaveCount(0)
      })
    }
  )
})
