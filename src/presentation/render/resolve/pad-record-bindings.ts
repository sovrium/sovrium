/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The data sources around a signature pad, asked for ONE record: which address
 * a page would have, and which rows its lists would be read at, for the pad to
 * be drawn for that record.
 *
 * Read from the inside out. The innermost data source is asked for the record
 * itself; a condition linking it to the record around it (`client_id` equal to
 * `$record.id`) then says which record that one must be, and so on up to the
 * page. Every other condition stays as declared, for the page's own readers to
 * judge. Three things are not judged: a condition on the page's address, which
 * a signature does not name, a link by anything but equality, and how many rows
 * a list shows at a time.
 */

import {
  requestedRecordLanguage,
  storedLanguageMap,
} from '@/domain/models/app/languages/localized-value-service'
import {
  isTranslatableSlugField,
  slugFieldFor,
  type CollectionSlugField,
} from '@/domain/models/app/pages/collection-slug-field-service'
import { normalizeRouteParamRef } from '@/domain/models/app/pages/route-param-ref'
import {
  columnOf,
  conditionsOf,
  levelsAround,
  linkOf,
  linksLoosely,
  readsAddress,
  type Level,
} from './pad-record-levels'
import { inheritsPageRecord } from './page-collection-resolver'
import type { DataSourceDb } from './data-source-contracts'
import type { ChainBindings, PadChain } from './pad-places'
import type { Raw } from '@/domain/kernel/config-parsing/plain-object'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'

/** The record a signature names. */
export interface SignedRecord {
  readonly table: string
  readonly recordId: string
}

/** What asking for one record takes: the app, its rows as stored, the page's language. */
export interface RecordAsk {
  readonly app: App
  readonly db: Pick<DataSourceDb, 'fetchRecords' | 'fetchSingleRecord'>
  readonly lang: string
}

/** A data source as settled: its binding, or the same records read as rows. */
interface SettledLevel {
  readonly level: Level
  readonly binding: Raw
  readonly asRows: boolean
}

interface Settled {
  /** Outermost first. */
  readonly levels: readonly SettledLevel[]
  /** The address segments known so far. */
  readonly params: Readonly<Record<string, string>>
  /** What each data source not settled yet must match, by its place. */
  readonly asked: ReadonlyMap<number, readonly DataFilter[]>
}

/** The address a page has, and its data sources as asked. */
export interface AskedPage {
  readonly params: Readonly<Record<string, string>>
  readonly bindings: ChainBindings
}

const equal = (field: string, value: string | number | boolean): DataFilter => ({
  ...{ field, operator: 'eq', value },
})

/** The one stored row `asked` names in `table`; `undefined` for none, and for several. */
const oneRow = async (
  { db }: RecordAsk,
  table: string,
  asked: readonly DataFilter[]
): Promise<Raw | undefined> => {
  const id = asked.find((condition) => condition.field === 'id')?.value
  if (id !== undefined) return db.fetchSingleRecord(table, 'id', String(id), { liveOnly: true })
  const rows = await db.fetchRecords(table, { filter: asked, pageSize: 2, liveOnly: true })
  return rows.length === 1 ? rows[0] : undefined
}

const isScalar = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

/** A binding's records read as rows, every one of them, narrowed to `filter`. */
const asRowsOf = (
  { table, view, fields }: Raw,
  filter: readonly DataFilter[]
): Readonly<Record<string, unknown>> => ({
  table,
  ...(view === undefined ? {} : { view }),
  ...(fields === undefined ? {} : { fields }),
  ...(filter.length === 0 ? {} : { filter }),
})

/** The field a collection page finds its record by in the page's language, and how to read it. */
const slugOf = (
  { app, lang }: RecordAsk,
  { table, binding }: Level
): { readonly field: string; readonly read: (cell: unknown) => unknown } | undefined => {
  const slugField = binding['slugField'] as CollectionSlugField
  const code = requestedRecordLanguage(app.languages, lang, undefined) ?? lang
  const field = slugFieldFor(slugField, code)
  if (field === undefined || table === undefined) return undefined
  return isTranslatableSlugField(app.tables, table, slugField)
    ? { field, read: (cell) => storedLanguageMap(cell, app.languages)?.[code] }
    : { field, read: (cell) => cell }
}

/** The address segment a data source reads its record by, and the column it is compared with. */
const segmentOf = (ask: RecordAsk, level: Level) => {
  if (level.kind === 'collection') {
    const slug = slugOf(ask, level)
    return slug && { name: slug.field, column: slug.field, read: slug.read }
  }
  const { param } = level
  return param === undefined
    ? undefined
    : { name: param, column: columnOf(ask.app, level, param), read: (cell: unknown) => cell }
}

/** What each record around `index` must be, `cell` reading the record it is asked for. */
const linksUp = (
  links: ReadonlyArray<{ readonly at: number; readonly field: string; readonly own: string }>,
  cell: (field: string) => unknown,
  known: Settled['asked']
): Settled['asked'] | undefined => {
  const values = links.map((link) => ({ ...link, value: cell(link.own) }))
  if (values.some(({ value }) => value === null)) return undefined
  return values.reduce<Settled['asked']>(
    (asked, { at, field, value }) =>
      isScalar(value)
        ? new Map([...asked, [at, [...(asked.get(at) ?? []), equal(field, value)]]])
        : asked,
    known
  )
}

/** One data source being settled: what it declares, and what the record asked of it says. */
interface Asked {
  readonly level: Level
  /** The conditions it declares, and those of them that are judged. */
  readonly declared: readonly DataFilter[]
  readonly judged: readonly DataFilter[]
  /** Which record it is asked for; none when nothing inside names one. */
  readonly asked: readonly DataFilter[]
  readonly segment: ReturnType<typeof segmentOf>
  /** The record it is asked for, when it had to be read and is there. */
  readonly row: Raw | undefined
  readonly cell: (field: string) => unknown
  /** The data sources inside it, and what each around it is now asked for. */
  readonly settled: Settled
}

/**
 * What asking `levels[index]` for its record says of it and of those around it;
 * `undefined` when that record names no record around it, or is gone.
 */
const askLevel = async (
  ask: RecordAsk,
  levels: readonly Level[],
  index: number,
  {
    level,
    table,
    settled,
  }: { readonly level: Level; readonly table: string; readonly settled: Settled }
): Promise<Asked | undefined> => {
  const asked = settled.asked.get(index) ?? []
  const declared = conditionsOf(level.binding)
  const judged = declared.filter(
    (condition) => !readsAddress(levels, condition) && !linksLoosely(index, condition)
  )
  const links = judged.flatMap((condition) => {
    const link = condition.operator === 'eq' ? linkOf(ask.app, levels, index, condition) : undefined
    return link === undefined ? [] : [{ ...link, own: condition.field }]
  })
  const segment = segmentOf(ask, level)
  const given = (field: string) => asked.find((condition) => condition.field === field)?.value
  const read = [...links.map(({ own }) => own), ...(segment ? [segment.column] : [])]
  const mustRead = asked.length > 0 && read.some((field) => given(field) === undefined)
  const row = mustRead ? await oneRow(ask, table, asked) : undefined
  const gone = mustRead && row === undefined && index === levels.length - 1
  const cell = (field: string): unknown => given(field) ?? row?.[field]
  const up = gone ? undefined : linksUp(links, cell, settled.asked)
  return (
    up && {
      ...{ level, declared, judged, asked, segment, row, cell },
      settled: { ...settled, asked: up },
    }
  )
}

/** `settled` with one more data source around it. */
const around = (
  settled: Settled,
  level: Level,
  { binding, asRows = false }: { readonly binding: Raw; readonly asRows?: boolean }
): Settled => ({ ...settled, levels: [{ level, binding, asRows }, ...settled.levels] })

/** The records of a data source it can only be found among: every one its conditions keep. */
const amongRows = ({ level, judged, asked, settled }: Asked): Settled =>
  around(settled, level, {
    binding: asRowsOf(level.binding, [...judged, ...asked]),
    asRows: true,
  })

/** A list, read at the record it is asked for, whichever page of it holds it. */
const listOf = ({ level, judged, asked, settled }: Asked): Settled => {
  const { limit: _limit, pagination: _pagination, sort: _sort, ...rest } = level.binding
  const filter = [...judged, ...asked]
  return around(settled, level, { binding: filter.length === 0 ? rest : { ...rest, filter } })
}

/** One record no segment names: the first it may show, unless the address says which. */
const firstOf = (one: Asked): Settled => {
  const { level, declared, judged, asked, settled } = one
  if (judged.length === declared.length) return around(settled, level, level)
  return asked.length === 0
    ? amongRows(one)
    : around(settled, level, { binding: { ...level.binding, filter: [...judged, ...asked] } })
}

/** One record a segment of the address names: the segment its record gives. */
const addressedOf = (one: Asked, segment: NonNullable<Asked['segment']>): Settled | undefined => {
  const { level, declared, judged, asked, row, cell, settled } = one
  const known = settled.params[segment.name]
  const value = asked.length === 0 ? known : segment.read(cell(segment.column))
  if (!isScalar(value) || value === '') return row === undefined ? amongRows(one) : undefined
  if (known !== undefined && known !== String(value)) return undefined
  const binding = declared.length === 0 ? level.binding : { ...level.binding, filter: judged }
  const params = { ...settled.params, [segment.name]: String(value) }
  return around({ ...settled, params }, level, { binding })
}

/** One data source settled, those inside it already being; `undefined` when no page can hold it. */
const settleLevel = async (
  ask: RecordAsk,
  levels: readonly Level[],
  index: number,
  settled: Settled
): Promise<Settled | undefined> => {
  const level = levels[index]!
  const { table, kind } = level
  // A source that is no table is read as the page reads it.
  if (table === undefined) return around(settled, level, level)
  const one = await askLevel(ask, levels, index, { level, table, settled })
  if (one === undefined) return undefined
  if (kind === 'rows') return listOf(one)
  if (one.segment !== undefined) return addressedOf(one, one.segment)
  // A collection with no address in this language serves no record in it.
  return kind === 'collection' ? undefined : firstOf(one)
}

/** Every record: what keeps a record binding a reading of its own inside rows. */
const ANY_RECORD = { field: 'id', operator: 'isNotEmpty' } as const

/** `binding` less its conditions on a segment of the address no record named. */
const withoutUnnamedSegments = (binding: Raw, params: Settled['params']): Raw => {
  const declared = conditionsOf(binding)
  const named = declared.filter(({ value }) => {
    const segment = normalizeRouteParamRef(value)?.name
    return segment === undefined || params[segment] !== undefined
  })
  return named.length === declared.length ? binding : { ...binding, filter: named }
}

/** The page's own data source or collection, as asked. */
const pageBindingOf = ({ level, binding }: SettledLevel): ChainBindings['page'] =>
  level.kind === 'collection'
    ? { collection: binding as Page['collection'] }
    : { dataSource: binding as Page['dataSource'] }

/** The data sources as asked, one reading a single record keeping its own inside rows. */
const bindingsOf = ({ levels: settled, params }: Settled): ChainBindings => {
  const levels = settled.map((entry) => ({
    ...entry,
    binding: withoutUnnamedSegments(entry.binding, params),
  }))
  const asked = levels.map(({ level, binding }, index) => {
    const outside = levels.slice(0, index)
    const alone =
      level.kind === 'single' &&
      conditionsOf(binding).length === 0 &&
      outside.some(({ asRows }) => asRows) &&
      outside.every((outer) => outer.level.kind !== 'rows')
    return { level, binding: alone ? { ...binding, filter: [ANY_RECORD] } : binding }
  })
  const own = levels[0]?.level.node === undefined ? levels[0] : undefined
  return {
    of: new Map(
      asked.flatMap(({ level, binding }) =>
        level.node === undefined ? [] : [[level.node, binding] as const]
      )
    ),
    page: own === undefined || own.asRows ? {} : pageBindingOf(own),
    ...(own?.asRows === true ? { pageRows: own.binding } : {}),
  }
}

/**
 * The address and the data sources under which `page` would draw the pads of
 * `chain` for `signed`; `undefined` when it draws them for no such record: no
 * data source around them, one of another table, a record that is gone, or two
 * records one address cannot name.
 */
export const pageAskedFor = async (
  page: Page,
  chain: PadChain,
  signed: SignedRecord,
  ask: RecordAsk
): Promise<AskedPage | undefined> => {
  const levels = levelsAround(page, chain)
  const innermost = levels.at(-1)
  if (innermost === undefined || innermost.table !== signed.table) return undefined
  // A form holding the page's own record draws its fields, never rows of its own.
  const pageTable = levels[0]?.node === undefined ? levels[0]?.table : undefined
  const [first] = chain.bound
  if (first && pageTable !== undefined && inheritsPageRecord(first, pageTable)) return undefined
  const start: Settled = {
    levels: [],
    params: {},
    asked: new Map([[levels.length - 1, [equal('id', signed.recordId)]]]),
  }
  const settled = await levels.reduceRight<Promise<Settled | undefined>>(
    async (pending, _level, index) => {
      const inner = await pending
      return inner && settleLevel(ask, levels, index, inner)
    },
    Promise.resolve(start)
  )
  return settled && { params: settled.params, bindings: bindingsOf(settled) }
}
