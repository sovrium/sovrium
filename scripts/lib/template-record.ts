/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The grammar of a template record: how a Markdown table is read between two marker
 * comments, the area codes, the families a row can be set aside for, and how points and
 * spec ids are written.
 *
 * Read by the coverage record (`coverage-record.ts`, one per category), by its check
 * (`scripts/dev/coverage-check.ts`) and by the scaffold that lays a new one.
 */

/** The empty cell of a record. */
export const DASH = '—'

/** The fourteen areas a row id opens with, in record order. */
export const RECORD_AREAS = [
  'DAT',
  'VEW',
  'REC',
  'FRM',
  'AUT',
  'APP',
  'COL',
  'ACC',
  'ADM',
  'INT',
  'AI',
  'MOB',
  'BLD',
  'OPS',
] as const

/**
 * The seven families out of every figure, in the figures block's order: five ruled out by
 * product design (DEC-1324); `hosting`, Sovrium Cloud's hosting features (DEC-1566); and
 * `promise`, what the template itself promises not to do (DEC-2121).
 */
export const OUT_OF_SCOPE_FAMILIES = [
  'builder',
  'catalogue',
  'workspaces',
  'sync',
  'trash',
  'hosting',
  'promise',
] as const

/**
 * The nine families of a `host` row (DEC-1564): what only an operator can do, so a
 * template can never wire it and its Template figure leaves the row out.
 */
export const HOST_FAMILIES = [
  'domain',
  'network',
  'lifecycle',
  'telemetry',
  'secrets',
  'infrastructure',
  'provider',
  'tooling',
  'gallery',
] as const

/** The cells of one Markdown table line, trimmed. */
const splitRow = (line: string): readonly string[] => {
  const trimmed = line.trim()
  const inner = trimmed.slice(1, trimmed.endsWith('|') ? -1 : undefined)
  return inner.split('|').map((cell) => cell.trim())
}

const isSeparator = (cells: readonly string[]): boolean =>
  cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell))

/** The lines strictly between two markers, with their 1-based numbers, or `undefined`. */
const between = (
  source: string,
  start: string,
  end: string
): readonly { readonly line: number; readonly text: string }[] | undefined => {
  const lines = source.split('\n')
  const from = lines.findIndex((text) => text.trim() === start)
  if (from === -1) return undefined
  const to = lines.findIndex((text, index) => index > from && text.trim() === end)
  if (to === -1) return undefined
  return lines
    .slice(from + 1, to)
    .map((text, offset) => ({ line: from + 2 + offset, text }))
    .filter(({ text }) => text.trim() !== '')
}

/** A data row: its cells keyed by column name. */
export interface MarkedRow<Column extends string> {
  /** 1-based line number in the file. */
  readonly line: number
  readonly cells: Readonly<Record<Column, string>>
}

interface MarkedTable<Column extends string> {
  readonly rows: readonly MarkedRow<Column>[]
  /** Why the table cannot be read in full; each names its line when it has one. */
  readonly errors: readonly string[]
}

/**
 * Read the table between `<!-- <name>:start -->` and `<!-- <name>:end -->`, whose header is
 * exactly `columns`, in that order. A table that is not there is an error, never an empty one.
 */
export const readMarkedTable = <Column extends string>(
  source: string,
  name: string,
  columns: readonly Column[]
): MarkedTable<Column> => {
  const [start, end] = [`<!-- ${name}:start -->`, `<!-- ${name}:end -->`]
  const failed = (error: string): MarkedTable<Column> => ({ rows: [], errors: [error] })
  const body = between(source, start, end)
  if (body === undefined) {
    return failed(`${name}: the markers ${start} and ${end} are not both there, each on its line`)
  }
  const [header, separator, ...data] = body
  const wanted = columns.join(' | ')
  if (header === undefined) return failed(`${name}: nothing between the markers`)
  const got = splitRow(header.text).join(' | ')
  if (got !== wanted) {
    return failed(
      `${name}, line ${header.line}: the columns are \`${got}\`, expected \`${wanted}\``
    )
  }
  if (separator === undefined || !isSeparator(splitRow(separator.text))) {
    return failed(`${name}, line ${header.line}: no \`| --- |\` row under the header`)
  }
  const read = data.map(({ line, text }) => {
    const cells = splitRow(text)
    return text.trim().startsWith('|') && cells.length === columns.length
      ? {
          line,
          cells: Object.fromEntries(
            columns.map((column, index) => [column, cells[index] ?? ''])
          ) as Record<Column, string>,
        }
      : `${name}, line ${line}: ${cells.length} cell(s), expected ${columns.length} (no cell holds a \`|\`)`
  })
  return {
    rows: read.filter((row) => typeof row !== 'string'),
    errors: read.filter((row) => typeof row === 'string'),
  }
}

/** Points as a record writes them: one decimal only when they end in `.5`. */
export const formatPoints = (halfPoints: number): string =>
  halfPoints % 2 === 0 ? String(halfPoints / 2) : `${(halfPoints - 1) / 2}.5`

/**
 * A spec id in an `Evidence` cell: the grammar `check-spec-id-uniqueness.ts` reads off a
 * test title (`<FAMILY>-<NNN>` or `<FAMILY>-REGRESSION[-N]`). A `DEC-1324` has one
 * hyphen and never matches; a user-story id (`US-…`) does and is filtered by prefix.
 */
const EVIDENCE_SPEC_ID = /\b([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-(?:\d{3}|REGRESSION(?:-\d+)?))\b/g

/** Every spec id an `Evidence` cell cites, user-story ids left out. */
export const evidenceSpecIds = (evidence: string): readonly string[] => [
  ...new Set(
    [...evidence.matchAll(EVIDENCE_SPEC_ID)]
      .map((match) => match[1] ?? '')
      .filter((id) => id !== '' && !id.startsWith('US-'))
  ),
]

/** The spec-id family of a template's own criteria: `crm` → `APP-TEMPLATE-CRM-`. */
export const templateFamilyPrefix = (key: string): string => `APP-TEMPLATE-${key.toUpperCase()}-`
