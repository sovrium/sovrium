/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * E2E Tests for the function catalogue of a table's formula field
 *
 * Source: src/domain/models/app/tables/fields/field-types/advanced/formula-field.ts
 *
 * One criterion per family of the catalogue, each computed on PostgreSQL and
 * on SQLite with the same values: the functions the formula references of
 * Airtable, Baserow, Jotform Tables, Zapier Tables and Notion list, under
 * their own spellings.
 */

test.use({ serverMode: 'inprocess' })

/** PostgreSQL in this worker, SQLite in a spawned server (the worker never binds SQLite). */
const ENGINE_BOOTS = [
  { databaseEngine: 'postgres' as const },
  { databaseEngine: 'sqlite' as const, mode: 'spawn' as const },
] as const

const OPEN = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

type ApiRequest = {
  readonly get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  readonly post: (
    url: string,
    options: { data: unknown }
  ) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  readonly patch: (
    url: string,
    options: { data: unknown }
  ) => Promise<{ status: () => number; json: () => Promise<unknown> }>
}

/** Create one record through the records API and return its id. */
const createRecord = async (
  request: ApiRequest,
  table: string,
  data: Readonly<Record<string, unknown>>
): Promise<number> => {
  const response = await request.post(`/api/tables/${table}/records`, { data })
  expect(response.status(), JSON.stringify(data)).toBe(201)
  const body = (await response.json()) as { readonly id: number | string }
  return Number(body.id)
}

/** The record's fields, read by id through the records API. */
const recordFields = async (
  request: ApiRequest,
  table: string,
  id: number
): Promise<Readonly<Record<string, unknown>>> => {
  const response = await request.get(`/api/tables/${table}/records/${id}`)
  expect(response.status()).toBe(200)
  const body = (await response.json()) as { readonly fields: Readonly<Record<string, unknown>> }
  return body.fields
}

/** A number as the API answers it (decimals may arrive as text), blank as null. */
const numberOf = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value)

/** A formula field. */
const formula = (id: number, name: string, text: string, resultType: string) => ({
  id,
  name,
  type: 'formula' as const,
  formula: text,
  resultType,
})

/**
 * Boot `fields` as table `table` on each engine, record `row`, and hand the
 * named results to `check`, blanks as null, with the engine's name.
 */
const onBothEngines = async (
  fixtures: {
    readonly startServerWithSchema: (app: never, options: never) => Promise<unknown>
    readonly request: ApiRequest
    readonly table: string
  },
  fields: readonly Readonly<Record<string, unknown>>[],
  row: Readonly<Record<string, unknown>>,
  check: (computed: Readonly<Record<string, unknown>>, engine: string) => void
): Promise<void> => {
  const { table } = fixtures
  const read = fields.filter((field) => field.type === 'formula').map((field) => String(field.name))
  for (const boot of ENGINE_BOOTS) {
    await fixtures.startServerWithSchema(
      {
        name: `${table}-desk`,
        tables: [{ id: 1, name: table, fields, permissions: OPEN }],
      } as never,
      { ...boot, freshDatabase: true } as never
    )
    const fieldsRead = await recordFields(
      fixtures.request,
      table,
      await createRecord(fixtures.request, table, row)
    )
    check(
      Object.fromEntries(read.map((name) => [name, fieldsRead[name] ?? null])),
      boot.databaseEngine
    )
  }
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-FORMULA-CATALOGUE: The function catalogue of a table formula', () => {
  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-247: the text functions of Airtable and Jotform compute the same on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an article table building labels with CONCATENATE, FIND,
      // SEARCH, MID, LEN, REPT, SUBSTITUTE, the four-argument REPLACE, T,
      // ENCODE_URL_COMPONENT, TEXTJOIN and LEFT with its default length
      const fields = [
        { id: 1, name: 'title', type: 'single-line-text' },
        { id: 2, name: 'author', type: 'single-line-text' },
        { id: 3, name: 'words', type: 'integer' },
        formula(4, 'byline', 'CONCATENATE(title, " - ", author)', 'string'),
        formula(5, 'found', 'FIND("Brown", title)', 'integer'),
        formula(6, 'found_case', 'FIND("brown", title)', 'integer'),
        formula(7, 'searched', 'SEARCH("brown", title)', 'integer'),
        formula(8, 'searched_none', 'SEARCH("zebra", title)', 'integer'),
        formula(9, 'middle', 'MID(title, 5, 5)', 'string'),
        formula(10, 'title_length', 'LEN(title)', 'integer'),
        formula(11, 'rule', 'REPT("ab", 3)', 'string'),
        formula(12, 'zeroed', 'SUBSTITUTE(title, "o", "0")', 'string'),
        formula(13, 'second_zeroed', 'SUBSTITUTE(title, "o", "0", 2)', 'string'),
        formula(14, 'slowed', 'REPLACE(title, 5, 5, "Slow")', 'string'),
        formula(15, 'text_only', 'T(words) & "|" & T(author)', 'string'),
        formula(16, 'encoded', 'ENCODE_URL_COMPONENT(title & "?")', 'string'),
        formula(17, 'joined', 'TEXTJOIN("-", TRUE, author, "", "2026")', 'string'),
        formula(18, 'initial', 'LEFT(author)', 'string'),
      ]

      // WHEN: the record below is written through the API on each engine

      await onBothEngines(
        { startServerWithSchema, request, table: 'articles' },
        fields,
        { title: 'The Quick Brown Fox', author: 'Ana Lima', words: 950 },
        // THEN: every engine gives the spreadsheet's answer
        (computed, engine) =>
          expect(
            {
              ...computed,
              found: numberOf(computed.found),
              found_case: numberOf(computed.found_case),
              searched: numberOf(computed.searched),
              searched_none: numberOf(computed.searched_none),
              title_length: numberOf(computed.title_length),
            },
            engine
          ).toEqual({
            byline: 'The Quick Brown Fox - Ana Lima',
            found: 11,
            found_case: 0,
            searched: 11,
            searched_none: null,
            middle: 'Quick',
            title_length: 19,
            rule: 'ababab',
            zeroed: 'The Quick Br0wn F0x',
            second_zeroed: 'The Quick Brown F0x',
            slowed: 'The Slow Brown Fox',
            text_only: '|Ana Lima',
            encoded: 'The%20Quick%20Brown%20Fox%3F',
            joined: 'Ana Lima-2026',
            initial: 'A',
          })
      )
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-248: the text functions of Notion, Baserow and Zapier compute the same on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a product table using contains, ICONTAINS, padStart, padEnd,
      // REVERSE, SPLIT_PART, SPLIT, Notion's 0-based substring, replaceAll,
      // TOTEXT, format, ENCODE_URI and TEXT with a number format
      const fields = [
        { id: 1, name: 'phrase', type: 'single-line-text' },
        { id: 2, name: 'code', type: 'single-line-text' },
        { id: 3, name: 'colours', type: 'single-line-text' },
        { id: 4, name: 'price', type: 'decimal' },
        formula(5, 'has_creme', 'contains(phrase, "Crème")', 'boolean'),
        formula(6, 'has_cafe', 'ICONTAINS(phrase, "CAFÉ")', 'boolean'),
        formula(7, 'padded', 'padStart(code, 6, "0")', 'string'),
        formula(8, 'starred', 'padEnd(code, 4, "*")', 'string'),
        formula(9, 'backwards', 'REVERSE(code)', 'string'),
        formula(10, 'third', 'SPLIT_PART(colours, ",", 3)', 'string'),
        formula(11, 'listed', 'ARRAYJOIN(SPLIT(colours), " | ")', 'string'),
        formula(12, 'head', 'substring(phrase, 0, 4)', 'string'),
        formula(13, 'plain_e', 'replaceAll(phrase, "é", "e")', 'string'),
        formula(14, 'as_text', 'TOTEXT(price) & "/" & format(price > 3)', 'string'),
        formula(15, 'uri', 'ENCODE_URI("menu du jour/" & code)', 'string'),
        formula(16, 'price_label', 'TEXT(price, "0.00")', 'string'),
      ]

      // WHEN: the record below is written through the API on each engine

      await onBothEngines(
        { startServerWithSchema, request, table: 'products' },
        fields,
        { phrase: 'Café Crème', code: '42', colours: 'red,green,blue', price: 3.5 },
        // THEN: every engine gives the tools' answer
        (computed, engine) =>
          expect(computed, engine).toEqual({
            has_creme: true,
            has_cafe: true,
            padded: '000042',
            starred: '42**',
            backwards: '24',
            third: 'blue',
            listed: 'red | green | blue',
            head: 'Café',
            plain_e: 'Cafe Crème',
            as_text: '3.5/true',
            uri: 'menu%20du%20jour/42',
            price_label: '3.50',
          })
      )
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-249: the logical functions and type checks compute the same on both engines, a blank argument making a check false',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an applicant table graded with IFS, SWITCH, XOR, AND, ALL, OR,
      // ANY, ISBLANK, WHEN_EMPTY, the type checks and the comparison functions
      const fields = [
        { id: 1, name: 'score', type: 'integer' },
        { id: 2, name: 'level', type: 'single-line-text' },
        { id: 3, name: 'referred', type: 'checkbox' },
        { id: 4, name: 'note', type: 'single-line-text' },
        { id: 5, name: 'email', type: 'single-line-text' },
        formula(6, 'grade', 'IFS(score >= 90, "A", score >= 75, "B", "C")', 'string'),
        formula(7, 'bonus', 'SWITCH(level, "gold", 3, "silver", 2, 0)', 'integer'),
        formula(8, 'odd_true', 'XOR(referred, score > 50, TRUE())', 'boolean'),
        formula(9, 'both', 'AND(referred, ALL(score > 50, level = "silver"))', 'boolean'),
        formula(10, 'either', 'OR(FALSE(), ANY(score > 95, referred))', 'boolean'),
        formula(11, 'no_note', 'ISBLANK(note) && ISBLANK("")', 'boolean'),
        formula(12, 'shown_note', 'WHEN_EMPTY(note, "none")', 'string'),
        formula(
          13,
          'checks',
          'ISTEXT(score) & ISNUMBER(score) & ISBOOL(referred) & ISDATE("2026-02-30") & ISEMAIL(email) & ISEVEN(score) & ISODD(score) & ISNUMBER(note)',
          'string'
        ),
        formula(
          14,
          'compared',
          'LT(score, 90) & GE(score, 80) & EQ(level, "silver") & NE(level, "gold")',
          'string'
        ),
        formula(15, 'failed', 'ISERROR(ERROR()) & "|" & BLANK()', 'string'),
      ]

      // WHEN: the record below is written through the API on each engine

      await onBothEngines(
        { startServerWithSchema, request, table: 'applicants' },
        fields,
        { score: 80, level: 'silver', referred: true, email: 'ana@lima.example' },
        // THEN: every engine gives the same verdicts
        (computed, engine) =>
          expect({ ...computed, bonus: numberOf(computed.bonus) }, engine).toEqual({
            grade: 'B',
            bonus: 2,
            odd_true: true,
            both: true,
            either: true,
            no_note: true,
            shown_note: 'none',
            checks: 'falsetruetruefalsetruetruefalsefalse',
            compared: 'truetruetruetrue',
            failed: 'true|',
          })
      )
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-250: rounding goes half away from zero, and the spreadsheet number functions compute the same on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a measurement table rounding and aggregating its readings
      const fields = [
        { id: 1, name: 'reading', type: 'decimal' },
        { id: 2, name: 'note', type: 'single-line-text' },
        formula(3, 'half_up', 'ROUND(reading)', 'decimal'),
        formula(4, 'half_down', 'ROUND(-reading)', 'decimal'),
        formula(5, 'cents', 'ROUND(0.125, 2)', 'decimal'),
        formula(6, 'up', 'ROUNDUP(3.21, 1)', 'decimal'),
        formula(7, 'down', 'ROUNDDOWN(-3.29, 1)', 'decimal'),
        formula(8, 'ceiling_step', 'CEILING(7, 5)', 'decimal'),
        formula(9, 'floor_step', 'FLOOR(7, 5)', 'decimal'),
        formula(10, 'int_down', 'INT(-3.5)', 'decimal'),
        formula(11, 'even_odd', 'EVEN(3) & "/" & ODD(4) & "/" & EVEN(-1)', 'string'),
        formula(12, 'remainder', 'MOD(-7, 3)', 'decimal'),
        formula(13, 'logs', 'LOG(1000) & "/" & LOG(2, 8)', 'string'),
        formula(14, 'parsed', 'VALUE("42.5") + 1', 'decimal'),
        formula(
          15,
          'stats',
          'SUM(reading, 1, 2) & "/" & AVERAGE(2, 4, 9) & "/" & MIN(4, reading) & "/" & MAX(4, reading)',
          'string'
        ),
        formula(
          16,
          'counts',
          'COUNTA(reading, note, "x") & "/" & COUNTALL(reading, note) & "/" & COUNTBLANK(reading, note)',
          'string'
        ),
      ]

      // WHEN: the record below is written through the API on each engine

      await onBothEngines(
        { startServerWithSchema, request, table: 'readings' },
        fields,
        { reading: 2.5 },
        // THEN: every engine gives the same figures
        (computed, engine) =>
          expect(
            {
              ...computed,
              half_up: numberOf(computed.half_up),
              half_down: numberOf(computed.half_down),
              cents: numberOf(computed.cents),
              up: numberOf(computed.up),
              down: numberOf(computed.down),
              ceiling_step: numberOf(computed.ceiling_step),
              floor_step: numberOf(computed.floor_step),
              int_down: numberOf(computed.int_down),
              remainder: numberOf(computed.remainder),
              parsed: numberOf(computed.parsed),
            },
            engine
          ).toEqual({
            half_up: 3,
            half_down: -3,
            cents: 0.13,
            up: 3.3,
            down: -3.2,
            ceiling_step: 10,
            floor_step: 5,
            int_down: -4,
            even_odd: '4/5/-2',
            remainder: -1,
            logs: '3/3',
            parsed: 43.5,
            stats: '5.5/5/2.5/4',
            counts: '2/2/1',
          })
      )
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-251: the number functions of Notion, Baserow and Zapier compute the same on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an invoice table using cbrt, log10, log2, sign, pi, e, MEDIAN,
      // mean, SUB, DIV, MUL, add, SUMIF, BASE, toNumber and STDDEV_POP
      const fields = [
        { id: 1, name: 'paid', type: 'checkbox' },
        { id: 2, name: 'hex_source', type: 'integer' },
        formula(
          3,
          'roots',
          'cbrt(27) & "/" & log10(1000) & "/" & log2(8) & "/" & sign(-4)',
          'string'
        ),
        formula(4, 'constants', 'round(pi(), 4) & "/" & round(e(), 4)', 'string'),
        formula(5, 'middle', 'MEDIAN(3, 1, 4, 1, 5) & "/" & mean(2, 4)', 'string'),
        formula(
          6,
          'zapier_maths',
          'SUB(10, 4) & "/" & DIV(9, 2) & "/" & MUL(3, 4) & "/" & add(1, 2)',
          'string'
        ),
        formula(7, 'paid_total', 'SUMIF(paid, 10, 20)', 'decimal'),
        formula(8, 'in_hex', 'BASE(hex_source, 16) & "/" & BASE(5, 2, 8)', 'string'),
        formula(9, 'converted', 'toNumber("12") * 2', 'decimal'),
        formula(10, 'spread', 'STDDEV_POP(2, 4, 4, 4, 5, 5, 7, 9)', 'decimal'),
      ]

      // WHEN: the record below is written through the API on each engine

      await onBothEngines(
        { startServerWithSchema, request, table: 'invoices' },
        fields,
        { paid: true, hex_source: 255 },
        // THEN: every engine gives the same figures
        (computed, engine) =>
          expect(
            {
              ...computed,
              paid_total: numberOf(computed.paid_total),
              converted: numberOf(computed.converted),
              spread: numberOf(computed.spread),
            },
            engine
          ).toEqual({
            roots: '3/3/3/-1',
            constants: '3.1416/2.7183',
            middle: '3/3',
            zapier_maths: '6/4.5/12/3',
            paid_total: 30,
            in_hex: 'FF/00000101',
            converted: 24,
            spread: 2,
          })
      )
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-252: the date functions of Airtable and Jotform compute the same on both engines, month arithmetic clamping to the month’s end',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a contract table moving and comparing dates with DATEADD,
      // DATETIME_DIFF, IS_BEFORE, IS_SAME, WEEKDAY, WEEKNUM, WORKDAY,
      // WORKDAY_DIFF, DATESTR, TIMESTR and DATETIME_PARSE
      const fields = [
        { id: 1, name: 'start_on', type: 'date' },
        { id: 2, name: 'end_on', type: 'date' },
        { id: 3, name: 'signed_at', type: 'datetime' },
        formula(4, 'plus_month', 'DATESTR(DATEADD(start_on, 1, "months"))', 'string'),
        formula(5, 'plus_weeks', 'DATESTR(DATEADD(start_on, 2, "weeks"))', 'string'),
        formula(6, 'days', 'DATETIME_DIFF(end_on, start_on, "days")', 'integer'),
        formula(7, 'months', 'DATETIME_DIFF(end_on, start_on, "months")', 'integer'),
        formula(
          8,
          'ordering',
          'IS_BEFORE(start_on, end_on) & "/" & IS_SAME(start_on, "2026-01-15", "month")',
          'string'
        ),
        formula(
          9,
          'weekdays',
          'WEEKDAY(start_on) & "/" & WEEKDAY(start_on, "Monday") & "/" & WEEKNUM(start_on)',
          'string'
        ),
        formula(
          10,
          'due',
          'DATESTR(WORKDAY(start_on, 3)) & "/" & DATESTR(WORKDAY(start_on, 3, "2026-02-03"))',
          'string'
        ),
        formula(11, 'working_days', 'WORKDAY_DIFF(start_on, end_on)', 'integer'),
        formula(12, 'signed_time', 'TIMESTR(signed_at)', 'string'),
        formula(13, 'parsed', 'DATESTR(DATETIME_PARSE("31/01/2026", "DD/MM/YYYY"))', 'string'),
      ]

      // WHEN: the record below is written through the API on each engine

      await onBothEngines(
        { startServerWithSchema, request, table: 'contracts' },
        fields,
        { start_on: '2026-01-31', end_on: '2026-03-02', signed_at: '2026-01-31T14:05:09.000Z' },
        // THEN: every engine gives the same calendar answers
        (computed, engine) =>
          expect(
            {
              ...computed,
              days: numberOf(computed.days),
              months: numberOf(computed.months),
              working_days: numberOf(computed.working_days),
            },
            engine
          ).toEqual({
            plus_month: '2026-02-28',
            plus_weeks: '2026-02-14',
            days: 30,
            months: 1,
            ordering: 'true/true',
            weekdays: '6/5/5',
            due: '2026-02-04/2026-02-05',
            working_days: 21,
            signed_time: '14:05:09',
            parsed: '2026-01-31',
          })
      )
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-253: the date functions of Notion, Baserow and Zapier compute the same on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a membership table using dateAdd, dateSubtract, dateBetween,
      // Baserow's three-argument DATE_DIFF, Zapier's DATEDIFF, formatDate,
      // parseDate, timestamp, fromTimestamp, week, TODATE and dateStart
      const fields = [
        { id: 1, name: 'start_on', type: 'date' },
        { id: 2, name: 'end_on', type: 'date' },
        formula(3, 'trial_end', 'DATESTR(dateAdd(start_on, 10, "days"))', 'string'),
        formula(4, 'year_before', 'DATESTR(dateSubtract(start_on, 1, "years"))', 'string'),
        formula(
          5,
          'spans',
          'dateBetween(end_on, start_on, "days") & "/" & DATE_DIFF("day", start_on, end_on) & "/" & DATEDIFF(end_on, start_on, "days")',
          'string'
        ),
        formula(6, 'formatted', 'formatDate(start_on, "YYYY/MM/DD")', 'string'),
        formula(7, 'parsed', 'DATESTR(parseDate("2026-03-15"))', 'string'),
        formula(8, 'epoch_ms', 'timestamp(start_on)', 'decimal'),
        formula(9, 'from_epoch', 'DATESTR(fromTimestamp(1772409600000))', 'string'),
        formula(10, 'iso_week', 'week(start_on)', 'integer'),
        formula(11, 'baserow_date', 'DATESTR(TODATE("31.01.2026", "DD.MM.YYYY"))', 'string'),
        formula(12, 'range_start', 'DATESTR(dateStart(start_on))', 'string'),
      ]

      // WHEN: the record below is written through the API on each engine

      await onBothEngines(
        { startServerWithSchema, request, table: 'memberships' },
        fields,
        { start_on: '2026-01-31', end_on: '2026-03-02' },
        // THEN: every engine gives the same calendar answers
        (computed, engine) =>
          expect(
            {
              ...computed,
              epoch_ms: numberOf(computed.epoch_ms),
              iso_week: numberOf(computed.iso_week),
            },
            engine
          ).toEqual({
            trial_end: '2026-02-10',
            year_before: '2025-01-31',
            spans: '30/30/30',
            formatted: '2026/01/31',
            parsed: '2026-03-15',
            epoch_ms: 1_769_817_600_000,
            from_epoch: '2026-03-02',
            iso_week: 5,
            baserow_date: '2026-01-31',
            range_start: '2026-01-31',
          })
      )
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-254: the list functions read a multi-select and a split text the same on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a recipe table reading its tags and an ingredient list with
      // ARRAYJOIN, ARRAYUNIQUE, ARRAYCOMPACT, ARRAYSLICE, at, first, last,
      // includes, HAS_OPTION, MULTI_DROPDOWN_ICONTAINS, COUNTCHOICE, sort,
      // reverse, findIndex, length and COUNTA of a list
      const fields = [
        {
          id: 1,
          name: 'tags',
          type: 'multi-select',
          options: ['vegan', 'quick', 'spicy', 'gluten-free'],
        },
        { id: 2, name: 'ingredients', type: 'single-line-text' },
        formula(
          3,
          'deduped',
          'ARRAYJOIN(ARRAYUNIQUE(ARRAYCOMPACT(SPLIT(ingredients))), ",")',
          'string'
        ),
        formula(4, 'sliced', 'ARRAYJOIN(ARRAYSLICE(SPLIT(ingredients), 2, 3), ",")', 'string'),
        formula(5, 'ends', 'at(tags, 0) & "/" & first(tags) & "/" & last(tags)', 'string'),
        formula(
          6,
          'membership',
          'includes(tags, "quick") & "/" & HAS_OPTION(tags, "spicy") & "/" & MULTI_DROPDOWN_ICONTAINS(tags, "QUICK")',
          'string'
        ),
        formula(
          7,
          'counted',
          'COUNTCHOICE(tags) & "/" & length(tags) & "/" & COUNTA(tags)',
          'string'
        ),
        formula(
          8,
          'ordered',
          'ARRAYJOIN(sort(tags), ",") & "/" & ARRAYJOIN(reverse(tags), ",")',
          'string'
        ),
        formula(9, 'quick_at', 'findIndex(tags, current = "quick")', 'integer'),
      ]

      // WHEN: the record below is written through the API on each engine

      await onBothEngines(
        { startServerWithSchema, request, table: 'recipes' },
        fields,
        { tags: ['vegan', 'quick', 'gluten-free'], ingredients: 'oats,milk,,oats,honey' },
        // THEN: every engine reads the lists in the same order
        (computed, engine) =>
          expect({ ...computed, quick_at: numberOf(computed.quick_at) }, engine).toEqual({
            deduped: 'oats,milk,honey',
            sliced: 'milk,',
            ends: 'vegan/vegan/gluten-free',
            membership: 'true/false/true',
            counted: '3/3/3',
            ordered: 'gluten-free,quick,vegan/gluten-free,quick,vegan',
            quick_at: 1,
          })
      )
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-255: the regular-expression functions of every tool mean the same pattern on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a lead table checking and cleaning contact details with
      // REGEX_MATCH, REGEX_EXTRACT, REGEX_REPLACE, Zapier's whole-text
      // REGEXMATCH, Notion's test and match, Baserow's regex_replace, and the
      // first-match replace
      const fields = [
        { id: 1, name: 'email', type: 'single-line-text' },
        { id: 2, name: 'phone', type: 'single-line-text' },
        { id: 3, name: 'code', type: 'single-line-text' },
        formula(4, 'company_mail', "REGEX_MATCH(email, '^[^@]+@example\\.com$')", 'boolean'),
        formula(5, 'area', "REGEX_EXTRACT(phone, '[0-9]{2}')", 'string'),
        formula(6, 'digits', "REGEX_REPLACE(phone, '[^0-9]', '')", 'string'),
        formula(
          7,
          'whole_code',
          "REGEXMATCH(code, '[A-Z]{3}') & \"/\" & REGEXMATCH(LEFT(code, 3), '[A-Z]{3}')",
          'string'
        ),
        formula(8, 'notion', "test(code, '^[A-Z]') & \"/\" & match(code, '[0-9]+')", 'string'),
        formula(9, 'dashed', "regex_replace(phone, '[ .]', '-')", 'string'),
        formula(10, 'first_dash', "REGEX_REPLACE_FIRST(phone, '[ .]', '-')", 'string'),
      ]

      // WHEN: the record below is written through the API on each engine

      await onBothEngines(
        { startServerWithSchema, request, table: 'leads' },
        fields,
        { email: 'ana@example.com', phone: '06 39.98 56 78', code: 'ABC1' },
        // THEN: every engine reads each pattern the same way
        (computed, engine) =>
          expect(computed, engine).toEqual({
            company_mail: true,
            area: '06',
            digits: '0639985678',
            whole_code: 'false/true',
            notion: 'true/1',
            dashed: '06-39-98-56-78',
            first_dash: '06-39.98 56 78',
          })
      )
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-256: RECORD_ID, CREATED_TIME and LAST_MODIFIED_TIME read the record on both engines, under every tool’s spelling',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a ticket table showing its own id and times
      const app = {
        name: 'ticket-desk',
        tables: [
          {
            id: 1,
            name: 'tickets',
            fields: [
              { id: 1, name: 'subject', type: 'single-line-text' },
              formula(2, 'ids', 'RECORD_ID() & "/" & row_id() & "/" & id()', 'string'),
              formula(3, 'created', 'CREATED_TIME()', 'datetime'),
              formula(4, 'modified', 'LAST_MODIFIED_TIME()', 'datetime'),
            ],
            permissions: OPEN,
          },
        ],
      }

      for (const boot of ENGINE_BOOTS) {
        await startServerWithSchema(app, { ...boot, freshDatabase: true })

        // WHEN: a ticket is created, then edited a second later
        const before = Date.now()
        const id = await createRecord(request as ApiRequest, 'tickets', { subject: 'Printer jam' })
        const created = await recordFields(request as ApiRequest, 'tickets', id)
        await new Promise((resolve) => setTimeout(resolve, 1100))
        await request.patch(`/api/tables/tickets/records/${id}`, {
          data: { subject: 'Printer jam, floor 2' },
        })
        const edited = await recordFields(request as ApiRequest, 'tickets', id)

        // THEN: each spelling gives the id, the creation time stays, the modification moves
        expect(created.ids, boot.databaseEngine).toBe(`${id}/${id}/${id}`)
        expect(Date.parse(String(created.created)), boot.databaseEngine).toBeGreaterThanOrEqual(
          before - 1000
        )
        expect(edited.created, boot.databaseEngine).toEqual(created.created)
        expect(Date.parse(String(edited.modified)), boot.databaseEngine).toBeGreaterThan(
          Date.parse(String(created.modified))
        )
      }
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-257: every tool’s spelling of a function, in any letter case, is the same function',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a note table writing the same three functions under the
      // spellings of Airtable, Baserow, Notion and Zapier, in mixed case
      const fields = [
        { id: 1, name: 'first_word', type: 'single-line-text' },
        { id: 2, name: 'second_word', type: 'single-line-text' },
        formula(
          3,
          'joined',
          'concatenate(first_word, second_word) & Concat(first_word, second_word) & CONCAT(first_word, second_word)',
          'string'
        ),
        formula(
          4,
          'lengths',
          'len(first_word) & length(first_word) & LENGTH(first_word) & Len(first_word)',
          'string'
        ),
        formula(5, 'means', 'Average(2, 4) & avg(2, 4) & mean(2, 4) & AVERAGE(2, 4)', 'string'),
      ]

      // WHEN: the record below is written through the API on each engine

      await onBothEngines(
        { startServerWithSchema, request, table: 'notes' },
        fields,
        { first_word: 'mint', second_word: 'tea' },
        // THEN: each spelling gives the same answer
        (computed, engine) =>
          expect(computed, engine).toEqual({
            joined: 'minttea'.repeat(3),
            lengths: '4444',
            means: '3333',
          })
      )
    }
  )

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-258: NAME reads a user field’s display name and the attachment functions read what an attachment field stores, on both engines',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: a document table naming its owner and its attached files
      const app = {
        name: 'document-desk',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            id: 1,
            name: 'documents',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'owner', type: 'user', default: '$currentUser' },
              { id: 3, name: 'files', type: 'multiple-attachments' },
              formula(4, 'owner_name', 'NAME(owner)', 'string'),
              formula(5, 'file_count', 'FILE_COUNT(files)', 'integer'),
              formula(
                6,
                'file_names',
                'ARRAYJOIN(map(files, GET_FILE_VISIBLE_NAME(current)), ", ")',
                'string'
              ),
              formula(7, 'has_image', 'some(files, IS_IMAGE(current))', 'boolean'),
            ],
            permissions: OPEN,
          },
        ],
      }

      for (const boot of ENGINE_BOOTS) {
        await startServerWithSchema(app as never, { ...boot, freshDatabase: true })
        await createAuthenticatedUser({
          name: 'Léa Fontaine',
          email: `lea.${boot.databaseEngine}@documents.example`,
        })

        // WHEN: a document with a PDF and a photo is recorded by Léa
        const id = await createRecord(request as ApiRequest, 'documents', {
          title: 'Lease',
          files: [
            { url: '/lease.pdf', filename: 'lease.pdf' },
            { url: '/front.jpg', filename: 'front.jpg' },
          ],
        })
        const fields = await recordFields(request as ApiRequest, 'documents', id)

        // THEN: the owner's name, the count, the names and the image test
        expect(
          {
            owner_name: fields.owner_name,
            file_count: numberOf(fields.file_count),
            file_names: fields.file_names,
            has_image: fields.has_image,
          },
          boot.databaseEngine
        ).toEqual({
          owner_name: 'Léa Fontaine',
          file_count: 2,
          file_names: 'lease.pdf, front.jpg',
          has_image: true,
        })
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // The file's one regression: each criterion is folded in as a test.step when
  // its @spec turns GREEN.
  // ============================================================================

  test.fixme(
    'APP-TABLES-FIELD-TYPES-FORMULA-CATALOGUE-REGRESSION: a developer computes the catalogue’s families on both engines',
    { tag: ['@regression', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-247: the text functions of Airtable and Jotform compute the same on both engines', async () => {
        // WHEN: the record below is written through the API on each engine
        await onBothEngines(
          { startServerWithSchema, request, table: 'articles' },
          [
            { id: 1, name: 'title', type: 'single-line-text' },
            formula(2, 'middle', 'MID(title, 5, 5)', 'string'),
            formula(3, 'zeroed', 'SUBSTITUTE(title, "o", "0", 2)', 'string'),
          ],
          { title: 'The Quick Brown Fox' },
          (computed, engine) =>
            expect(computed, engine).toEqual({ middle: 'Quick', zeroed: 'The Quick Brown F0x' })
        )
      })

      await test.step('APP-TABLES-FIELD-TYPES-FORMULA-250: rounding goes half away from zero', async () => {
        // WHEN: the record below is written through the API on each engine
        await onBothEngines(
          { startServerWithSchema, request, table: 'readings' },
          [
            { id: 1, name: 'reading', type: 'decimal' },
            formula(2, 'half_down', 'ROUND(-reading)', 'decimal'),
          ],
          { reading: 2.5 },
          (computed, engine) => expect(numberOf(computed.half_down), engine).toBe(-3)
        )
      })
    }
  )
})
