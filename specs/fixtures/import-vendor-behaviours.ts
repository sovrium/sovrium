/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The vendor behaviours the fake vendor server reproduces beyond "answer the
 * pinned sample": the request shapes a vendor reads and changes its answer by.
 * A route opts in with `behaviour: { kind }` in its manifest row (the closed
 * vocabulary is `BEHAVIOUR_KINDS` in the Import Source Contract gate). Every
 * function here is pure, so each is unit-tested apart from the server.
 *
 *  - `google-sheets-grid` — `spreadsheets.get` honours `ranges` (A1 sheet names
 *    and row blocks, `'Q1 ''24'!1:1000`) and the `fields` mask.
 *  - `notion-created-time-window` — a data-source query must sort by
 *    `created_time` ascending and may filter `created_time.on_or_after`; past
 *    `limit` matching rows the answer is capped the way Notion caps a query at
 *    10,000 rows: `has_more: false` and
 *    `request_status: { type: 'incomplete', incomplete_reason: 'query_result_limit_reached' }`.
 */

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// =============================================================================
// Google field masks (`fields=sheets(properties(sheetId),data(rowData))`)
// =============================================================================

/** A parsed field mask: each selected key, with its sub-mask (`true` = whole value). */
export type FieldMask = ReadonlyMap<string, FieldMask | true>

/** Parse a Google partial-response field mask. Throws on unbalanced parentheses. */
export const parseFieldMask = (mask: string): FieldMask => {
  const parse = (text: string, from: number): readonly [Map<string, FieldMask | true>, number] => {
    const out = new Map<string, FieldMask | true>()
    let index = from
    let name = ''
    const flush = (sub: FieldMask | true) => {
      const path = name.trim()
      name = ''
      if (path === '') return
      // `a/b` is `a(b)`.
      const [head = '', ...tail] = path.split('/')
      const nested = tail.reduceRight<FieldMask | true>(
        (inner, key) => new Map([[key, inner]]),
        sub
      )
      const held = out.get(head)
      out.set(
        head,
        held === undefined || held === true || nested === true ? nested : merge(held, nested)
      )
    }
    while (index < text.length) {
      const char = text[index]
      switch (char) {
        case '(': {
          const [sub, end] = parse(text, index + 1)
          flush(sub)
          index = end
          break
        }
        case ')':
          flush(true)
          return [out, index + 1]
        case ',':
          flush(true)
          index += 1
          break
        default:
          name += char
          index += 1
      }
    }
    if (from !== 0) throw new Error(`field mask "${mask}" has an unclosed parenthesis`)
    flush(true)
    return [out, index]
  }
  return parse(mask, 0)[0]
}

const merge = (a: FieldMask, b: FieldMask): FieldMask => {
  const out = new Map(a)
  for (const [key, sub] of b) {
    const held = out.get(key)
    out.set(key, held === undefined || held === true || sub === true ? sub : merge(held, sub))
  }
  return out
}

/** Keep only what a field mask selects; arrays apply the mask to each element. */
export const applyFieldMask = (value: unknown, mask: FieldMask | true): unknown => {
  if (mask === true) return value
  if (Array.isArray(value)) return value.map((item) => applyFieldMask(item, mask))
  if (!isObject(value)) return value
  return Object.fromEntries(
    [...mask].flatMap(([key, sub]) =>
      value[key] === undefined ? [] : [[key, applyFieldMask(value[key], sub)] as const]
    )
  )
}

// =============================================================================
// google-sheets-grid
// =============================================================================

/** One A1 range: a sheet title and optionally a block of rows (1-based, inclusive). */
export interface SheetRange {
  readonly sheet: string
  readonly first?: number
  readonly last?: number
}

/** Parse `'Q1 ''24'!1:1000`, `Contacts!1:50` or a bare `Contacts`. Column letters are refused. */
export const parseSheetRange = (range: string): SheetRange => {
  const quoted = /^'((?:[^']|'')+)'(?:!(.*))?$/.exec(range)
  const plain = /^([^!']+)(?:!(.*))?$/.exec(range)
  const match = quoted ?? plain
  if (match === null) throw new Error(`range "${range}" is not an A1 range`)
  const sheet = (match[1] ?? '').replaceAll("''", "'")
  const rows = match[2]
  if (rows === undefined || rows === '') return { sheet }
  const block = /^(\d+):(\d+)$/.exec(rows)
  if (block === null) {
    throw new Error(`range "${range}": the fake serves whole sheets and row blocks only`)
  }
  return { sheet, first: Number(block[1]), last: Number(block[2]) }
}

/** The rows of one grid block that fall in a 1-based inclusive row range. */
const sliceData = (data: unknown, range: SheetRange): unknown => {
  if (range.first === undefined || range.last === undefined) return data
  const first = range.first - 1
  const last = range.last - 1
  return (Array.isArray(data) ? data : []).filter(isObject).map((block) => {
    const start = typeof block['startRow'] === 'number' ? block['startRow'] : 0
    const rows = Array.isArray(block['rowData']) ? block['rowData'] : []
    const kept = rows.filter((_, offset) => start + offset >= first && start + offset <= last)
    return {
      ...block,
      startRow: Math.max(start, first),
      ...(kept.length === 0 ? { rowData: undefined } : { rowData: kept }),
    }
  })
}

/**
 * `spreadsheets.get` as Google answers it: with `ranges`, only the sheets they
 * name, each sheet's `data` cut to the requested rows; without, every sheet;
 * then the `fields` mask. Grid data is kept whenever a range is given (the
 * fetcher selects it through `fields`, which Google honours the same way).
 */
export const sheetsGrid = (
  spreadsheet: unknown,
  ranges: readonly string[],
  fields: string | undefined
): unknown => {
  const base = isObject(spreadsheet) ? spreadsheet : {}
  const sheets = (Array.isArray(base['sheets']) ? base['sheets'] : []).filter(isObject)
  const parsed = ranges.map(parseSheetRange)
  const titleOf = (sheet: Json): string =>
    isObject(sheet['properties']) ? String(sheet['properties']['title'] ?? '') : ''
  const missing = parsed.find((range) => !sheets.some((sheet) => titleOf(sheet) === range.sheet))
  if (missing !== undefined) throw new RangeError(`Unable to parse range: ${missing.sheet}`)
  const chosen =
    parsed.length === 0
      ? sheets
      : sheets.flatMap((sheet) => {
          const mine = parsed.filter((range) => range.sheet === titleOf(sheet))
          return mine.map((range) => ({ ...sheet, data: sliceData(sheet['data'], range) }))
        })
  const answer = { ...base, sheets: chosen }
  return fields === undefined || fields === ''
    ? answer
    : applyFieldMask(answer, parseFieldMask(fields))
}

// =============================================================================
// notion-created-time-window
// =============================================================================

/** Why a Notion query body would be refused, or `undefined` when it is well formed. */
export const notionQueryProblem = (body: unknown): string | undefined => {
  const json = isObject(body) ? body : {}
  const sorts = json['sorts']
  const sorted =
    Array.isArray(sorts) &&
    sorts.length === 1 &&
    isObject(sorts[0]) &&
    sorts[0]['timestamp'] === 'created_time' &&
    sorts[0]['direction'] === 'ascending'
  if (!sorted) return 'body.sorts must be [{ timestamp: "created_time", direction: "ascending" }]'
  const filter = json['filter']
  if (filter === undefined) return undefined
  const window =
    isObject(filter) &&
    filter['timestamp'] === 'created_time' &&
    isObject(filter['created_time']) &&
    typeof filter['created_time']['on_or_after'] === 'string' &&
    !Number.isNaN(Date.parse(filter['created_time']['on_or_after']))
  return window
    ? undefined
    : 'body.filter must be { timestamp: "created_time", created_time: { on_or_after: <ISO date> } }'
}

/** The rows a windowed query sees, and whether Notion would cap it. Pure. */
export const notionWindow = (
  rows: readonly unknown[],
  body: unknown,
  limit: number
): { readonly rows: readonly unknown[]; readonly capped: boolean } => {
  const json = isObject(body) ? body : {}
  const filter = isObject(json['filter']) ? json['filter'] : undefined
  const after =
    filter !== undefined && isObject(filter['created_time'])
      ? Date.parse(String(filter['created_time']['on_or_after']))
      : Number.NEGATIVE_INFINITY
  const created = (row: unknown): number =>
    isObject(row) ? Date.parse(String(row['created_time'])) : Number.NaN
  const matching = rows
    .filter((row) => created(row) >= after)
    .toSorted((a, b) => created(a) - created(b))
  return { rows: matching.slice(0, limit), capped: matching.length > limit }
}

/** Notion's 400 for a malformed body. */
export const notionValidationError = (message: string): Json => ({
  object: 'error',
  status: 400,
  code: 'validation_error',
  message,
})
