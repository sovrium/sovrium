/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import { getColumnCount } from '@/specs/fixtures/catalog-helpers'
import type { DatabaseDialect, ExecuteQueryFn } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E specs for SQL-injection containment on the record-API VALUE path.
 *
 * Source story: docs/user-stories/as-developer/security/sql-injection-record-api.md
 *
 * Payloads are submitted THROUGH the HTTP API, on every value path the API exposes.
 *
 * SCOPE — VALUES, NOT IDENTIFIERS
 * Identifier-path injection (a filter FIELD becoming a SQL identifier) is held by
 * `specs/automations/actions/record/filter-fields.spec.ts`. This file holds the VALUE path: record
 * bodies on create and update, filter operands, the `?q=` search term, and the `sort` parameter.
 *
 * WHAT THE IMPLEMENTATION DOES
 * ------------------------------------------------------------------------
 *   * Scalars on create/update are BOUND —
 *     `mutation-helpers/column-value-encoding.ts:77` returns `sql`${value}``,
 *     and the INSERT is assembled at `create-record-helpers.ts:153`, the SET
 *     clause at `update-helpers.ts:56-60`.
 *   * Arrays and objects are bound too, through `bindJsonb`
 *     (`sql/sql-utils.ts:43-47`) and `bindTextArray` (`sql/sql-utils.ts:61-67`).
 *     The binders cast (`$1::text::jsonb`, and `$1::text[]` over a `sql.param` array). `-003` holds
 *     this path.
 *   * Filter operands are bound (`filter-operators.ts:320`, and per-element for
 *     `IN` at `:276-281`).
 *   * `?q=` desugars into a `contains` filter over server-derived columns
 *     (`list-records-search.ts:108-118`) and binds the whole `%term%` pattern
 *     (`filter-operators.ts:221-228`). It is `LIKE`, not `to_tsquery`.
 *   * `sort` is the one LIST-path value that becomes SQL text —
 *     `aggregation-helpers.ts:316-337` interpolates `"${field}"` into
 *     `sql.raw`, gated by a schema-membership allowlist at the route
 *     (`tables/sort-validation.ts:82-137`) and a `^[a-z_][a-z0-9_]*$`
 *     regex. `-006` pins that the gate holds.
 *
 * WHY EVERY TEST RUNS ON BOTH DIALECTS
 * ------------------------------------
 * This is a deliberate deviation from `dialect-parameterize.ts`'s "wrap only
 * @regression" default, on the same grounds as the filter-fields specs, and
 * here the justification is unusually concrete: the JSON and array path emits
 * DIFFERENT SQL TEXT per engine. `bindJsonb` produces `$1::text::jsonb` on
 * Postgres and a plain bound `?` holding the JSON text on SQLite
 * (`sql-utils.ts:43-47`); `bindTextArray` produces `$1::text[]` on Postgres and
 * a bound `?` holding a JSON array string on SQLite (`:61-67`); and array-column
 * introspection is SKIPPED entirely on SQLite (`column-value-encoding.ts:128`),
 * so every array value there takes the JSON branch instead. A Postgres-only run
 * would leave the zero-config DEFAULT engine unchecked on the value path whose casts and encoding
 * differ the most between the two.
 *
 * The filter path adds a second reason: SQLite resolves an unknown
 * double-quoted identifier to a string LITERAL rather than erroring, which
 * turns a predicate into a tautology matching every row. That is why each
 * filter assertion below carries a NEGATIVE control alongside its positive
 * one — see `-004`.
 *
 * FALSIFIABILITY
 * --------------
 * "The table still exists" is a weak oracle on its own: it holds trivially
 * against a build that rejected the write, dropped the field, or 500-ed. Every
 * test therefore pairs it with a VERBATIM round-trip assertion — the payload
 * must come back byte-identical. That pair is what distinguishes "the payload
 * was safely bound" from "the payload was mangled", and a value that comes
 * back altered is itself a defect worth failing on, since something is
 * string-munging user input.
 */

/**
 * Payloads that terminate a string literal and splice in new SQL. Each one is
 * submitted RAW over HTTP — nothing in this file hand-escapes anything.
 */
const PAYLOADS = {
  /** The canonical statement-splice. */
  drop: "'; DROP TABLE messages; --",
  /** Predicate tautology — the shape that turns a filter into "match all". */
  tautology: "' OR '1'='1",
  /** Column-count probe, the usual first step of a UNION-based read. */
  union: "' UNION SELECT NULL, NULL, NULL --",
  /** Closes a parenthesised VALUES list before splicing. */
  terminator: "x'); DROP TABLE messages; --",
  /** Comment-splice that truncates the rest of a predicate. */
  comment: "admin'--",
  /**
   * Aimed at the text-array path (`bindTextArray`): an apostrophe, the end of the cast and of the
   * statement, then a DROP, all inside one element.
   */
  arrayBreakout: "a']::text[]); DROP TABLE messages; --",
  /**
   * Aimed at the JSON path (`bindJsonb`): an apostrophe and a cast, then a second statement.
   * `JSON.stringify` leaves the apostrophe untouched, so the value reaches the driver as typed.
   */
  jsonBreakout: "b'}'::jsonb); DROP TABLE messages; --",
} as const

/** Every payload, as one flat list, for the round-trip sweeps. */
const ALL_PAYLOADS = Object.values(PAYLOADS)

/**
 * The app under test. `title`/`body`/`notes` exercise the BOUND scalar branch;
 * `payload` (jsonb) and `tags` (text[]) exercise the cast binders.
 */
const messagesApp = {
  name: 'sqli-record-api',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'messages',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'body', type: 'long-text' as const },
        { id: 3, name: 'notes', type: 'rich-text' as const },
        { id: 4, name: 'payload', type: 'json' as const },
        { id: 5, name: 'tags', type: 'array' as const, itemType: 'text' as const },
      ],
    },
  ],
}

/** Column count of an intact `messages` table — the survival oracle's target. */
const MESSAGES_COLUMN_COUNT_MIN = 6

/**
 * Assert the table was not dropped, truncated or otherwise restructured.
 *
 * `getColumnCount` answers 0 for a table that does not exist on BOTH dialects
 * (`pragma_table_info` returns no rows; `information_schema.columns` counts
 * none), so it doubles as an existence check. Asserting a FLOOR on the column
 * count rather than mere existence also catches a payload that dropped a
 * column rather than the whole table.
 */
const expectTableIntact = async (
  executeQuery: ExecuteQueryFn,
  dialect: DatabaseDialect,
  expectedRowCount: number
): Promise<void> => {
  const columns = await getColumnCount(executeQuery, dialect, 'messages')
  expect(columns).toBeGreaterThanOrEqual(MESSAGES_COLUMN_COUNT_MIN)

  // An exact row count, never a floor: a spliced `DELETE`/`TRUNCATE` leaves the
  // table standing with its columns intact, and only the count reveals it.
  const rows = await executeQuery('SELECT COUNT(*) AS count FROM messages')
  expect(Number(rows.rows[0].count)).toBe(expectedRowCount)
}

/** Create one record through the HTTP API and return its id. */
const createRecord = async (
  request: APIRequestContext,
  fields: Record<string, unknown>
): Promise<number> => {
  const response = await request.post('/api/tables/messages/records', { data: { fields } })
  expect(response.status()).toBe(201)
  const body = await response.json()
  return body.id as number
}

/** Read one record's fields back through the HTTP API. */
const readRecord = async (
  request: APIRequestContext,
  id: number
): Promise<Record<string, unknown>> => {
  const response = await request.get(`/api/tables/messages/records/${id}`)
  expect(response.status()).toBe(200)
  const body = await response.json()
  return body.fields as Record<string, unknown>
}

/** Apply one `{field, operator, value}` leaf and project the titles it matched. */
const filterTitles = async (
  request: APIRequestContext,
  field: string,
  operator: string,
  value: unknown
): Promise<readonly string[]> => {
  const filter = JSON.stringify({ and: [{ field, operator, value }] })
  const response = await request.get(
    `/api/tables/messages/records?filter=${encodeURIComponent(filter)}`
  )
  expect(response.status()).toBe(200)
  const body = await response.json()
  return body.records.map((r: { fields: { title: string } }) => r.fields.title)
}

eachDialect('US-SECURITY-SQL-INJECTION-RECORD-API', (dialect: DatabaseDialect) => {
  test(
    'API-SECURITY-SQLI-001: a statement-splice payload submitted as a text field value is stored verbatim and executes nothing',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: an app with the three scalar text carriers
      await startServerWithSchema(messagesApp as never, { databaseEngine: dialect })
      await createAuthenticatedAdmin()

      // WHEN: each payload is POSTed RAW through the records API — nothing here
      // escapes anything, which is the whole point.
      const ids: number[] = []
      for (const payload of ALL_PAYLOADS) {
        ids.push(
          await createRecord(request, {
            title: payload,
            body: `body ${payload}`,
            // Angle brackets are deliberately absent: `rich-text` is the ONE
            // field type the write path sanitises (`record-rules.ts:107-127`),
            // so markup would legitimately not round-trip. SQL metacharacters
            // are untouched by that sanitiser, so they must survive intact.
            notes: `notes ${payload}`,
          })
        )
      }

      // THEN: every value comes back BYTE-IDENTICAL. This is the load-bearing
      // half — "the table survived" alone would also hold if the write had been
      // rejected outright or the field silently dropped.
      for (const [index, payload] of ALL_PAYLOADS.entries()) {
        const fields = await readRecord(request, ids[index]!)
        expect(fields.title).toBe(payload)
        expect(fields.body).toBe(`body ${payload}`)
        expect(fields.notes).toBe(`notes ${payload}`)
      }

      // AND: nothing was executed — the table stands, with every row.
      await expectTableIntact(executeQuery, dialect, ALL_PAYLOADS.length)
    }
  )

  test(
    'API-SECURITY-SQLI-002: the same payload submitted through a record UPDATE reaches the SET clause without splicing',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: one benign row. UPDATE builds its SQL through a DIFFERENT
      // assembler from CREATE (`update-helpers.ts:56-60` vs
      // `create-record-helpers.ts:76-85`), so create-path coverage says nothing
      // about it.
      await startServerWithSchema(messagesApp as never, { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      const id = await createRecord(request, { title: 'benign', body: 'benign' })

      // WHEN: each payload is PATCHed onto that row in turn
      for (const payload of ALL_PAYLOADS) {
        const response = await request.patch(`/api/tables/messages/records/${id}`, {
          data: { fields: { title: payload, body: `body ${payload}` } },
        })
        expect(response.status()).toBe(200)

        // THEN: the value round-trips verbatim on every iteration
        const fields = await readRecord(request, id)
        expect(fields.title).toBe(payload)
        expect(fields.body).toBe(`body ${payload}`)
      }

      // AND: the single row is still a single row — a spliced statement in a
      // SET clause is exactly how a one-row UPDATE becomes an all-rows one.
      await expectTableIntact(executeQuery, dialect, 1)
    }
  )

  test(
    'API-SECURITY-SQLI-003: a payload inside a JSON object or a text-array element is bound as data and stored verbatim',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the two carriers whose values travel through the cast binders.
      //
      // `bindJsonb` and `bindTextArray` hand the value to the driver as ONE placeholder, cast to
      // `jsonb` or `text[]` on Postgres, so the payloads below must land as data.
      await startServerWithSchema(messagesApp as never, { databaseEngine: dialect })
      await createAuthenticatedAdmin()

      // WHEN: payloads are nested at several depths inside a JSON object, and
      // placed as text-array elements. Depth matters: a naive escaper applied
      // to the top-level string only would miss the nested ones.
      const jsonValue = {
        note: PAYLOADS.jsonBreakout,
        nested: { deeper: PAYLOADS.drop, list: [PAYLOADS.terminator] },
        'key-with-quote': PAYLOADS.comment,
      }
      const tagsValue = [PAYLOADS.arrayBreakout, PAYLOADS.drop, PAYLOADS.tautology, "plain'quote"]

      const id = await createRecord(request, {
        title: 'inlined-literal carriers',
        payload: jsonValue,
        tags: tagsValue,
      })

      // THEN: both structures round-trip verbatim, nesting included
      const fields = await readRecord(request, id)
      expect(fields.payload).toEqual(jsonValue)
      expect(fields.tags).toEqual(tagsValue)

      // AND: the array came back an ARRAY, not a JSON string — the assertion
      // that keeps this honest on SQLite, where the array takes the jsonb
      // branch and a serialisation bug would otherwise pass unnoticed.
      expect(Array.isArray(fields.tags)).toBe(true)

      // AND: nothing was spliced
      await expectTableIntact(executeQuery, dialect, 1)

      // AND: the same payloads survive an UPDATE through the identical encoder
      const swapped = { replaced: PAYLOADS.union, at: [PAYLOADS.jsonBreakout] }
      const update = await request.patch(`/api/tables/messages/records/${id}`, {
        data: { fields: { payload: swapped, tags: [PAYLOADS.jsonBreakout] } },
      })
      expect(update.status()).toBe(200)
      const after = await readRecord(request, id)
      expect(after.payload).toEqual(swapped)
      expect(after.tags).toEqual([PAYLOADS.jsonBreakout])
      await expectTableIntact(executeQuery, dialect, 1)
    }
  )

  test(
    'API-SECURITY-SQLI-004: a filter operand is bound, matching the payload literally rather than becoming a predicate',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: three rows, exactly ONE of which literally holds the tautology
      // payload as its title.
      await startServerWithSchema(messagesApp as never, { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      await createRecord(request, { title: 'alpha' })
      await createRecord(request, { title: PAYLOADS.tautology })
      await createRecord(request, { title: 'omega' })

      // WHEN: the payload is sent as a filter OPERAND
      const matched = await filterTitles(request, 'title', 'equals', PAYLOADS.tautology)

      // THEN: it matched the one row that literally contains it — a POSITIVE
      // control. Without it, "the filter did not match everything" would also
      // hold against a filter that matched nothing, or that 500-ed into an
      // empty list.
      expect(matched).toEqual([PAYLOADS.tautology])

      // AND: a NEGATIVE control. `' OR '1'='1` spliced into the predicate would
      // return all three rows; a value present in no row must return none.
      // This pair is what proves the predicate is neither a tautology nor a
      // contradiction — the exact failure SQLite produces when an operand is
      // mishandled, since it resolves an unknown quoted name to a string
      // literal instead of erroring.
      const unmatched = await filterTitles(request, 'title', 'equals', PAYLOADS.drop)
      expect(unmatched).toEqual([])

      // AND: the same holds for the pattern operators, whose operand is
      // concatenated into a `%…%` LIKE pattern before being bound
      const contains = await filterTitles(request, 'title', 'contains', "OR '1'='1")
      expect(contains).toEqual([PAYLOADS.tautology])

      // AND: an `in` list binds every element individually
      const inList = await filterTitles(request, 'title', 'in', ['alpha', PAYLOADS.union])
      expect(inList).toEqual(['alpha'])

      await expectTableIntact(executeQuery, dialect, 3)
    }
  )

  test(
    'API-SECURITY-SQLI-005: a ?q= search term is bound as a literal pattern, with its wildcards inert',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: rows that separate "matched literally" from "matched as a
      // wildcard". `100%` and `a_b` exist as literal titles; `axb` exists only
      // to be matched by `a_b` IF the underscore were live.
      await startServerWithSchema(messagesApp as never, { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      await createRecord(request, { title: 'discount 100% off' })
      await createRecord(request, { title: 'a_b literal' })
      await createRecord(request, { title: 'axb wildcard bait' })
      await createRecord(request, { title: PAYLOADS.drop })

      const search = async (term: string): Promise<readonly string[]> => {
        const response = await request.get(
          `/api/tables/messages/records?q=${encodeURIComponent(term)}`
        )
        expect(response.status()).toBe(200)
        const body = await response.json()
        return body.records.map((r: { fields: { title: string } }) => r.fields.title)
      }

      // WHEN/THEN: a quote-bearing payload searches as ordinary text. The
      // positive control is that it FINDS its row — "no 500" alone would pass
      // against a search that silently returned nothing.
      expect(await search(PAYLOADS.drop)).toEqual([PAYLOADS.drop])

      // AND: `%` is inert. If the term were spliced into the pattern, `100%`
      // would match every title; bound-and-escaped, it matches only its own.
      expect(await search('100%')).toEqual(['discount 100% off'])

      // AND: `_` is inert — it must NOT match the `axb` bait planted for it.
      const underscore = await search('a_b')
      expect(underscore).toEqual(['a_b literal'])

      // AND: a bare `%` — the maximal wildcard — matches ONLY the row that
      // contains a literal percent sign, not all four. Spliced into the pattern
      // it would become `%%%`, which matches every row; escaped and bound it
      // becomes `%\%%`, which matches exactly one. The four-row fixture is what
      // makes the two outcomes distinguishable.
      expect(await search('%')).toEqual(['discount 100% off'])

      await expectTableIntact(executeQuery, dialect, 4)
    }
  )

  test(
    'API-SECURITY-SQLI-006: an injected sort field is refused by the allowlist rather than reaching the ORDER BY clause',
    { tag: ['@spec', '@domain:security'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: two rows to order. `sort` is the one LIST-path value that becomes
      // SQL TEXT rather than a parameter. It is gated by a schema-membership allowlist at the route
      // and a `^[a-z_][a-z0-9_]*$` regex, and this test pins that gate.
      await startServerWithSchema(messagesApp as never, { databaseEngine: dialect })
      await createAuthenticatedAdmin()
      await createRecord(request, { title: 'alpha' })
      await createRecord(request, { title: 'omega' })

      // POSITIVE CONTROL FIRST: a legitimate sort works. Without it, every
      // assertion below would also hold against a build where sorting was
      // removed entirely, or where the route 400-ed on all input.
      const sorted = await request.get('/api/tables/messages/records?sort=title:desc')
      expect(sorted.status()).toBe(200)
      const sortedBody = await sorted.json()
      expect(sortedBody.records.map((r: { fields: { title: string } }) => r.fields.title)).toEqual([
        'omega',
        'alpha',
      ])

      // WHEN/THEN: each injected sort field is REFUSED rather than executed.
      // A 4xx is the contract here — the field never reaches the interpolation.
      for (const injected of [
        'title"; DROP TABLE messages; --',
        'title) ; DROP TABLE messages; --',
        '(SELECT 1)',
        'no_such_column',
      ]) {
        const response = await request.get(
          `/api/tables/messages/records?sort=${encodeURIComponent(injected)}:asc`
        )
        // 400 = rejected by the schema-membership allowlist; 404 = the
        // anti-enumeration answer for a field the caller may not read. Both are
        // refusals; a 200 would mean the string reached ORDER BY.
        expect([400, 404]).toContain(response.status())
      }

      // AND: nothing was executed
      await expectTableIntact(executeQuery, dialect, 2)
    }
  )
})

// ============================================================================
// REGRESSION (@regression)
// ============================================================================
eachDialect('API-SECURITY-SQLI-REGRESSION', (dialect: DatabaseDialect) => {
  test(
    'API-SECURITY-SQLI-REGRESSION: an attacker submitting statement-splice payloads through every record-API value path stores text and executes nothing',
    { tag: ['@regression', '@domain:security'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      await startServerWithSchema(messagesApp as never, { databaseEngine: dialect })
      await createAuthenticatedAdmin()

      let expectedRows = 0

      await test.step('API-SECURITY-SQLI-001: a statement-splice payload in a text field is stored verbatim', async () => {
        const id = await createRecord(request, {
          title: PAYLOADS.drop,
          body: `body ${PAYLOADS.terminator}`,
          notes: `notes ${PAYLOADS.comment}`,
        })
        expectedRows += 1
        const fields = await readRecord(request, id)
        expect(fields.title).toBe(PAYLOADS.drop)
        expect(fields.body).toBe(`body ${PAYLOADS.terminator}`)
        expect(fields.notes).toBe(`notes ${PAYLOADS.comment}`)
        await expectTableIntact(executeQuery, dialect, expectedRows)
      })

      await test.step('API-SECURITY-SQLI-002: the same payload through a record UPDATE reaches the SET clause without splicing', async () => {
        const id = await createRecord(request, { title: 'benign' })
        expectedRows += 1
        const update = await request.patch(`/api/tables/messages/records/${id}`, {
          data: { fields: { title: PAYLOADS.union, body: PAYLOADS.tautology } },
        })
        expect(update.status()).toBe(200)
        const fields = await readRecord(request, id)
        expect(fields.title).toBe(PAYLOADS.union)
        expect(fields.body).toBe(PAYLOADS.tautology)
        await expectTableIntact(executeQuery, dialect, expectedRows)
      })

      await test.step('API-SECURITY-SQLI-003: a payload inside a JSON object or a text-array element is bound as data and stored verbatim', async () => {
        // The values that travel through the cast binders — see the @spec test.
        const jsonValue = { note: PAYLOADS.jsonBreakout, nested: { deeper: PAYLOADS.drop } }
        const tagsValue = [PAYLOADS.arrayBreakout, "plain'quote"]
        const id = await createRecord(request, {
          title: 'inlined',
          payload: jsonValue,
          tags: tagsValue,
        })
        expectedRows += 1
        const fields = await readRecord(request, id)
        expect(fields.payload).toEqual(jsonValue)
        expect(fields.tags).toEqual(tagsValue)
        expect(Array.isArray(fields.tags)).toBe(true)
        await expectTableIntact(executeQuery, dialect, expectedRows)
      })

      await test.step('API-SECURITY-SQLI-004: a filter operand is bound, matching literally rather than becoming a predicate', async () => {
        await createRecord(request, { title: PAYLOADS.tautology })
        expectedRows += 1
        // Positive control paired with a negative one: the predicate is neither
        // a tautology nor a contradiction.
        expect(await filterTitles(request, 'title', 'equals', PAYLOADS.tautology)).toEqual([
          PAYLOADS.tautology,
        ])
        expect(await filterTitles(request, 'title', 'equals', 'no row holds this value')).toEqual(
          []
        )
        await expectTableIntact(executeQuery, dialect, expectedRows)
      })

      await test.step('API-SECURITY-SQLI-005: a ?q= search term is bound as a literal pattern with its wildcards inert', async () => {
        await createRecord(request, { title: 'discount 100% off' })
        expectedRows += 1
        const search = async (term: string): Promise<readonly string[]> => {
          const response = await request.get(
            `/api/tables/messages/records?q=${encodeURIComponent(term)}`
          )
          expect(response.status()).toBe(200)
          const body = await response.json()
          return body.records.map((r: { fields: { title: string } }) => r.fields.title)
        }
        // Positive: finds its own row. Control: the maximal wildcard matches
        // ONLY the row holding a literal percent sign — spliced into the
        // pattern it would match every row instead.
        expect(await search('100%')).toEqual(['discount 100% off'])
        expect(await search('%')).toEqual(['discount 100% off'])
        await expectTableIntact(executeQuery, dialect, expectedRows)
      })

      await test.step('API-SECURITY-SQLI-006: an injected sort field is refused rather than reaching the ORDER BY clause', async () => {
        // Positive control: a legitimate sort still works.
        const ok = await request.get('/api/tables/messages/records?sort=title:asc')
        expect(ok.status()).toBe(200)

        const injected = await request.get(
          `/api/tables/messages/records?sort=${encodeURIComponent('title"; DROP TABLE messages; --')}:asc`
        )
        expect([400, 404]).toContain(injected.status())
        await expectTableIntact(executeQuery, dialect, expectedRows)
      })
    }
  )
})
