/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

// ---------------------------------------------------------------------------
// The print document of a view: GET /api/tables/:table/print
// ---------------------------------------------------------------------------

/** The most rows one print document holds; the read asks for one more, to tell a cut. */
export const PRINT_MAX_ROWS = 2000

/**
 * The most bytes the printed rows hold, counted as UTF-8 over their cells
 * once escaped for HTML (text, and kept rich-text markup): 8 MiB. From the
 * second row on, the rows stop before the one that would pass it, whichever
 * of this and {@link PRINT_MAX_ROWS} comes first.
 */
export const PRINT_MAX_BYTES = 8 * 1024 * 1024

/**
 * The most bytes one printed cell draws, escaped UTF-8: 1 MiB. A longer cell
 * is cut and says so (`print.cellCut`); the first row prints whatever its size.
 */
export const PRINT_MAX_CELL_BYTES = 1024 * 1024

/** The layouts a view prints in: a row per record, or a block per record. */
export const PRINT_LAYOUTS = ['table', 'records'] as const
/** The paper sizes a print document opens with. */
export const PRINT_PAPERS = ['a4', 'letter', 'legal', 'a3', 'a5'] as const
/** The orientations a print document opens with. */
export const PRINT_ORIENTATIONS = ['portrait', 'landscape'] as const
/** The page margins: normal, narrow and wide, as a spreadsheet names them. */
export const PRINT_MARGINS = ['normal', 'narrow', 'wide'] as const
/** The text sizes, in percent of the normal size. */
export const PRINT_SCALES = ['100', '85', '70'] as const

export type PrintLayout = (typeof PRINT_LAYOUTS)[number]
export type PrintPaper = (typeof PRINT_PAPERS)[number]
export type PrintOrientation = (typeof PRINT_ORIENTATIONS)[number]
export type PrintMargins = (typeof PRINT_MARGINS)[number]
export type PrintScale = 100 | 85 | 70

/**
 * A view as the address names it: one to 120 characters with no control
 * character, so a view named in any script, with spaces and punctuation, is
 * named; the route then resolves it by id, then by name.
 */
const VIEW_KEY = /^\P{Cc}{1,120}$/u
/** A language as the address carries it. */
const LANGUAGE_CODE = /^[a-z]{2,3}(?:-[A-Za-z\d]{2,8})*$/
const BOOLEAN_TEXT = ['true', 'false'] as const

/**
 * The print document's query string, every key optional. Each is a closed
 * list (or, for `view`, `title` and `lang`, a short pattern the route then
 * resolves against the config), so nothing a reader writes in the address can
 * reach the document's stylesheet or its form.
 */
export const PrintQuerySchema = Schema.Struct({
  view: Schema.optional(
    Schema.String.check(Schema.isPattern(VIEW_KEY)).annotate({
      description: "The view to print, by its id or name; the table's own rows when left out",
    })
  ),
  layout: Schema.optional(
    Schema.Literals(PRINT_LAYOUTS).annotate({
      description: 'A row per record, or a block per record',
    })
  ),
  title: Schema.optional(
    Schema.String.check(Schema.isMaxLength(200)).annotate({
      description: 'A title an openPrint action of the app declares for this table',
    })
  ),
  paper: Schema.optional(Schema.Literals(PRINT_PAPERS).annotate({ description: 'The paper size' })),
  orientation: Schema.optional(
    Schema.Literals(PRINT_ORIENTATIONS).annotate({ description: 'The page orientation' })
  ),
  margins: Schema.optional(
    Schema.Literals(PRINT_MARGINS).annotate({ description: 'The page margins' })
  ),
  scale: Schema.optional(
    Schema.Literals(PRINT_SCALES).annotate({ description: 'The text size, in percent' })
  ),
  gridlines: Schema.optional(
    Schema.Literals(BOOLEAN_TEXT).annotate({ description: 'Rule every cell of the table layout' })
  ),
  pageNumbers: Schema.optional(
    Schema.Literals(BOOLEAN_TEXT).annotate({ description: 'Page n of N in the bottom margin' })
  ),
  onePerPage: Schema.optional(
    Schema.Literals(BOOLEAN_TEXT).annotate({
      description: 'In the records layout, each record on a new page',
    })
  ),
  lang: Schema.optional(
    Schema.String.check(Schema.isPattern(LANGUAGE_CODE)).annotate({
      description: "The page's language, for the document's words and values",
    })
  ),
}).annotate({ identifier: 'PrintQuery' })

export type PrintQuery = Schema.Schema.Type<typeof PrintQuerySchema>

/** A print document's set-up: every key resolved, each to its default when absent or unknown. */
export interface PrintSetup {
  readonly view?: string
  readonly title?: string
  readonly lang?: string
  readonly layout: PrintLayout
  readonly paper: PrintPaper
  readonly orientation: PrintOrientation
  readonly margins: PrintMargins
  readonly scale: PrintScale
  readonly gridlines: boolean
  readonly pageNumbers: boolean
  readonly onePerPage: boolean
}

type QueryKey = keyof typeof PrintQuerySchema.fields

/** Every key a print document's address may carry: its set-up, `view`, `title` and `lang`. */
export const PRINT_QUERY_KEYS: ReadonlySet<string> = new Set(Object.keys(PrintQuerySchema.fields))

/**
 * The tracking keys a mail client or a social site adds to a shared link:
 * ignored, so a tagged print link still opens, and never written into the
 * document or its form. Any other unknown key still refuses the address.
 */
export const PRINT_TRACKING_KEYS: ReadonlySet<string> = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'fbclid',
  'gclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
])

/**
 * Whether an address names its rows the way only a print button or the set-up
 * form writes it: every key one the document knows (a tracking key ignored),
 * and `view`, when given, exactly once and decodable. A refused address
 * answers as an unknown view does (the set-up keys keep their silent
 * fallback: they choose no data). Pure.
 */
export const isPrintAddressAdmitted = (
  keys: readonly string[],
  views: readonly string[]
): boolean => {
  if (!keys.every((key) => PRINT_QUERY_KEYS.has(key) || PRINT_TRACKING_KEYS.has(key))) return false
  if (views.length === 0) return true
  const [view] = views
  return views.length === 1 && view !== undefined && VIEW_KEY.test(view)
}

/** One key decoded alone: its value when its schema admits it, else `undefined`. */
const decodedKey = <K extends QueryKey>(
  key: K,
  read: (key: QueryKey) => string | undefined
): PrintQuery[K] | undefined => {
  const raw = read(key)
  if (raw === undefined) return undefined
  const decoded = Schema.decodeOption(PrintQuerySchema)({ [key]: raw })
  return decoded._tag === 'Some' ? decoded.value[key] : undefined
}

/** `'true'` / `'false'` as a boolean, the default for anything else. */
const flag = (value: 'true' | 'false' | undefined, fallback: boolean): boolean =>
  value === undefined ? fallback : value === 'true'

/** The keys that name something the route resolves against the config: present only when given. */
const namedKeys = (
  read: (key: QueryKey) => string | undefined
): Pick<PrintSetup, 'view' | 'title' | 'lang'> => {
  const view = decodedKey('view', read)
  const title = decodedKey('title', read)
  const lang = decodedKey('lang', read)
  return {
    ...(view === undefined ? {} : { view }),
    ...(title === undefined || title === '' ? {} : { title }),
    ...(lang === undefined ? {} : { lang }),
  }
}

/**
 * The set-up a query string asks for. Each key is decoded on its own, so one
 * unknown or malformed value falls back to that key's default and never fails
 * the others. The orientation's default follows the layout: landscape for the
 * table, portrait for the records. `onePerPage` holds on the records layout
 * only. Pure.
 */
export const decodePrintQuery = (read: (key: QueryKey) => string | undefined): PrintSetup => {
  const layout = decodedKey('layout', read) ?? 'table'
  return {
    ...namedKeys(read),
    layout,
    paper: decodedKey('paper', read) ?? 'a4',
    orientation: decodedKey('orientation', read) ?? (layout === 'table' ? 'landscape' : 'portrait'),
    margins: decodedKey('margins', read) ?? 'normal',
    scale: Number(decodedKey('scale', read) ?? '100') as PrintScale,
    gridlines: flag(decodedKey('gridlines', read), true),
    pageNumbers: flag(decodedKey('pageNumbers', read), true),
    onePerPage: layout === 'records' && flag(decodedKey('onePerPage', read), false),
  }
}
