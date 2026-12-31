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
 * E2E specs for rendering the AI-compute refinement status in the record drawer.
 *
 * Source story: docs/user-stories/as-developer/pages/overlays.md
 *   → US-PAGES-OVERLAYS-010
 *
 * ## What the reader must be told
 *
 * **A deterministic baseline is told apart from an AI-refined value by its refinement status, drawn
 * beside it.**
 *
 * AI-compute fields resolve in two tiers (DEC-030): a deterministic
 * baseline is written synchronously, then a worker refines it with the real
 * provider. `refine-field.ts` step 5 is explicit — *"Provider failure →
 * baseline stays, UPSERT `failed` + error."* The baseline SURVIVES a failed
 * refinement, and it is honest, plausible-looking content. Without the status, a reader has no way
 * to know it was never refined.
 *
 * ## Where the drawer reads it
 *
 * The status is in the response the drawer reads:
 *
 * - the drawer fetches `GET /api/tables/:t/records/:id` — **the one endpoint that carries the
 *   `_aiCompute` block**.
 * - So the status is in the browser's hands, in the very response the drawer parses, on every open.
 * - And the drawer draws it beside the field it speaks of.
 *
 * Nothing more is fetched, computed or configured for it.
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
 * ADR-024 **A7 ruling 1** decides this. Its operational test is *who chose the
 * vocabulary*: colour is admitted where it renders **data** the app author
 * declared, refused where it renders **the platform**. `pending` / `refined` /
 * `failed` / `skipped` is a vocabulary **Sovrium invented**, so the indicator is
 * chrome and stays monochrome — A7 names this exact trap, holding that the Admin
 * Space's own status pills are chrome *because they look like status chips*.
 * **`error` keeps its privilege** (ruling 2) as the one colour chrome may use,
 * so a genuine failure may carry it.
 *
 * | status    | affordance                                                    |
 * | --------- | ------------------------------------------------------------- |
 * | `refined` | **none** — the value stands alone                             |
 * | `skipped` | **none** — the value is the user's own, and is trustworthy    |
 * | `pending` | monochrome marker, named "refining"                           |
 * | `failed`  | `error`-toned marker naming the failure, fallback and reason  |
 *
 * Per ADR-024 D4 the failed state **says what happened and what to do next**
 * rather than merely marking itself. In a drawer there is room to say it in
 * full, and the next step it names uses capability that already ships — the
 * field is editable here, and a user edit marks the row `skipped`.
 *
 * ## How these assertions avoid being vacuous
 *
 * **Every record carries a BYTE-IDENTICAL stored summary.** That is the whole
 * design of the fixture: no assertion can pass on the value, so any difference a
 * reader perceives must come from the affordance. The drawer shows one record at
 * a time, so the comparison is made across two opens of the same drawer — and
 * `expect(failedView).not.toBe(refinedView)` holds only if the affordance is drawn.
 *
 * The field value itself sits in an editable input (the drawer's default is
 * `canEdit: dataSource?.system === undefined && comp['canEdit'] !== false`), so
 * it is read with `.inputValue()` and is deliberately excluded from the
 * perceptible-text comparison — which is what makes that comparison honest.
 *
 * Assertions read RENDERED TEXT, ACCESSIBLE NAMES and COMPUTED STYLES — never a
 * class name and never a bare attribute. An attribute assertion would pass
 * against an implementation that threads a prop and paints nothing.
 *
 * **The explanation is read as one string, not located as one element.** The drawer states its
 * explanation inline, so -004 reads the drawer's text once and asserts each fact against that one
 * string: granularity-independent, and unable to be answered by the marker. `not refined` is not in
 * the fallback regex, because it is the marker's own name — "this value was not refined" and "what
 * you are looking at is the locally computed fallback" are different facts, and D4 asks for the
 * second.
 *
 * Single-dialect (postgres default): what the drawer renders is a client-side
 * concern, and the status table is plain portable columns either way.
 *
 */

// ---------------------------------------------------------------------------
// Colour roles — `--color-*` theme variable first, the shadcn variable as fallback
// (`specs/fixtures/token-contract.ts`).
// ---------------------------------------------------------------------------

/** The muted ink quiet chrome uses, as shadcn's default draws it. */
const MUTED_INK = ['--color-muted-foreground', '--muted-foreground'] as const

/**
 * Whether a marker's ink is an error role: shadcn's `destructive`, or the error foreground.
 */
const paintsErrorInk = async (marker: Locator): Promise<boolean> =>
  (await isTokenBound(marker, 'color', ['--color-destructive'])) ||
  isTokenBound(marker, 'color', ['--color-error-fg', '--sv-error-fg'])

// ---------------------------------------------------------------------------
// Fixture — four records, ONE stored value, four provenances.
// ---------------------------------------------------------------------------

const APP_NAME = 'record-drawer-ai-status-app'

/**
 * The single summary string every record stores. Identical everywhere ON
 * PURPOSE: it is what forces every comparison in this file to be answered by
 * the affordance rather than by the text. It is plausible prose that reads as refined whether or
 * not it ever was.
 */
const SHARED_SUMMARY = 'Coastal ecosystems face accelerating change.'

/** The provider failure recorded on the `failed` record, surfaced to the reader. */
const RECORDED_ERROR = 'provider unavailable'

/** Record ids, one per lifecycle state — fixed by the fixture, not generated. */
const REFINED_ID = 1
const FAILED_ID = 2
const PENDING_ID = 3
const SKIPPED_ID = 4

const drawerAiStatusApp = {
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
      id: 'board',
      name: 'board',
      path: '/board',
      meta: { lang: 'en-US', title: 'Articles', description: 'Article summaries' },
      components: [
        {
          type: 'sheet',
          id: 'article-detail',
          dataSource: { table: 'articles' },
          recordFields: [
            { name: 'name', type: 'single-line-text' },
            { name: 'summary', type: 'ai-summary' },
          ],
        },
      ],
    },
    {
      id: 'plain-board',
      name: 'plain-board',
      path: '/plain-board',
      meta: { lang: 'en-US', title: 'Plain', description: 'A table with no AI fields' },
      components: [
        {
          type: 'sheet',
          id: 'plain-detail',
          dataSource: { table: 'plain' },
          recordFields: [{ name: 'title', type: 'single-line-text' }],
        },
      ],
    },
  ],
} as const

/**
 * Four articles whose `summary` is byte-identical. Seeded directly rather than
 * created through the API so the stored value is fixed by the fixture and no
 * baseline computation can vary it between runs.
 */
const ARTICLE_ROWS = [
  `INSERT INTO articles (id, name, body, summary) VALUES
     (${REFINED_ID}, 'REFINED-ROW', 'A long article about coastal ecosystems.', '${SHARED_SUMMARY}'),
     (${FAILED_ID},  'FAILED-ROW',  'A long article about coastal ecosystems.', '${SHARED_SUMMARY}'),
     (${PENDING_ID}, 'PENDING-ROW', 'A long article about coastal ecosystems.', '${SHARED_SUMMARY}'),
     (${SKIPPED_ID}, 'SKIPPED-ROW', 'A long article about coastal ecosystems.', '${SHARED_SUMMARY}')`,
  `INSERT INTO plain (id, title) VALUES (1, 'No AI here')`,
]

/**
 * One status row per article, keyed `(app_id, table_name, record_id,
 * field_name)`. Seeded directly so all four lifecycle states are available
 * deterministically: nothing races these rows or
 * overwrites them mid-assertion. The cases that read no `pending` status boot
 * with no provider (`useAi: false`); the ones that do boot with a provider,
 * past the start-up resume (`bootWithProviderPastResume`).
 */
const STATUS_ROWS = [
  `INSERT INTO system.ai_compute_status
     (app_id, table_name, record_id, field_name, status, attempt, error) VALUES
     ('${APP_NAME}', 'articles', '${REFINED_ID}', 'summary', 'refined', 1, NULL),
     ('${APP_NAME}', 'articles', '${FAILED_ID}',  'summary', 'failed',  1, '${RECORDED_ERROR}'),
     ('${APP_NAME}', 'articles', '${PENDING_ID}', 'summary', 'pending', 1, NULL),
     ('${APP_NAME}', 'articles', '${SKIPPED_ID}', 'summary', 'skipped', 1, NULL)`,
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
    app: typeof drawerAiStatusApp,
    options?: { readonly freshDatabase?: boolean; readonly mode?: 'spawn' | 'inprocess' }
  ) => Promise<unknown>,
  executeQuery: ExecuteQueryFn,
  ai: AiTestHelper,
  serverOutput: () => string
): Promise<void> {
  await ai.seedResponse('Resume probe', 'Resume probe, refined.')
  await startServerWithSchema(drawerAiStatusApp, { freshDatabase: true })
  await executeQuery(
    "INSERT INTO resume_probe (id, note, digest) VALUES (1, 'Resume probe note.', 'Resume probe note.')"
  )
  await executeQuery(`INSERT INTO system.ai_compute_status
     (app_id, table_name, record_id, field_name, status, attempt) VALUES
     ('${APP_NAME}', 'resume_probe', '1', 'digest', 'pending', 0)`)
  await startServerWithSchema(drawerAiStatusApp, { mode: 'spawn' })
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

/** Open the drawer for one record via the `?record=` deep-link self-open. */
const openDrawer = async (page: Page, path: string, recordId: number): Promise<Locator> => {
  await page.goto(`${path}?record=${recordId}`)
  const drawer = page.getByRole('dialog')
  await expect(drawer).toBeVisible()
  // The drawer fetches the record after mount; wait for the value to land so the
  // status is read after the response it rides on has been parsed.
  await expect(drawer.locator('[name="summary"]')).toHaveValue(SHARED_SUMMARY)
  return drawer
}

/**
 * Every refinement-status affordance inside the drawer, whatever shape it takes.
 * Selected by ACCESSIBLE ROLE rather than a class or data attribute: a marker a screen-reader user
 * cannot perceive tells them nothing, and an attribute-based count would pass against markup that
 * paints nothing.
 */
const statusMarkers = (drawer: Locator): Locator => drawer.getByRole('img')

const FAILED_MARKER = /not refined|refinement failed|unrefined/i

/**
 * The in-flight marker's accessible name.
 *
 * Named, and always used, because a bare `drawer.getByRole('img')` spans the WHOLE dialog — every
 * icon in the drawer's chrome included. Any second `role="img"` (a close glyph, an avatar) would
 * turn a colour assertion into a strict-mode violation naming neither the colour nor the marker.
 */
const PENDING_MARKER = /refining|in progress/i

test.describe('US-PAGES-OVERLAYS-010: record-drawer AI refinement status', () => {
  test(
    'APP-PAGES-RECORD-DRAWER-AISTATUS-001: a value whose refinement failed is distinguishable from a refined one',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: two records whose stored summary is byte-identical — one refined,
      // one where the provider failed and the baseline survived as the value
      await startServerWithSchema(drawerAiStatusApp, { useAi: false })
      await executeQuery(ARTICLE_ROWS)
      await executeQuery(STATUS_ROWS)

      // WHEN: the reader opens the record whose refinement failed
      const failedDrawer = await openDrawer(page, '/board', FAILED_ID)

      // THEN: the drawer says the value was not refined. The status rode in on
      // the same response the drawer already parsed to fill this field.
      await expect(failedDrawer.getByRole('img', { name: FAILED_MARKER })).toBeVisible()
      const failedView = (await failedDrawer.innerText()).trim()

      // WHEN: the reader opens the refined record instead
      const refinedDrawer = await openDrawer(page, '/board', REFINED_ID)

      // THEN: the refined value stands alone — no marker at all. Asserted as
      // zero rather than assumed: this is the control that no healthy value is decorated to make
      // the failed one stand out.
      await expect(statusMarkers(refinedDrawer)).toHaveCount(0)

      // AND: the two opens read differently to a reader. Both records store the
      // same summary — and the value itself lives in an input, excluded from
      // this text — so this can only pass if the affordance carries the
      // distinction.
      const refinedView = (await refinedDrawer.innerText()).trim()
      expect(failedView).not.toBe(refinedView)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-AISTATUS-002: a value still being refined is distinguishable from both refined and failed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, ai, serverOutput }) => {
      // GIVEN: a third record holding the same stored value, still `pending`
      await bootWithProviderPastResume(startServerWithSchema, executeQuery, ai, serverOutput)
      await executeQuery(ARTICLE_ROWS)
      await executeQuery(STATUS_ROWS)

      // WHEN: the reader opens each of the three states in turn
      const pendingDrawer = await openDrawer(page, '/board', PENDING_ID)

      // THEN: the in-flight state is named for what it is — work still running,
      // neither a failure nor a finished value.
      await expect(pendingDrawer.getByRole('img', { name: PENDING_MARKER })).toBeVisible()
      const pendingView = (await pendingDrawer.innerText()).trim()

      const failedView = (await (await openDrawer(page, '/board', FAILED_ID)).innerText()).trim()
      const refinedView = (await (await openDrawer(page, '/board', REFINED_ID)).innerText()).trim()

      // AND: all three read differently from one another. The stored text is
      // identical in all three, so a three-way distinction can only come from
      // the affordance — one generic "not refined" badge on every non-refined
      // record would satisfy the failed case and fail this one.
      expect(new Set([refinedView, failedView, pendingView]).size).toBe(3)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-AISTATUS-003: a refined or user-overridden value carries no persistent chrome',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: all four lifecycle states seeded against identical stored values
      await startServerWithSchema(drawerAiStatusApp, { useAi: false })
      await executeQuery(ARTICLE_ROWS)
      await executeQuery(STATUS_ROWS)

      // WHEN/THEN: the refined value stands alone — a healthy value is not
      // decorated, so the marker keeps its meaning where it does appear.
      await expect(statusMarkers(await openDrawer(page, '/board', REFINED_ID))).toHaveCount(0)

      // AND: so does a user-overridden value. `skipped` means the worker found a
      // user edit and declined to clobber it, so the value is the reader's own
      // and is trustworthy — marking it would be noise, and would teach readers
      // to ignore the marker that matters.
      await expect(statusMarkers(await openDrawer(page, '/board', SKIPPED_ID))).toHaveCount(0)

      // AND: the value really is present in both cases, so the zero-marker
      // assertions above are about restraint and not about an empty drawer.
      const skipped = page.getByRole('dialog').locator('[name="summary"]')
      await expect(skipped).toHaveValue(SHARED_SUMMARY)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-AISTATUS-004: the failed state says what happened, what is shown, and what to do next',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a record whose refinement failed with a recorded provider reason
      await startServerWithSchema(drawerAiStatusApp, { useAi: false })
      await executeQuery(ARTICLE_ROWS)
      await executeQuery(STATUS_ROWS)

      // WHEN: the reader opens it
      const drawer = await openDrawer(page, '/board', FAILED_ID)

      // THEN: the drawer is marked at all — the anchor the three facts below
      // belong to. Without it they could be satisfied by prose sitting anywhere
      // in the dialog for any other reason.
      await expect(drawer.getByRole('img', { name: FAILED_MARKER })).toBeVisible()

      // AND: read the drawer's prose ONCE. The explanation may be a heading plus
      // a sentence plus the provider's reason, or one paragraph; how it is split
      // is a presentation choice no spec should pin, and `innerText` concatenates
      // it either way. The field's own value lives in an input, so it is not in
      // this string and cannot accidentally answer for anything.
      const explanation = (await drawer.innerText()).trim()

      // AND: it explains that the displayed value is the computed fallback —
      // ADR-024 D4: a failed state keeps the sentence that tells someone what is
      // going on rather than merely marking itself. The drawer has room to say
      // it in full, so it is stated inline and not hidden behind a hover. "Not
      // refined" deliberately does NOT satisfy this: that is the marker's own
      // name, and a reader who knows only that has not been told what they are
      // looking at.
      expect(explanation).toMatch(/fallback|computed locally|computed without the provider/i)

      // AND: the recorded provider reason reaches the reader. It is carried on
      // the wire as `_aiCompute.summary.error` and is the input a reader needs
      // to decide whether to wait or to act. Asserted verbatim — this string
      // exists nowhere in the app unless it was carried through and rendered.
      expect(explanation).toContain(RECORDED_ERROR)

      // AND: a next step is named that uses capability which already ships — the
      // field is editable in this very drawer, and a user edit marks the record
      // `skipped`. No retry endpoint is implied by this criterion. `\bedit\b`
      // rather than `edit`, so "credit" and friends cannot answer for it.
      expect(explanation).toMatch(/\bedit\b|set (a |the )?value/i)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-AISTATUS-005: the status marker is chrome — monochrome, with error the one exception',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, ai, serverOutput }) => {
      // GIVEN: the pending and failed records
      await bootWithProviderPastResume(startServerWithSchema, executeQuery, ai, serverOutput)
      await executeQuery(ARTICLE_ROWS)
      await executeQuery(STATUS_ROWS)

      // WHEN/THEN: the pending marker is quiet chrome: it binds the muted
      // foreground role, as shadcn's default draws secondary text. Sovrium chose
      // this vocabulary, not the app author, so no hue of the platform's
      // choosing is spent on it. Asserted as the role it binds, so it holds
      // whatever colour syntax the implementation emits.
      //
      // Both markers are selected BY NAME and their singularity is asserted
      // before anything is measured. The token read evaluates against one
      // element, and a drawer legitimately holds other icons in its chrome — so a
      // bare `getByRole('img')` over the whole dialog would fail with a
      // strict-mode violation that diagnoses neither the colour nor the marker.
      const pendingDrawer = await openDrawer(page, '/board', PENDING_ID)
      const pendingMarker = pendingDrawer.getByRole('img', { name: PENDING_MARKER })
      await expect(pendingMarker).toHaveCount(1)
      await expectTokenBound(pendingMarker, 'color', MUTED_INK)

      // AND: the failed marker carries the error role, the one colour quiet
      // chrome may use (shadcn's `destructive`), and not the muted one: a
      // refinement that did not happen is exactly the consequence it exists for.
      const failedDrawer = await openDrawer(page, '/board', FAILED_ID)
      const failedMarker = failedDrawer.getByRole('img', { name: FAILED_MARKER })
      await expect(failedMarker).toHaveCount(1)
      await expectTokenNotBound(failedMarker, 'color', MUTED_INK)
      await expect.poll(async () => paintsErrorInk(failedMarker)).toBe(true)
    }
  )

  test(
    'APP-PAGES-RECORD-DRAWER-AISTATUS-006: a table with no AI-compute fields pays nothing',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      // GIVEN: a sibling table declaring no ai-* field at all
      await startServerWithSchema(drawerAiStatusApp, { useAi: false })
      await executeQuery(ARTICLE_ROWS)
      await executeQuery(STATUS_ROWS)

      // WHEN: the reader opens one of its records
      await page.goto('/plain-board?record=1')
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()
      await expect(drawer.locator('[name="title"]')).toHaveValue('No AI here')

      // THEN: no refinement affordance appears. The gate is
      // `tableHasAiComputeFields` (status-projection.ts) — a non-AI table never
      // reads the status table, so it can never acquire a marker.
      await expect(statusMarkers(drawer)).toHaveCount(0)

      // AND: the response the drawer parsed omits the block entirely rather than
      // carrying an empty one. Pinned here because it is the contract the gate
      // promises, and the reason a non-AI table costs nothing to open.
      const plainGet = await request.get('/api/tables/plain/records/1')
      expect(plainGet.status()).toBe(200)
      expect(await plainGet.json()).not.toHaveProperty('_aiCompute')

      // AND: the AI table's own response DOES carry it — so the marker has a
      // source already in hand, and this surface needs no new fetch to render it.
      const articleGet = await request.get(`/api/tables/articles/records/${FAILED_ID}`)
      const article = (await articleGet.json()) as {
        _aiCompute?: Record<string, { status: string; error?: string }>
      }
      expect(article._aiCompute?.summary?.status).toBe('failed')
      expect(article._aiCompute?.summary?.error).toBe(RECORDED_ERROR)
    }
  )

  // ── @regression — consolidated workflow ────────────────────────────────────

  test(
    'APP-PAGES-RECORD-DRAWER-AISTATUS-REGRESSION: a reader can tell refined, unrefined and in-flight values apart in the drawer',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery, ai, serverOutput }) => {
      await bootWithProviderPastResume(startServerWithSchema, executeQuery, ai, serverOutput)
      await executeQuery(ARTICLE_ROWS)
      await executeQuery(STATUS_ROWS)

      let refinedView = ''
      let failedView = ''
      let pendingView = ''

      await test.step('APP-PAGES-RECORD-DRAWER-AISTATUS-001: a failed value is distinguishable from a refined one', async () => {
        const failedDrawer = await openDrawer(page, '/board', FAILED_ID)
        await expect(failedDrawer.getByRole('img', { name: FAILED_MARKER })).toBeVisible()
        failedView = (await failedDrawer.innerText()).trim()

        const refinedDrawer = await openDrawer(page, '/board', REFINED_ID)
        await expect(statusMarkers(refinedDrawer)).toHaveCount(0)
        refinedView = (await refinedDrawer.innerText()).trim()
        expect(failedView).not.toBe(refinedView)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-AISTATUS-002: a pending value is distinguishable from both', async () => {
        const pendingDrawer = await openDrawer(page, '/board', PENDING_ID)
        await expect(pendingDrawer.getByRole('img', { name: PENDING_MARKER })).toBeVisible()
        pendingView = (await pendingDrawer.innerText()).trim()
        expect(new Set([refinedView, failedView, pendingView]).size).toBe(3)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-AISTATUS-003: refined and user-overridden values carry no chrome', async () => {
        await expect(statusMarkers(await openDrawer(page, '/board', REFINED_ID))).toHaveCount(0)
        await expect(statusMarkers(await openDrawer(page, '/board', SKIPPED_ID))).toHaveCount(0)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-AISTATUS-004: the failed state explains itself', async () => {
        const drawer = await openDrawer(page, '/board', FAILED_ID)
        await expect(drawer.getByRole('img', { name: FAILED_MARKER })).toBeVisible()
        const explanation = (await drawer.innerText()).trim()
        expect(explanation).toMatch(/fallback|computed locally|computed without the provider/i)
        expect(explanation).toContain(RECORDED_ERROR)
        expect(explanation).toMatch(/\bedit\b|set (a |the )?value/i)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-AISTATUS-005: markers are monochrome except error', async () => {
        const pendingDrawer = await openDrawer(page, '/board', PENDING_ID)
        const pendingMarker = pendingDrawer.getByRole('img', { name: PENDING_MARKER })
        await expect(pendingMarker).toHaveCount(1)
        await expectTokenBound(pendingMarker, 'color', MUTED_INK)
        const failedDrawer = await openDrawer(page, '/board', FAILED_ID)
        const failedMarker = failedDrawer.getByRole('img', { name: FAILED_MARKER })
        await expect(failedMarker).toHaveCount(1)
        await expectTokenNotBound(failedMarker, 'color', MUTED_INK)
        await expect.poll(async () => paintsErrorInk(failedMarker)).toBe(true)
      })

      await test.step('APP-PAGES-RECORD-DRAWER-AISTATUS-006: a non-AI table pays nothing', async () => {
        const plainGet = await request.get('/api/tables/plain/records/1')
        expect(await plainGet.json()).not.toHaveProperty('_aiCompute')
        await page.goto('/plain-board?record=1')
        const drawer = page.getByRole('dialog')
        await expect(drawer).toBeVisible()
        await expect(statusMarkers(drawer)).toHaveCount(0)
      })
    }
  )
})
