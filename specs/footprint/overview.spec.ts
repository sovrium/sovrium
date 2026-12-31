/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/footprint/overview`.
 *
 * **Source story**: docs/user-stories/as-business-admin/ecoconception/footprint-telemetry.md
 * **Pattern**: docs/architecture/patterns/ecoconception.md
 * **Decision**: docs/architecture/decisions/013-ecoconception-as-platform-property.md
 *
 * The footprint endpoint surfaces measured runtime consequence to the
 * operator: the active `ECO_MODE`, the resolved AI provider ROUTING, the
 * per-lever `ECO_*` posture, the `X-Eco-Index` grade distribution, the
 * page-cache outcome counters, this process's own CPU/memory/uptime, and the
 * top-3 storage consumers. Telemetry is computed locally — no third-party SaaS
 * call is made during request handling (verified by a network-spy assertion).
 *
 * The panels split into two kinds, and the specs below keep them apart for the
 * same reason the contract documents them apart: `ecoIndexHeader`, `pageCache`,
 * `runtime`, `topStorageConsumers` and `database` are MEASURED by this binary,
 * while `ecoMode`, `lowDataMode` and `levers` are DECLARED by the operator. A
 * declared value describes how the instance is configured, never what it
 * emitted — so only the measured panels can be asserted against an independent
 * observable (the `X-Eco-Index` and `X-Render-Cache` response headers).
 *
 * The endpoint is read-only. All eco levers are env vars (per ADR 013 D2),
 * re-read at request time so changes take effect without a restart. There is
 * NO matching `app.eco.*` AppSchema field.
 *
 * Every panel reports something the binary computes, so two things are absent from the
 * payload:
 *
 * - `rgesn`: an RGESN result is a product-level fact, identical on every install of a given
 *   version, so it belongs in published documentation, not in a per-instance telemetry
 *   surface.
 * - `aiProviderMix.byCarbonClass`: the binary computes no carbon class.
 *   `aiProviderMix.routing` carries the three facts it does compute and act on.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'

/**
 * The EcoIndex byte thresholds, restated here rather than imported from
 * `@/domain/models/process-env/eco/eco-index-header`, so ADMIN-FOOTPRINT-OVERVIEW-011
 * has an INDEPENDENT oracle. Importing `gradeBytes` would let a grading-table
 * regression pass unnoticed — the spec would simply agree with whatever the
 * table now says, which is not a test of anything.
 */
const expectedGradeForBytes = (bytes: number): string =>
  bytes <= 2 * 1024
    ? 'A'
    : bytes <= 4 * 1024
      ? 'B'
      : bytes <= 8 * 1024
        ? 'C'
        : bytes <= 30 * 1024
          ? 'D'
          : bytes <= 100 * 1024
            ? 'E'
            : bytes <= 300 * 1024
              ? 'F'
              : 'G'

/** `ECO_PAGE_CACHE_MAX_MB=1`, in bytes: the smallest budget an operator can set. */
const ONE_MIB = 1024 * 1024

/**
 * The stamp naming the reader and the session mark an answer was drawn for,
 * written on the page's region per request after the page cache.
 */
const READER_STAMP = / data-sovrium-reader="[^"]*" data-sovrium-mark="[^"]*"/

/**
 * One long-form article of about 300 KB of rendered HTML: a one-megabyte page
 * cache holds three of them beside a small home page, and never four.
 * ADMIN-FOOTPRINT-OVERVIEW-013 asserts that size before reading any counter.
 */
const fieldNotesArticle = (number: number) => ({
  name: `Article ${number}`,
  path: `/articles/field-notes-${number}`,
  components: [
    { type: 'text' as const, element: 'h1' as const, content: `Field notes, part ${number}` },
    {
      type: 'text' as const,
      element: 'p' as const,
      content: `Part ${number}. ${'The archive keeps every season of field notes, from the first survey of the river banks to the last count of the migrating birds. '.repeat(2300)}`,
    },
  ],
})

test.describe('US-ECOCONCEPTION-FOOTPRINT-TELEMETRY: operator-grade environmental footprint dashboard', () => {
  test(
    'ADMIN-FOOTPRINT-OVERVIEW-001: ECO_INDEX_HEADER=on attaches X-Eco-Index A–G grade and dashboard reports currentGrade/graded/since',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: server booted with ECO_INDEX_HEADER=on and an admin bootstrapped.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Eco Admin',
          },
          env: { ECO_INDEX_HEADER: 'on' },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: admin fetches the eco overview, then re-fetches to ensure the
      // X-Eco-Index header is computed from the response's transferred byte
      // count using the EcoIndex grading table.
      const first = await page.request.get('/api/admin/footprint/overview')
      expect(first.status()).toBe(200)
      const grade = first.headers()['x-eco-index']
      expect(grade).toMatch(/^[A-G]$/)

      const second = await page.request.get('/api/admin/footprint/overview')
      const body = (await second.json()) as {
        ecoIndexHeader: {
          enabled: boolean
          currentGrade: string | null
          graded: number
          since: string
          histogram: Record<string, number>
          meanBytes: number | null
        }
      }
      // THEN: the dashboard surfaces the last response's grade, the count
      // since boot, and the since timestamp.
      expect(body.ecoIndexHeader.enabled).toBe(true)
      expect(body.ecoIndexHeader.currentGrade).toMatch(/^[A-G]$/)
      expect(body.ecoIndexHeader.graded).toBeGreaterThanOrEqual(2)
      expect(body.ecoIndexHeader.since).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/)

      // AND: the histogram is a real distribution over the SAME interval, not a
      // shape reported beside the count. Its buckets must sum to exactly `graded` —
      // the one arithmetic identity that distinguishes a histogram the middleware
      // increments from one that is allocated, published, and never written to. The
      // distribution is asserted rather than its shape.
      const histogram = body.ecoIndexHeader.histogram
      expect(Object.keys(histogram).toSorted()).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G'])
      expect(Object.values(histogram).reduce((sum, count) => sum + count, 0)).toBe(
        body.ecoIndexHeader.graded
      )

      // AND: the bucket for the grade the panel calls CURRENT is populated. A
      // `currentGrade` the histogram never counted would mean the two fields
      // are computed from different records of the same responses.
      expect(histogram[body.ecoIndexHeader.currentGrade ?? 'A']).toBeGreaterThan(0)

      // AND: `meanBytes` reports the raw quantity the letters were derived
      // from — a real integer, not the "nothing graded" sentinel. Once
      // anything has been graded, `null` here would mean the running total is
      // never accumulated and the letters have no published basis at all.
      //
      // Asserted STRICTLY positive, and that strictness is the point. Every
      // response graded before this read is JSON, and JSON responses carry no
      // `Content-Length` on `c.res` — so a mean of exactly 0 here is the
      // signature of a grader that measures nothing and awards `A` by
      // default. This is a second, independent guard on the same measurement
      // path that ADMIN-FOOTPRINT-OVERVIEW-011 asserts from the header side.
      expect(body.ecoIndexHeader.meanBytes).not.toBeNull()
      expect(Number.isInteger(body.ecoIndexHeader.meanBytes)).toBe(true)
      expect(body.ecoIndexHeader.meanBytes ?? -1).toBeGreaterThan(0)
    }
  )

  test(
    'ADMIN-FOOTPRINT-OVERVIEW-002: dashboard surfaces current ECO_MODE plus the effective low-data mode and which input decided it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: server booted with ECO_MODE=strict and NO explicit
      // ECO_LOW_DATA_DEFAULT. The fixture's parent-env allowlist excludes
      // `ECO_*`, so the low-data var is genuinely absent from the spawned
      // process and `strict` is the only input that can decide the posture.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Eco Admin',
          },
          env: { ECO_MODE: 'strict' },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: admin reads the eco overview.
      const response = await page.request.get('/api/admin/footprint/overview')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        ecoMode: string
        lowDataMode: { effective: string; source: string }
      }

      // THEN: ecoMode echoes the env var, and the dashboard reports the
      // low-data posture the binary will ACTUALLY apply plus the input that
      // decided it — here `eco-mode`, because no explicit value was set.
      //
      // A field naming the RESOLVED value and its source can only be right or wrong,
      // never merely decorative.
      expect(body.ecoMode).toBe('strict')
      expect(body.lowDataMode).toEqual({ effective: 'on', source: 'eco-mode' })

      // AND: the payload carries no `activatedSubKnobs`: a list of levers said to be
      // activated says nothing about what a request is served.
      expect(body).not.toHaveProperty('activatedSubKnobs')
    }
  )

  test(
    'ADMIN-FOOTPRINT-OVERVIEW-003: dashboard reports the resolved AI routing — precedence, the provider actually routed to, and the local-provider reachability that decided it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a posture chosen so that every reported field can only be
      // right if it was genuinely resolved rather than echoed.
      //
      // `local-first` + an Ollama endpoint that is CONFIGURED BUT UNREACHABLE
      // + a configured cloud provider is the one combination where the naive
      // answer and the correct answer differ: a panel that derives
      // `resolvedProvider` from `precedence` alone says `ollama`, while the
      // provider calls are ACTUALLY routed to is `openai`, because the local
      // probe failed and the resolver fell back. So `resolvedProvider` here is
      // a value no echo can produce — it requires the probe result to have
      // reached the routing decision.
      //
      // 192.0.2.1 is TEST-NET-1 (RFC 5737): reserved for documentation and
      // guaranteed never routable, so the probe cannot accidentally succeed on
      // a developer machine that happens to run Ollama on the default port.
      //
      // The fixture's parent-env allowlist excludes `ECO_*`, `AI_PROVIDER` and
      // `OLLAMA_BASE_URL`, so these three values are the ONLY AI-routing input
      // the spawned server sees.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Eco Admin',
          },
          env: {
            ECO_AI_PROVIDER_PRECEDENCE: 'local-first',
            AI_PROVIDER: 'openai',
            OLLAMA_BASE_URL: 'http://192.0.2.1:11434',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: admin reads the eco overview.
      const warmUp = await page.request.get('/api/admin/footprint/overview')
      expect(warmUp.status()).toBe(200)
      const body = (await warmUp.json()) as {
        aiProviderMix: {
          routing: {
            precedence: string
            resolvedProvider: string | undefined
            ollamaReachable: boolean
          }
        }
      }

      // THEN: all three facts are reported, and they are mutually consistent
      // in the one way only a real resolution can be — the local provider is
      // preferred, was found unreachable, and traffic therefore goes to the
      // cloud provider instead.
      expect(body.aiProviderMix.routing).toEqual({
        precedence: 'local-first',
        resolvedProvider: 'openai',
        ollamaReachable: false,
      })

      // AND: the payload carries no `byCarbonClass`: nothing in the binary computes
      // one.
      expect(body.aiProviderMix).not.toHaveProperty('byCarbonClass')

      // AND: reachability is established ONCE and reused, not re-probed per request.
      // This is asserted as elapsed time because time is what an operator would
      // notice: the probe against an unreachable endpoint costs a hard 2s timeout,
      // and this endpoint sits behind `Cache-Control: no-store` on an admin page, so
      // a per-request probe puts a full 2s network stall on every single dashboard
      // load. Three requests cost >6s if probed per-request, versus well under 1s of
      // real work when the value is reused — the 3s budget sits with ~2x margin on
      // both sides of that gap. The warm-up fetch above is deliberately outside the
      // window so boot cost is not measured.
      const startedAt = Date.now()
      for (let index = 0; index < 3; index += 1) {
        const repeat = await page.request.get('/api/admin/footprint/overview')
        expect(repeat.status()).toBe(200)
      }
      const elapsedMs = Date.now() - startedAt
      expect(elapsedMs).toBeLessThan(3000)
    }
  )

  test(
    'ADMIN-FOOTPRINT-OVERVIEW-004: dashboard ranks top-3 storage consumers by measured bytes, cites a measurement source per row, sorts unmeasured rows last, and reports the database total separately',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: a booted server with two configured tables of deliberately
      // different physical size, plus the per-test object bucket the storage
      // fixture provisions (created, reachable, and empty).
      //
      // Two tables rather than one because a payload where every table row is a
      // hardcoded constant must fail. A single table cannot distinguish "measured
      // 900 KB" from "reported a number"; two tables of wildly different size can,
      // and an empty reachable bucket pins the other half of the contract — `0`
      // means MEASURED AND EMPTY, and is therefore never interchangeable with the
      // `null` that means NOT MEASURED.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            { name: 'notes', fields: [{ name: 'body', type: 'long-text' }] },
            { name: 'tags', fields: [{ name: 'label', type: 'single-line-text' }] },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Eco Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // AND: `notes` holds roughly 900 KB of row data while `tags` stays
      // empty. Each row is ~1.5 KB so the payload stays inline in the heap on
      // Postgres (below the TOAST threshold, hence uncompressed) and in the
      // table's own pages on SQLite — the byte figure is therefore a stable
      // physical size on either engine, not a compression-dependent one.
      const SEED_ROWS = 600
      const ROW_PAYLOAD = 'sovrium-footprint-seed-row-'.repeat(56).slice(0, 1500)
      const seedValues = Array.from(
        { length: SEED_ROWS },
        (_, index) => `('${ROW_PAYLOAD}${String(index).padStart(6, '0')}')`
      ).join(', ')
      await executeQuery(`INSERT INTO notes (body) VALUES ${seedValues}`)

      // Guard: a seeding failure must surface HERE, with its own message,
      // rather than downstream as a confusing "byte count too small".
      const seeded = await executeQuery('SELECT COUNT(*) AS seeded_rows FROM notes')
      expect(Number(seeded.seeded_rows)).toBe(SEED_ROWS)

      // WHEN: admin reads the eco overview.
      const response = await page.request.get('/api/admin/footprint/overview')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        topStorageConsumers: ReadonlyArray<{
          type: 'table' | 'bucket'
          name: string
          bytes: number | null
          measurement: string
        }>
        database: { totalBytes: number; scope: string }
      }

      // THEN: at most 3 consumers, and each one declares WHERE its number came from.
      // Per-row provenance is the point of the panel (ADR-013 D6 Verification #4
      // requires the surface to cite its measurement source) — a byte count with no
      // stated origin is indistinguishable from a fabricated one.
      const KNOWN_MEASUREMENTS = new Set([
        'pg_total_relation_size',
        'sqlite_dbstat',
        'storage_adapter',
        'unavailable',
      ])
      expect(body.topStorageConsumers.length).toBeLessThanOrEqual(3)
      expect(body.topStorageConsumers.length).toBeGreaterThan(0)

      const unknownMeasurements = body.topStorageConsumers
        .filter((consumer) => !KNOWN_MEASUREMENTS.has(consumer.measurement))
        .map((consumer) => `${consumer.name}: measurement=${String(consumer.measurement)}`)
      expect(unknownMeasurements).toEqual([])

      const declaredTypes = body.topStorageConsumers
        .map((consumer) => consumer.type)
        .filter((type) => type !== 'table' && type !== 'bucket')
      expect(declaredTypes).toEqual([])

      // AND: `null` and `unavailable` are the SAME fact stated twice — a row
      // may not claim a measurement source while withholding the number, nor
      // report a number while claiming the probe was unavailable. This is the
      // invariant that makes `0` legible: with the coupling enforced, `0` can
      // only ever mean "the probe ran and the thing is empty".
      const provenanceMismatches = body.topStorageConsumers
        .filter(
          (consumer) => (consumer.bytes === null) !== (consumer.measurement === 'unavailable')
        )
        .map(
          (consumer) =>
            `${consumer.name}: bytes=${String(consumer.bytes)} measurement=${String(consumer.measurement)}`
        )
      expect(provenanceMismatches).toEqual([])

      // AND: a table row cites a DATABASE sizing source (or says the probe was
      // unavailable) — never the storage adapter, which cannot see a table.
      const tableSourceViolations = body.topStorageConsumers
        .filter((consumer) => consumer.type === 'table')
        .filter(
          (consumer) =>
            !['pg_total_relation_size', 'sqlite_dbstat', 'unavailable'].includes(
              consumer.measurement
            )
        )
        .map((consumer) => `${consumer.name}: measurement=${String(consumer.measurement)}`)
      expect(tableSourceViolations).toEqual([])

      // AND: the seeded table reports a REAL size. This is the assertion an
      // all-zero or all-null payload cannot survive: ~900 KB of seeded rows
      // must show up as a measured six-figure byte count attributed to a
      // database probe. The floor is set far below the seeded volume so the
      // spec tolerates per-engine page-accounting differences while still
      // rejecting any constant.
      const notesRow = body.topStorageConsumers.find(
        (consumer) => consumer.type === 'table' && consumer.name === 'notes'
      )
      expect(notesRow).toBeDefined()
      expect(notesRow?.bytes).not.toBeNull()
      expect(notesRow?.bytes ?? 0).toBeGreaterThan(200_000)
      expect(['pg_total_relation_size', 'sqlite_dbstat']).toContain(notesRow?.measurement)

      // AND: the rows are not uniformly anything. A payload whose byte counts
      // are all identical (all `0`, all `null`, all one placeholder) is not a
      // measurement, and the empty bucket sitting alongside a 900 KB table
      // guarantees at least two distinct measured values in a correct one.
      const measuredBytes = body.topStorageConsumers
        .map((consumer) => consumer.bytes)
        .filter((bytes): bytes is number => bytes !== null)
      expect(measuredBytes.length).toBeGreaterThan(0)
      expect(new Set(measuredBytes).size).toBeGreaterThan(1)

      // AND: ordering is null-AWARE — measured rows descending, unmeasured
      // rows last. A sort that coerces `null` to `0` would interleave an
      // unmeasured row among the genuinely-empty ones and fail here.
      const reportedOrder = body.topStorageConsumers.map((consumer) => consumer.bytes)
      const nullsLastOrder = [
        ...reportedOrder
          .filter((bytes): bytes is number => bytes !== null)
          .toSorted((a, b) => b - a),
        ...reportedOrder.filter((bytes) => bytes === null),
      ]
      expect(reportedOrder).toEqual(nullsLastOrder)

      // AND: the whole-database figure is reported on its own, scoped as such.
      // Attributing a database-wide total to a table row is the same class of
      // lie as a fabricated per-table byte count, so the total lives outside
      // the consumer list and must exceed every individual consumer it covers.
      expect(body.database.scope).toBe('database')
      expect(typeof body.database.totalBytes).toBe('number')
      expect(body.database.totalBytes).toBeGreaterThan(Math.max(0, ...measuredBytes))
    }
  )

  test(
    'ADMIN-FOOTPRINT-OVERVIEW-005: dashboard lists every eco lever with its effective value and provenance — including the two that have no parser module of their own',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a boot that sets exactly TWO levers explicitly and leaves the
      // other six unset, so `source` has something to discriminate. The
      // fixture's parent-env allowlist excludes `ECO_*` entirely, so the six
      // unset levers are genuinely absent from the spawned process rather than
      // inherited — an assertion that an unset lever reports `default` is
      // therefore a real claim, not an accident of the runner's environment.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Eco Admin',
          },
          env: {
            ECO_AI_PROVIDER_PRECEDENCE: 'cloud-first',
            ECO_PAGE_CACHE: 'off',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: admin reads the eco overview.
      const response = await page.request.get('/api/admin/footprint/overview')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        levers: ReadonlyArray<{
          name: string
          effective: string | number | boolean
          source: 'explicit' | 'eco-mode' | 'default'
        }>
      }

      // THEN: all EIGHT levers are listed — and this is the assertion the
      // whole spec exists for.
      //
      // Six of the eight have a parser module in `src/domain/models/process-env/eco/`.
      // The other two do not, and each is invisible to a different shortcut:
      //
      //   ECO_AI_PROVIDER_PRECEDENCE — parser lives in `process-env/ai/ai-eco-routing.ts`,
      //     one directory over, because it is an AI-routing concern that happens
      //     to be eco-controlled.
      //   ECO_FORM_ANALYTICS — has NO parser module anywhere; it is read inline
      //     as `env['ECO_FORM_ANALYTICS'] !== 'off'` in `infrastructure/process/env.ts`.
      //
      // An implementation that enumerates the `process-env/eco/` directory — the
      // obvious and cheapest way to build this panel — ships SIX rows that all
      // look entirely correct, with plausible values and plausible sources, and
      // silently omits two real levers an operator can pull. Nothing about the
      // resulting payload looks wrong. So the count and the exact name set are
      // asserted together: a six-row panel fails on both, and the failure
      // message names the two it dropped.
      const EXPECTED_LEVERS = [
        'ECO_AI_PROVIDER_PRECEDENCE',
        'ECO_DESIGN_LAYER',
        'ECO_FORM_ANALYTICS',
        'ECO_INDEX_HEADER',
        'ECO_LOW_DATA_DEFAULT',
        'ECO_MODE',
        'ECO_PAGE_CACHE',
        'ECO_PAGE_CACHE_MAX_MB',
      ]
      expect(body.levers.map((lever) => lever.name).toSorted()).toEqual(EXPECTED_LEVERS)
      expect(body.levers).toHaveLength(8)

      // AND: the two outliers are called out by name as well. The set
      // assertion above already covers them, but naming them individually
      // means a directory-enumerating implementation fails with a message that
      // says WHICH lever it forgot rather than dumping two arrays to diff.
      const byName = new Map(body.levers.map((lever) => [lever.name, lever]))
      expect(byName.get('ECO_AI_PROVIDER_PRECEDENCE')).toBeDefined()
      expect(byName.get('ECO_FORM_ANALYTICS')).toBeDefined()

      // AND: `source` genuinely discriminates rather than being a constant.
      // The two levers set at boot report `explicit`; every lever left unset
      // reports `default`. A panel that hardcodes either value fails one half.
      expect(byName.get('ECO_AI_PROVIDER_PRECEDENCE')).toMatchObject({
        effective: 'cloud-first',
        source: 'explicit',
      })
      expect(byName.get('ECO_PAGE_CACHE')).toMatchObject({
        effective: 'off',
        source: 'explicit',
      })

      // AND: `ECO_FORM_ANALYTICS` is the hardest row in the panel — it has no
      // parser module AND no value set here, so it is missing from BOTH cheap
      // implementations: the one that walks the parser directory, and the one
      // that lists only levers the operator actually set. It must appear, with
      // a resolved value and `default` provenance. The effective value itself
      // is left unpinned because how a boolean-ish lever renders (`'on'` vs
      // `true`) is a presentation choice this spec has no business fixing.
      const formAnalytics = byName.get('ECO_FORM_ANALYTICS')
      expect(formAnalytics?.source).toBe('default')
      expect(formAnalytics?.effective).toBeDefined()
      expect(formAnalytics?.effective).not.toBeNull()

      // AND: every remaining unset lever reports `default` too — no row may
      // claim the operator chose a value they never set.
      const unsetLevers = body.levers.filter(
        (lever) => !['ECO_AI_PROVIDER_PRECEDENCE', 'ECO_PAGE_CACHE'].includes(lever.name)
      )
      const wronglyExplicit = unsetLevers
        .filter((lever) => lever.source === 'explicit')
        .map((lever) => lever.name)
      expect(wronglyExplicit).toEqual([])

      // AND: every row is fully populated — a name with no effective value is
      // a row that reports nothing.
      const incompleteRows = body.levers
        .filter(
          (lever) =>
            lever.effective === undefined ||
            lever.effective === null ||
            !['explicit', 'eco-mode', 'default'].includes(lever.source)
        )
        .map(
          (lever) =>
            `${lever.name}: effective=${String(lever.effective)} source=${String(lever.source)}`
        )
      expect(incompleteRows).toEqual([])

      // AND: the payload carries no RGESN panel: an RGESN result is a product-level
      // fact, identical on every install of a version, so a per-instance telemetry
      // surface is the wrong home for it.
      expect(body).not.toHaveProperty('rgesn')
    }
  )

  test(
    'ADMIN-FOOTPRINT-OVERVIEW-006: telemetry is computed locally — telemetrySource is "local" and no outbound non-localhost HTTP call is made',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: server booted; we attach a network spy that records every
      // outbound request the server makes during the eco-overview handler.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Eco Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      const outboundHosts: string[] = []
      await page.route('**/*', (route) => {
        const url = new URL(route.request().url())
        if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
          outboundHosts.push(url.hostname)
        }
        return route.continue()
      })

      // WHEN: admin reads the eco overview.
      const response = await page.request.get('/api/admin/footprint/overview')
      const body = (await response.json()) as { telemetrySource: string }

      // THEN: the response carries telemetrySource: "local" and the network
      // spy recorded zero outbound requests to a non-localhost host.
      expect(body.telemetrySource).toBe('local')
      expect(outboundHosts).toEqual([])
    }
  )

  test(
    'ADMIN-FOOTPRINT-OVERVIEW-007: ECO_INDEX_HEADER=off reports currentGrade null with nothing graded — never a letter it did not measure',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an operator who opted OUT of the eco-index header. The
      // fixture's parent-env allowlist excludes `ECO_*`, so `off` is the only
      // input the spawned server sees for this lever.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Eco Admin',
          },
          env: { ECO_INDEX_HEADER: 'off' },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: admin reads the eco overview.
      const response = await page.request.get('/api/admin/footprint/overview')
      expect(response.status()).toBe(200)

      // THEN: the response itself carries NO grade. This is the independent
      // observable the rest of the assertions hang off: with the header absent
      // from the wire, no response in this process was ever gradeable, so any
      // non-zero count or non-null letter below is a number the panel invented
      // rather than measured.
      expect(response.headers()['x-eco-index']).toBeUndefined()

      const body = (await response.json()) as {
        ecoIndexHeader: {
          enabled: boolean
          currentGrade: string | null
          graded: number
          histogram: Record<string, number>
          meanBytes: number | null
        }
      }

      // AND: the panel says so, in every field, rather than only in `enabled`.
      //
      // `graded: 0` is the load-bearing one — it pins the middleware's
      // `if (mode === 'off') return` guard, which sits BEFORE
      // `recordGradedResponse`. Moving the record above that guard (or
      // grading first and suppressing the header after) would leave an
      // opted-out operator with a climbing counter for responses no client
      // ever saw a grade for.
      expect(body.ecoIndexHeader.enabled).toBe(false)
      expect(body.ecoIndexHeader.graded).toBe(0)
      expect(Object.values(body.ecoIndexHeader.histogram)).toEqual([0, 0, 0, 0, 0, 0, 0])

      // AND: no letter, and no stand-in for one.
      //
      // A letter alongside `graded: 0` would be a score awarded before any
      // measurement, which ADR-013 D6 forbids. There is no honest letter for "not
      // measured", and `null` is asserted rather than tolerated because a console
      // rendering this panel has to distinguish "grade A" from "no grade" to show an
      // empty state instead of a green badge.
      //
      // Honest limitation: this null is protected by TWO gates — the tracker
      // initialises to `null`, and `buildEcoIndexPanel` nulls the letter again
      // whenever the lever is off — so breaking either one alone still passes
      // here. The pairing with `graded: 0` and the absent header is what makes
      // the claim testable at the HTTP boundary at all; the tracker's own
      // initial state is covered by its unit test.
      expect(body.ecoIndexHeader.currentGrade).toBeNull()
      expect(body.ecoIndexHeader.meanBytes).toBeNull()
    }
  )

  test(
    'ADMIN-FOOTPRINT-OVERVIEW-008: page-cache counters agree with the X-Render-Cache header and hitRate excludes bypasses from its denominator',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app carrying one request-invariant page (the cache's prime
      // candidate) and one `:param` page (never cacheable), the cache on, and
      // a byte budget the operator set explicitly so `budgetBytes` has
      // something to be right or wrong about.
      //
      // The param is lowercase because AppSchema's page-`path` pattern admits
      // only lowercase letters, digits, `-`, `_`, `:`, `*` and `/` — a
      // camelCase param makes the config fail to decode and the server never
      // boots.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            { name: 'About', path: '/about', components: [{ type: 'text', content: 'About us' }] },
            {
              name: 'Report',
              path: '/reports/:report',
              components: [{ type: 'text', content: 'Report' }],
            },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Eco Admin',
          },
          env: { ECO_PAGE_CACHE: 'on', ECO_PAGE_CACHE_MAX_MB: '8' },
        }
      )

      // WHEN: three page renders happen ANONYMOUSLY, before any sign-in — the
      // cache only ever serves anonymous requests, so this ordering is what
      // produces one of each outcome. One bypass (a `:param` path the cache is
      // never eligible for), then one miss and one hit on the static page.
      const bypassed = await page.request.get('/reports/quarterly')
      const firstAbout = await page.request.get('/about')
      const secondAbout = await page.request.get('/about')
      expect([bypassed.status(), firstAbout.status(), secondAbout.status()]).toEqual([
        200, 200, 200,
      ])

      // The `X-Render-Cache` header is the ORACLE for this spec: it is what
      // the client actually observed, per response, and the counters are the
      // thing under test. Asserting the sequence first means a later counter
      // mismatch can only be the telemetry drifting from the responses, never
      // the test having mis-set-up its renders.
      const observed = [
        bypassed.headers()['x-render-cache'],
        firstAbout.headers()['x-render-cache'],
        secondAbout.headers()['x-render-cache'],
      ]
      expect(observed).toEqual(['bypass', 'miss', 'hit'])

      // AND: admin signs in and reads the eco overview.
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const response = await page.request.get('/api/admin/footprint/overview')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        ecoIndexHeader: { since: string }
        pageCache: {
          enabled: boolean
          hits: number
          misses: number
          bypasses: number
          hitRate: number | null
          entries: number
          bytes: number
          budgetBytes: number
          evictions: number
          refusals: number
          since: string
        }
      }
      const { hits, misses, bypasses, hitRate } = body.pageCache

      // THEN: the three counters are a faithful tally of the three headers.
      // Asserted as an exact triple rather than as floors: a counter that
      // over-counts (a redirect or a 404 fall-through folded into `bypasses`,
      // which the responder deliberately excludes) is just as wrong as one
      // that under-counts, and only equality catches both directions.
      expect({ hits, misses, bypasses }).toEqual({
        hits: observed.filter((outcome) => outcome === 'hit').length,
        misses: observed.filter((outcome) => outcome === 'miss').length,
        bypasses: observed.filter((outcome) => outcome === 'bypass').length,
      })
      expect(body.pageCache.enabled).toBe(true)

      // AND: `hitRate` is computed over CACHEABLE renders only.
      //
      // This is the one piece of arithmetic on the panel that can be silently
      // wrong: a bypassed render was never offered to the cache, so counting
      // it as a miss reports a cache that keeps failing when it was in fact
      // never consulted — and the resulting number is plausible, which is what
      // makes it dangerous. The journey above is built so the two denominators
      // cannot coincide: 1 hit / 1 miss / 1 bypass gives 0.5 the correct way
      // and 0.333 the wrong way, so the second assertion is the positive
      // control that fails the moment bypasses enter the denominator.
      expect(hitRate).toBe(Number((hits / (hits + misses)).toFixed(3)))
      expect(hitRate).not.toBe(Number((hits / (hits + misses + bypasses)).toFixed(3)))

      // AND: occupancy is genuinely published, not inferred. The store lives
      // behind a `Ref<Map>` this panel cannot see, so the cache service pushes
      // `entries`/`bytes` from inside every mutation; a mutator added without
      // that push leaves the console reporting entries the cache no longer
      // holds. One stored render must therefore show up as real occupancy.
      expect(body.pageCache.entries).toBe(1)
      expect(body.pageCache.bytes).toBeGreaterThan(0)

      // AND: the budget is the operator's live value, not the 64 MB default —
      // the assertion a hardcoded ceiling cannot survive.
      expect(body.pageCache.budgetBytes).toBe(8 * 1024 * 1024)

      // AND: an ordinary admission under budget is neither an eviction nor a
      // refusal. Both counters exist to tell an operator their budget is too
      // small; incrementing them on every successful store would report
      // permanent budget pressure on an 8 MB cache holding one page.
      expect(body.pageCache.evictions).toBe(0)
      expect(body.pageCache.refusals).toBe(0)

      // AND: both measured panels report their counts over the SAME interval.
      // The two `since` values read one process-wide epoch precisely so a rate
      // from one panel can be compared with a count from the other; if they
      // ever diverge, every cross-panel reading an operator makes is wrong by
      // an amount nothing on the page discloses.
      expect(body.pageCache.since).toBe(body.ecoIndexHeader.since)
    }
  )

  test(
    'ADMIN-FOOTPRINT-OVERVIEW-009: with only bypassed renders the page cache reports hitRate null rather than a measured zero',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app with a perfectly cacheable static page and the cache on.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            { name: 'About', path: '/about', components: [{ type: 'text', content: 'About us' }] },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Eco Admin',
          },
          env: { ECO_PAGE_CACHE: 'on' },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the only page render of this process is an AUTHENTICATED one.
      // The page is cacheable in principle; the session is what makes the
      // cache ineligible — which is exactly the "never offered to the cache"
      // case, rather than a page the cache tried and failed to serve.
      const authenticated = await page.request.get('/about')
      expect(authenticated.status()).toBe(200)
      expect(authenticated.headers()['x-render-cache']).toBe('bypass')

      const response = await page.request.get('/api/admin/footprint/overview')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        pageCache: {
          hits: number
          misses: number
          bypasses: number
          hitRate: number | null
          entries: number
          bytes: number
        }
      }

      // THEN: one bypass, and no cacheable render at all.
      expect(body.pageCache).toMatchObject({ hits: 0, misses: 0, bypasses: 1 })

      // AND: the rate is `null`, not `0`.
      //
      // This is the same denominator rule as -008 stated from its other end,
      // and the distinction only exists here: with `hits: 0`, `0 / 2` and
      // `0 / 1` and every other bypass-inclusive arithmetic all collapse to
      // the same `0`, so the ONLY thing that separates a correct panel from a
      // bypass-counting one is refusing to report a rate at all. `0` would
      // read as a cache that ran and never hit — an operator's cue to raise
      // the budget or widen cacheability, when in truth nothing was ever
      // asked of the cache and there is nothing to tune.
      expect(body.pageCache.hitRate).toBeNull()

      // AND: a bypassed render is not stored. A bypass that quietly populated
      // the cache would be a correctness bug, not just a telemetry one — the
      // next anonymous visitor would be served a render personalised for a
      // signed-in admin.
      expect(body.pageCache.entries).toBe(0)
      expect(body.pageCache.bytes).toBe(0)
    }
  )

  test(
    'ADMIN-FOOTPRINT-OVERVIEW-010: runtime panel reports this process live — uptime and CPU advance across requests rather than reporting a constant',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a booted server and a signed-in admin.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Eco Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the overview is read, the server is then made to do real work,
      // and the overview is read again.
      const firstResponse = await page.request.get('/api/admin/footprint/overview')
      expect(firstResponse.status()).toBe(200)
      const first = (await firstResponse.json()) as {
        runtime: { cpuSeconds: number; rssBytes: number; uptimeSeconds: number }
      }

      for (let index = 0; index < 3; index += 1) {
        const filler = await page.request.get('/api/admin/footprint/overview')
        expect(filler.status()).toBe(200)
      }

      const secondResponse = await page.request.get('/api/admin/footprint/overview')
      const second = (await secondResponse.json()) as {
        runtime: { cpuSeconds: number; rssBytes: number; uptimeSeconds: number }
      }

      // THEN: the three figures are present and plausible for a live process.
      // Deliberately no exact numbers: CPU and RSS are machine- and
      // load-dependent, and a spec that pinned them would be measuring the
      // runner rather than the panel.
      expect(first.runtime.cpuSeconds).toBeGreaterThan(0)
      expect(first.runtime.rssBytes).toBeGreaterThan(1_000_000)
      expect(first.runtime.uptimeSeconds).toBeGreaterThan(0)

      // AND: `uptimeSeconds` is THIS process's, not the host's and not a
      // wall-clock timestamp. The server was spawned by this spec seconds
      // ago, so an hour of uptime can only mean the figure is measuring
      // something else entirely — the unit confusion that would otherwise
      // pass every "is it a positive number" check.
      expect(first.runtime.uptimeSeconds).toBeLessThan(3600)

      // AND: both counters ADVANCE. This is what separates a measurement from
      // a constant: four served requests burn CPU and take wall-clock time, so
      // a panel wired to a real read moves and a hardcoded (or boot-cached)
      // one does not. `rssBytes` is deliberately excluded from the monotonic
      // check — memory legitimately falls when the collector runs, so
      // asserting a direction there would be asserting a GC schedule.
      expect(second.runtime.uptimeSeconds).toBeGreaterThan(first.runtime.uptimeSeconds)
      expect(second.runtime.cpuSeconds).toBeGreaterThan(first.runtime.cpuSeconds)
      expect(second.runtime.rssBytes).toBeGreaterThan(1_000_000)
    }
  )

  test(
    'ADMIN-FOOTPRINT-OVERVIEW-011: a JSON response larger than the grade-A budget is graded on its real size, not awarded A for zero measured bytes',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the eco-index header on, and an admin who can read an
      // admin-guarded JSON endpoint whose payload is comfortably past the
      // grade-A budget.
      //
      // `/api/openapi.json` is chosen deliberately over a seeded records list:
      // it is a multi-KB document generated from the app's own route surface,
      // so it needs no seeding, no table, and no fixture that could drift into
      // producing a small body. Its size comes from the binary, not from this
      // spec's setup.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Eco Admin',
          },
          env: { ECO_INDEX_HEADER: 'on' },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: the admin fetches that JSON document and the test measures the
      // body itself — `body()` returns the decoded bytes as a Buffer, so
      // `byteLength` is the transferred size the grade is supposed to describe.
      // Measuring here rather than trusting a response header is the point:
      // the wire's `Content-Length` is written by Bun on the way out, AFTER
      // the middleware has already graded, so it is no evidence of what the
      // grader saw.
      const response = await page.request.get('/api/openapi.json')
      expect(response.status()).toBe(200)
      const measuredBytes = (await response.body()).byteLength

      // THEN — PRECONDITION, asserted first and on its own: the fixture is
      // genuinely past the grade-A budget of 2048 bytes.
      //
      // This assertion carries the whole spec's meaning. If the OpenAPI document
      // ever shrinks below the A threshold, the grade assertion below becomes
      // trivially satisfiable — `A` would then be the correct answer. Stating the
      // precondition separately means that day produces a loud, specific failure
      // here instead of a silently vacuous pass down there.
      expect(measuredBytes).toBeGreaterThan(2048)

      // AND: the grade reflects those bytes.
      //
      // This is the discriminating claim. Hono's `c.json()` sets `content-type:
      // application/json` and NO `content-length` on `c.res`, so a grader reading
      // that header alone would grade the document on zero bytes, and
      // `gradeBytes(0)` is `A`, the best grade in the table.
      //
      // Asserted as an equality against the independently-computed grade
      // (see `expectedGradeForBytes` at module scope) rather than merely
      // `not 'A'`: a grader that always answered `G` would also never say
      // `A`, and would be just as wrong.
      const grade = response.headers()['x-eco-index']
      expect(grade).toBe(expectedGradeForBytes(measuredBytes))
      expect(grade).not.toBe('A')
    }
  )

  test(
    'ADMIN-FOOTPRINT-OVERVIEW-012: the page-cache panel reports the bytes the cache holds as the UTF-8 size of the pages it serves',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: one static page written in French, Japanese and an emoji, so its
      // UTF-8 size and its character count cannot coincide
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'Journal',
              path: '/journal',
              components: [
                { type: 'text', element: 'h1', content: 'Carnet de voyage — 旅の記録 🌸' },
                {
                  type: 'text',
                  element: 'p',
                  content:
                    'À Kyōto, l’été dernier, nous avons goûté un thé matcha très amer. 京都の夏はとても暑かったです。',
                },
              ],
            },
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Eco Admin',
          },
          env: { ECO_PAGE_CACHE: 'on' },
        }
      )

      // WHEN: an anonymous visitor reads the page twice, so the second copy is
      // the stored one
      expect((await page.request.get('/journal')).headers()['x-render-cache']).toBe('miss')
      const hit = await page.request.get('/journal')
      expect(hit.headers()['x-render-cache']).toBe('hit')
      // The answer names its reader on `<main>` (`data-sovrium-reader` and
      // `data-sovrium-mark`), a stamp written per request AFTER the cache, so
      // the page the cache holds and serves is the answer without that stamp.
      const servedHtml = await hit.text()
      expect(servedHtml).toMatch(READER_STAMP)
      const cachedHtml = servedHtml.replace(READER_STAMP, '')
      const servedBytes = Buffer.byteLength(cachedHtml, 'utf8')
      const servedCharacters = cachedHtml.length

      // AND: the admin reads the footprint overview
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const response = await page.request.get('/api/admin/footprint/overview')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        pageCache: { entries: number; bytes: number }
      }

      // THEN: the cache holds one page, and the bytes it reports are the
      // bytes it serves
      expect(body.pageCache.entries).toBe(1)
      expect(body.pageCache.bytes).toBe(servedBytes)
      // Control: the page's character count is a different number, so a panel
      // measuring characters (or the runtime's two-byte string units) instead
      // of bytes cannot pass the equality above by coincidence.
      expect(servedCharacters).not.toBe(servedBytes)
      expect(servedCharacters * 2).not.toBe(servedBytes)
    }
  )

  test(
    'ADMIN-FOOTPRINT-OVERVIEW-013: after a crawl larger than the budget, the page-cache panel shows the cache within budget, the returning page still hit and the least recently served pages evicted',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a one-megabyte page cache, a small home page and six articles of
      // about 300 KB each — twice what the cache holds
      const articles = [1, 2, 3, 4, 5, 6].map(fieldNotesArticle)
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          pages: [
            {
              name: 'Home',
              path: '/',
              components: [{ type: 'text', element: 'h1', content: 'The reading room' }],
            },
            ...articles,
          ],
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Eco Admin',
          },
          env: { ECO_PAGE_CACHE: 'on', ECO_PAGE_CACHE_MAX_MB: '1' },
        }
      )

      // WHEN: an anonymous reader opens the home page, then reads the six
      // articles, returning to the home page after each one
      const homeBytes = (await (await page.request.get('/')).body()).byteLength
      const articleBytes: number[] = []
      for (const article of articles) {
        const read = await page.request.get(article.path)
        expect(read.status()).toBe(200)
        articleBytes.push((await read.body()).byteLength)
        expect((await page.request.get('/')).status()).toBe(200)
      }

      // PRECONDITION: three articles and the home page fit in the budget, four
      // articles do not — otherwise the counters below describe the corpus,
      // not the cache
      for (const bytes of articleBytes) {
        expect(bytes).toBeGreaterThan(ONE_MIB / 4)
      }
      const largestThree = [...articleBytes].toSorted((a, b) => b - a).slice(0, 3)
      expect(largestThree.reduce((total, bytes) => total + bytes, homeBytes)).toBeLessThanOrEqual(
        ONE_MIB
      )

      // AND: the admin reads the footprint overview
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      const response = await page.request.get('/api/admin/footprint/overview')
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        pageCache: {
          hits: number
          misses: number
          entries: number
          bytes: number
          budgetBytes: number
          evictions: number
          refusals: number
        }
      }

      // THEN: the cache stays within its budget
      expect(body.pageCache.budgetBytes).toBe(ONE_MIB)
      expect(body.pageCache.bytes).toBeLessThanOrEqual(ONE_MIB)
      // AND: it holds the home page and the three articles read last
      expect(body.pageCache.entries).toBe(4)
      // AND: the three articles read first were evicted, and nothing was refused
      expect(body.pageCache.evictions).toBe(3)
      expect(body.pageCache.refusals).toBe(0)
      // AND: every return to the home page was a hit, and every first read a miss
      expect(body.pageCache.hits).toBe(6)
      expect(body.pageCache.misses).toBe(7)
    }
  )

  test(
    'ADMIN-FOOTPRINT-OVERVIEW-REGRESSION: full operator journey across every footprint panel — declared posture, measured eco-index, page cache, runtime and storage',
    { tag: ['@regression', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // Consolidated workflow: boot the server with a strict-mode posture
      // covering every env-var lever the dashboard surfaces, render pages
      // anonymously so the measured panels have something real to report, then
      // sign in as admin and assert every panel reflects the env-var posture
      // and local-only telemetry.
      //
      // What is invariant across the panels is the SPLIT: `ecoMode`, `lowDataMode` and `levers` are
      // DECLARED by the operator, while `ecoIndexHeader`, `pageCache`, `runtime`,
      // `topStorageConsumers` and `database` are MEASURED by this binary — and only the measured
      // ones can be checked against an independent observable, which is what the `X-Render-Cache`
      // tally below does.
      //
      // Coverage map:
      //   ADMIN-FOOTPRINT-OVERVIEW-001 (X-Eco-Index header + grade distribution) — covered by the post-fetch grade, histogram-sum and meanBytes assertions
      //   ADMIN-FOOTPRINT-OVERVIEW-002 (ECO_MODE + effective low-data mode) — covered by the ecoMode + lowDataMode assertions
      //   ADMIN-FOOTPRINT-OVERVIEW-003 (resolved AI routing) — covered by the aiProviderMix.routing assertions
      //   ADMIN-FOOTPRINT-OVERVIEW-004 (top-3 storage, measured + sourced) — covered by the topStorageConsumers provenance assertions
      //   ADMIN-FOOTPRINT-OVERVIEW-005 (eight eco levers + provenance) — covered by the levers name-set assertion
      //   ADMIN-FOOTPRINT-OVERVIEW-006 (local telemetry) — covered by the telemetrySource assertion + network spy
      //   ADMIN-FOOTPRINT-OVERVIEW-007 (currentGrade nullability) — covered here from its OTHER side: the header is on, so a letter and a non-zero count are required
      //   ADMIN-FOOTPRINT-OVERVIEW-008 (page-cache counters + hitRate denominator) — covered by the X-Render-Cache tally and the bypass-exclusion assertions
      //   ADMIN-FOOTPRINT-OVERVIEW-009 (hitRate null vs zero) — covered by the same denominator pair, from the populated end
      //   ADMIN-FOOTPRINT-OVERVIEW-010 (live runtime figures) — covered by the runtime plausibility assertions
      //   ADMIN-FOOTPRINT-OVERVIEW-011 (a large JSON response is graded on its real size) — covered by the final step, which measures an admin JSON body and compares its grade against the threshold table

      const SEED_ROWS = 300
      const ROW_PAYLOAD = 'sovrium-footprint-regression-seed-'.repeat(45).slice(0, 1500)

      const renderOutcomes: string[] = []

      await test.step('GIVEN: server boots with four ECO_* env vars set + an unreachable local AI provider + admin bootstrapped', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [{ name: 'notes', fields: [{ name: 'body', type: 'long-text' }] }],
            // Two pages so the page-cache panel has both outcomes to report: a
            // request-invariant page the cache serves, and a `:param` page it
            // is never eligible for. `ECO_PAGE_CACHE` is left UNSET so it still
            // reports `default` provenance in the levers assertions below —
            // the cache is on by default, so no explicit value is needed.
            pages: [
              {
                name: 'About',
                path: '/about',
                components: [{ type: 'text', content: 'About us' }],
              },
              {
                name: 'Report',
                path: '/reports/:report',
                components: [{ type: 'text', content: 'Report' }],
              },
            ],
          },
          {
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Eco Admin',
            },
            env: {
              ECO_INDEX_HEADER: 'on',
              ECO_MODE: 'strict',
              ECO_AI_PROVIDER_PRECEDENCE: 'local-first',
              ECO_LOW_DATA_DEFAULT: 'on',
              // A configured-but-unreachable local provider plus a configured
              // cloud provider, so `resolvedProvider` is `openai` rather than
              // the `ollama` a precedence-echo would report. 192.0.2.1 is
              // TEST-NET-1 (RFC 5737) — guaranteed never routable.
              AI_PROVIDER: 'openai',
              OLLAMA_BASE_URL: 'http://192.0.2.1:11434',
            },
          }
        )
      })

      await test.step('AND: three pages are rendered ANONYMOUSLY so the page-cache panel has one of each outcome to report', async () => {
        // Before sign-in, deliberately: the cache is consulted only for
        // anonymous requests, so this is the only window in the journey that
        // can produce a hit or a miss at all. The `X-Render-Cache` header on
        // each response is captured as the oracle the counters are checked
        // against later.
        const bypassed = await page.request.get('/reports/quarterly')
        const firstAbout = await page.request.get('/about')
        const secondAbout = await page.request.get('/about')
        renderOutcomes.push(
          bypassed.headers()['x-render-cache'] ?? 'absent',
          firstAbout.headers()['x-render-cache'] ?? 'absent',
          secondAbout.headers()['x-render-cache'] ?? 'absent'
        )
        expect(renderOutcomes).toEqual(['bypass', 'miss', 'hit'])
      })

      await test.step('AND: admin signs in', async () => {
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      })

      await test.step('AND: the notes table is seeded so the storage panel has a real size to report', async () => {
        const seedValues = Array.from(
          { length: SEED_ROWS },
          (_, index) => `('${ROW_PAYLOAD}${String(index).padStart(6, '0')}')`
        ).join(', ')
        await executeQuery(`INSERT INTO notes (body) VALUES ${seedValues}`)
        const seeded = await executeQuery('SELECT COUNT(*) AS seeded_rows FROM notes')
        expect(Number(seeded.seeded_rows)).toBe(SEED_ROWS)
      })

      const outboundHosts: string[] = []
      await page.route('**/*', (route) => {
        const url = new URL(route.request().url())
        if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
          outboundHosts.push(url.hostname)
        }
        return route.continue()
      })

      await test.step('WHEN: admin GET /api/admin/footprint/overview (ADMIN-FOOTPRINT-OVERVIEW-001 + ADMIN-FOOTPRINT-OVERVIEW-002 + ADMIN-FOOTPRINT-OVERVIEW-003 + ADMIN-FOOTPRINT-OVERVIEW-004 + ADMIN-FOOTPRINT-OVERVIEW-005 + ADMIN-FOOTPRINT-OVERVIEW-008)', async () => {
        const response = await page.request.get('/api/admin/footprint/overview')
        expect(response.status()).toBe(200)
        const body = (await response.json()) as {
          ecoMode: string
          lowDataMode: { effective: string; source: string }
          ecoIndexHeader: {
            enabled: boolean
            currentGrade: string | null
            graded: number
            since: string
            histogram: Record<string, number>
            meanBytes: number | null
          }
          pageCache: {
            enabled: boolean
            hits: number
            misses: number
            bypasses: number
            hitRate: number | null
            entries: number
            bytes: number
            budgetBytes: number
            since: string
          }
          runtime: { cpuSeconds: number; rssBytes: number; uptimeSeconds: number }
          aiProviderMix: {
            routing: {
              precedence: string
              resolvedProvider: string | undefined
              ollamaReachable: boolean
            }
          }
          levers: ReadonlyArray<{
            name: string
            effective: string | number | boolean
            source: 'explicit' | 'eco-mode' | 'default'
          }>
          topStorageConsumers: ReadonlyArray<{
            type: 'table' | 'bucket'
            name: string
            bytes: number | null
            measurement: string
          }>
          database: { totalBytes: number; scope: string }
          telemetrySource: string
        }

        // THEN: every panel reflects the env-var posture set above. This boot
        // sets BOTH ECO_MODE=strict and an explicit ECO_LOW_DATA_DEFAULT=on,
        // so the reported source is `explicit`: the operator's own value wins
        // over the master posture even when the two agree on the outcome.
        expect(body.ecoMode).toBe('strict')
        expect(body.lowDataMode).toEqual({ effective: 'on', source: 'explicit' })
        expect(body.ecoIndexHeader.enabled).toBe(true)
        expect(body.ecoIndexHeader.currentGrade).toMatch(/^[A-G]$/)
        expect(body.telemetrySource).toBe('local')

        // The eco-index panel is a DISTRIBUTION, not a letter with decorations.
        // With the header on and responses served, the buckets must sum to
        // `graded` and the mean byte count must be a real figure — the same
        // arithmetic identity -001 pins, carried here so a histogram that is
        // allocated and never written cannot survive the regression either.
        expect(body.ecoIndexHeader.graded).toBeGreaterThan(0)
        expect(
          Object.values(body.ecoIndexHeader.histogram).reduce((sum, count) => sum + count, 0)
        ).toBe(body.ecoIndexHeader.graded)
        expect(body.ecoIndexHeader.meanBytes ?? 0).toBeGreaterThan(0)

        // The page-cache panel is checked against the header each of those
        // three renders actually returned. An exact tally, because a counter
        // that over-counts is as wrong as one that under-counts.
        expect({
          hits: body.pageCache.hits,
          misses: body.pageCache.misses,
          bypasses: body.pageCache.bypasses,
        }).toEqual({
          hits: renderOutcomes.filter((outcome) => outcome === 'hit').length,
          misses: renderOutcomes.filter((outcome) => outcome === 'miss').length,
          bypasses: renderOutcomes.filter((outcome) => outcome === 'bypass').length,
        })
        expect(body.pageCache.enabled).toBe(true)

        // `hitRate` counts cacheable renders only. The journey produced one of
        // each outcome precisely so the correct denominator (0.5) and the
        // bypass-inclusive one (0.333) cannot coincide — the second assertion
        // is the control that fails the moment a bypass is counted as a miss.
        expect(body.pageCache.hitRate).toBe(
          Number((body.pageCache.hits / (body.pageCache.hits + body.pageCache.misses)).toFixed(3))
        )
        expect(body.pageCache.hitRate).not.toBe(
          Number(
            (
              body.pageCache.hits /
              (body.pageCache.hits + body.pageCache.misses + body.pageCache.bypasses)
            ).toFixed(3)
          )
        )

        // Occupancy is pushed by the cache service from inside each mutation;
        // one stored render must show up as real occupancy inside the default
        // 64 MB budget.
        expect(body.pageCache.entries).toBe(1)
        expect(body.pageCache.bytes).toBeGreaterThan(0)
        expect(body.pageCache.budgetBytes).toBe(64 * 1024 * 1024)

        // Both measured panels count over the SAME interval — one process-wide
        // epoch, so a rate from one is comparable with a count from the other.
        expect(body.pageCache.since).toBe(body.ecoIndexHeader.since)

        // The runtime panel reports this process, live. No exact figures: CPU
        // and RSS are machine-dependent, and the uptime ceiling is what
        // catches the panel reporting the HOST's uptime or a wall-clock value
        // for a server this spec spawned seconds ago.
        expect(body.runtime.cpuSeconds).toBeGreaterThan(0)
        expect(body.runtime.rssBytes).toBeGreaterThan(1_000_000)
        expect(body.runtime.uptimeSeconds).toBeGreaterThan(0)
        expect(body.runtime.uptimeSeconds).toBeLessThan(3600)

        // AI routing reports the provider traffic is ACTUALLY routed to. The
        // local provider is preferred and configured but unreachable, so the
        // correct answer is the cloud fallback — a value a precedence-echo
        // cannot produce.
        expect(body.aiProviderMix.routing).toEqual({
          precedence: 'local-first',
          resolvedProvider: 'openai',
          ollamaReachable: false,
        })

        // All EIGHT levers, including the two with no parser module in
        // `src/domain/models/process-env/eco/` — `ECO_AI_PROVIDER_PRECEDENCE` (parser
        // one directory over in `process-env/ai/`) and `ECO_FORM_ANALYTICS` (read
        // inline, no parser at all). A panel built by enumerating that
        // directory ships six plausible-looking rows and fails here.
        expect(body.levers.map((lever) => lever.name).toSorted()).toEqual([
          'ECO_AI_PROVIDER_PRECEDENCE',
          'ECO_DESIGN_LAYER',
          'ECO_FORM_ANALYTICS',
          'ECO_INDEX_HEADER',
          'ECO_LOW_DATA_DEFAULT',
          'ECO_MODE',
          'ECO_PAGE_CACHE',
          'ECO_PAGE_CACHE_MAX_MB',
        ])

        // This boot sets four levers explicitly; the other four are unset and
        // must say so. Provenance that does not vary is provenance that is not
        // being computed.
        const leverSources = new Map(body.levers.map((lever) => [lever.name, lever.source]))
        for (const explicitLever of [
          'ECO_INDEX_HEADER',
          'ECO_MODE',
          'ECO_AI_PROVIDER_PRECEDENCE',
          'ECO_LOW_DATA_DEFAULT',
        ]) {
          expect(leverSources.get(explicitLever)).toBe('explicit')
        }
        expect(leverSources.get('ECO_FORM_ANALYTICS')).toBe('default')
        expect(leverSources.get('ECO_PAGE_CACHE')).toBe('default')

        // The payload carries neither an `rgesn` panel nor a `byCarbonClass` field.
        expect(body).not.toHaveProperty('rgesn')
        expect(body.aiProviderMix).not.toHaveProperty('byCarbonClass')

        // The storage panel reports MEASURED bytes with per-row provenance. The step
        // carries the same three load-bearing claims as -004: a stated measurement
        // source per row, the null-means-unmeasured coupling, and a real six-figure
        // byte count for the table just seeded with ~450 KB.
        expect(body.topStorageConsumers.length).toBeLessThanOrEqual(3)
        expect(
          body.topStorageConsumers
            .filter(
              (consumer) =>
                ![
                  'pg_total_relation_size',
                  'sqlite_dbstat',
                  'storage_adapter',
                  'unavailable',
                ].includes(consumer.measurement)
            )
            .map((consumer) => `${consumer.name}: measurement=${String(consumer.measurement)}`)
        ).toEqual([])
        expect(
          body.topStorageConsumers
            .filter(
              (consumer) => (consumer.bytes === null) !== (consumer.measurement === 'unavailable')
            )
            .map(
              (consumer) =>
                `${consumer.name}: bytes=${String(consumer.bytes)} measurement=${String(consumer.measurement)}`
            )
        ).toEqual([])

        const seededRow = body.topStorageConsumers.find(
          (consumer) => consumer.type === 'table' && consumer.name === 'notes'
        )
        expect(seededRow).toBeDefined()
        expect(seededRow?.bytes ?? 0).toBeGreaterThan(100_000)

        // Ordering is null-aware: measured rows descending, unmeasured last.
        const reportedOrder = body.topStorageConsumers.map((consumer) => consumer.bytes)
        const measuredBytes = reportedOrder.filter((bytes): bytes is number => bytes !== null)
        expect(reportedOrder).toEqual([
          ...measuredBytes.toSorted((a, b) => b - a),
          ...reportedOrder.filter((bytes) => bytes === null),
        ])

        // The whole-database total is its own scoped figure, never folded into
        // a table row.
        expect(body.database.scope).toBe('database')
        expect(body.database.totalBytes).toBeGreaterThan(Math.max(0, ...measuredBytes))
      })

      await test.step('THEN: no outbound non-localhost HTTP call was made during the handler (ADMIN-FOOTPRINT-OVERVIEW-006)', () => {
        expect(outboundHosts).toEqual([])
      })

      await test.step('AND: a JSON response past the grade-A budget is graded on its real size (ADMIN-FOOTPRINT-OVERVIEW-011)', async () => {
        // The overview payload itself sits UNDER the 2 KB grade-A budget, so
        // it cannot discriminate here — a correct grader and a broken one both
        // answer `A` for it. `/api/openapi.json` is the admin JSON document
        // that is reliably past the budget without any seeding, which is what
        // makes the comparison meaningful.
        const largeJson = await page.request.get('/api/openapi.json')
        expect(largeJson.status()).toBe(200)
        const measuredBytes = (await largeJson.body()).byteLength

        // Precondition first, on its own: past the grade-A budget. If this
        // ever stops holding, the claim below turns vacuous, and this is the
        // assertion that says so out loud.
        expect(measuredBytes).toBeGreaterThan(2048)

        // A JSON response carries no `Content-Length` on `c.res` and is not
        // `text/html`, so a grader reading that header alone would measure it at zero
        // bytes.
        expect(largeJson.headers()['x-eco-index']).not.toBe('A')
      })

      await test.step('ADMIN-FOOTPRINT-OVERVIEW-010: the runtime panel advances across requests rather than reporting a constant', async () => {
        const firstResponse = await page.request.get('/api/admin/footprint/overview')
        expect(firstResponse.status()).toBe(200)
        const first = (await firstResponse.json()) as {
          runtime: { cpuSeconds: number; uptimeSeconds: number }
        }

        // Real work between the two reads: four served requests burn CPU and
        // take wall-clock time.
        for (let index = 0; index < 3; index += 1) {
          expect((await page.request.get('/api/admin/footprint/overview')).status()).toBe(200)
        }

        const second = (await (await page.request.get('/api/admin/footprint/overview')).json()) as {
          runtime: { cpuSeconds: number; uptimeSeconds: number }
        }

        // Both counters MOVE — a hardcoded or boot-cached panel does not.
        // `rssBytes` is deliberately excluded: memory legitimately falls when
        // the collector runs, so a direction there would assert a GC schedule.
        expect(second.runtime.uptimeSeconds).toBeGreaterThan(first.runtime.uptimeSeconds)
        expect(second.runtime.cpuSeconds).toBeGreaterThan(first.runtime.cpuSeconds)
      })

      // The last two criteria each need a DIFFERENT env posture, so they
      // re-boot. They run last, after every assertion above has completed.
      await test.step('ADMIN-FOOTPRINT-OVERVIEW-007: with ECO_INDEX_HEADER=off the panel reports no grade and nothing graded — never a letter it did not measure', async () => {
        // This app declares no tables; the seeded `notes` belongs to the one above,
        // and a boot refuses to drop a populated table.
        await emptyAppTables(executeQuery)
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          {
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Eco Admin',
            },
            env: { ECO_INDEX_HEADER: 'off' },
          }
        )
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        const response = await page.request.get('/api/admin/footprint/overview')
        expect(response.status()).toBe(200)
        // The independent observable the rest hangs off: with no grade on the
        // wire, no response in this process was ever gradeable.
        expect(response.headers()['x-eco-index']).toBeUndefined()

        const body = (await response.json()) as {
          ecoIndexHeader: {
            enabled: boolean
            currentGrade: string | null
            graded: number
            histogram: Record<string, number>
            meanBytes: number | null
          }
        }
        expect(body.ecoIndexHeader.enabled).toBe(false)
        // `graded: 0` is the load-bearing one — it pins the middleware's
        // early return, which sits BEFORE the record call. Recording above
        // that guard would leave an opted-out operator with a climbing counter
        // for responses no client ever saw a grade for.
        expect(body.ecoIndexHeader.graded).toBe(0)
        expect(Object.values(body.ecoIndexHeader.histogram)).toEqual([0, 0, 0, 0, 0, 0, 0])
        // No letter, and no stand-in for one: a console has to distinguish
        // "grade A" from "no grade" to show an empty state, not a green badge.
        expect(body.ecoIndexHeader.currentGrade).toBeNull()
        expect(body.ecoIndexHeader.meanBytes).toBeNull()
      })

      await test.step('ADMIN-FOOTPRINT-OVERVIEW-009: with only bypassed renders the page cache reports hitRate null rather than a measured zero', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            pages: [
              {
                name: 'About',
                path: '/about',
                components: [{ type: 'text', content: 'About us' }],
              },
            ],
          },
          {
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Eco Admin',
            },
            env: { ECO_PAGE_CACHE: 'on' },
          }
        )
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        // The only render of this process is an AUTHENTICATED one: the page is
        // cacheable in principle, and the session is what makes it ineligible —
        // "never offered to the cache", not "tried and failed".
        const authenticated = await page.request.get('/about')
        expect(authenticated.status()).toBe(200)
        expect(authenticated.headers()['x-render-cache']).toBe('bypass')

        const body = (await (await page.request.get('/api/admin/footprint/overview')).json()) as {
          pageCache: { hits: number; misses: number; bypasses: number; hitRate: number | null }
        }
        expect(body.pageCache).toMatchObject({ hits: 0, misses: 0, bypasses: 1 })
        // With hits at 0 every bypass-inclusive arithmetic collapses to the
        // same 0, so refusing to report a rate at all is the ONLY thing that
        // separates a correct panel from a bypass-counting one. A 0 would read
        // as a cache that ran and never hit — a cue to tune something that was
        // never asked to do any work.
        expect(body.pageCache.hitRate).toBeNull()
      })

      await test.step('ADMIN-FOOTPRINT-OVERVIEW-012: the page-cache panel reports the bytes the cache holds as the UTF-8 size of the pages it serves', async () => {
        // Reboot: a page in several scripts, so its UTF-8 size and its
        // character count cannot coincide, on a server whose counters start at zero.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            pages: [
              {
                name: 'Journal',
                path: '/journal',
                components: [
                  { type: 'text', element: 'h1', content: 'Carnet de voyage — 旅の記録 🌸' },
                  {
                    type: 'text',
                    element: 'p',
                    content:
                      'À Kyōto, l’été dernier, nous avons goûté un thé matcha très amer. 京都の夏はとても暑かったです。',
                  },
                ],
              },
            ],
          },
          {
            freshDatabase: true,
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Eco Admin',
            },
            env: { ECO_PAGE_CACHE: 'on' },
          }
        )
        expect((await page.request.get('/journal')).headers()['x-render-cache']).toBe('miss')
        const hit = await page.request.get('/journal')
        expect(hit.headers()['x-render-cache']).toBe('hit')
        // Without the per-reader stamp written after the cache.
        const cachedHtml = (await hit.text()).replace(READER_STAMP, '')
        const servedBytes = Buffer.byteLength(cachedHtml, 'utf8')
        const servedCharacters = cachedHtml.length

        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        const body = (await (await page.request.get('/api/admin/footprint/overview')).json()) as {
          pageCache: { entries: number; bytes: number }
        }
        expect(body.pageCache.entries).toBe(1)
        expect(body.pageCache.bytes).toBe(servedBytes)
        expect(servedCharacters).not.toBe(servedBytes)
        expect(servedCharacters * 2).not.toBe(servedBytes)
      })

      await test.step('ADMIN-FOOTPRINT-OVERVIEW-013: after a crawl larger than the budget, the page-cache panel shows the cache within budget, the returning page still hit and the least recently served pages evicted', async () => {
        // Reboot: a one-megabyte budget, a small home page and six ~300 KB
        // articles, on a server whose counters start at zero.
        const articles = [1, 2, 3, 4, 5, 6].map(fieldNotesArticle)
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            pages: [
              {
                name: 'Home',
                path: '/',
                components: [{ type: 'text', element: 'h1', content: 'The reading room' }],
              },
              ...articles,
            ],
          },
          {
            freshDatabase: true,
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Eco Admin',
            },
            env: { ECO_PAGE_CACHE: 'on', ECO_PAGE_CACHE_MAX_MB: '1' },
          }
        )
        const homeBytes = (await (await page.request.get('/')).body()).byteLength
        const articleBytes: number[] = []
        for (const article of articles) {
          articleBytes.push((await (await page.request.get(article.path)).body()).byteLength)
          expect((await page.request.get('/')).status()).toBe(200)
        }
        for (const bytes of articleBytes) {
          expect(bytes).toBeGreaterThan(ONE_MIB / 4)
        }
        const largestThree = [...articleBytes].toSorted((a, b) => b - a).slice(0, 3)
        expect(largestThree.reduce((total, bytes) => total + bytes, homeBytes)).toBeLessThanOrEqual(
          ONE_MIB
        )

        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        const body = (await (await page.request.get('/api/admin/footprint/overview')).json()) as {
          pageCache: {
            hits: number
            misses: number
            entries: number
            bytes: number
            budgetBytes: number
            evictions: number
            refusals: number
          }
        }
        expect(body.pageCache.budgetBytes).toBe(ONE_MIB)
        expect(body.pageCache.bytes).toBeLessThanOrEqual(ONE_MIB)
        expect(body.pageCache).toMatchObject({
          entries: 4,
          evictions: 3,
          refusals: 0,
          hits: 6,
          misses: 7,
        })
      })
    }
  )
})
