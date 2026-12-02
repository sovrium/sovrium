/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The table rules a `calendarFeed` must satisfy, judged with the table's
 * fields because the answer depends on them: each key must name a field of the
 * table, of a kind that can stand for that part of an event.
 *
 * A key naming a lookup is judged by the field the lookup finally reads, and
 * that needs the other tables: the table's own check leaves it, and the app's
 * check ({@link validateAllCalendarFeeds}) judges it with every table in hand.
 */

/** The field kinds an event's start and end may be read from. */
export const CALENDAR_FEED_TIME_TYPES: ReadonlySet<string> = new Set(['date', 'datetime'])

/** The field kinds an event's title, notes and place may be read from. */
export const CALENDAR_FEED_TEXT_TYPES: ReadonlySet<string> = new Set([
  'single-line-text',
  'long-text',
  'email',
  'url',
  'phone-number',
  'single-select',
  'status',
])

/** One field of a table, as the feed checks read it. */
interface FieldForCalendarFeed {
  readonly name: string
  readonly type: string
  readonly relationType?: unknown
  readonly relatedTable?: unknown
  readonly relationshipField?: unknown
  readonly relatedField?: unknown
}

/** Shape of a table relevant to its calendar feed. */
interface TableForCalendarFeed {
  readonly name?: string
  readonly fields: ReadonlyArray<FieldForCalendarFeed>
  readonly calendarFeed?: {
    readonly start: string
    readonly end?: string
    readonly title: string
    readonly description?: string
    readonly location?: string
    readonly url?: string
  }
}

type ValidationError = { readonly message: string; readonly path: ReadonlyArray<string> }

type FeedKey = 'start' | 'end' | 'title' | 'description' | 'location' | 'url'

const KIND_LABEL: Readonly<Record<FeedKey, string>> = {
  start: 'a date or datetime field',
  end: 'a date or datetime field',
  title: 'a text, email, url, phone-number, single-select or status field, or a link to one record',
  description: 'a text, email, url, phone-number, single-select or status field',
  location: 'a text, email, url, phone-number, single-select or status field',
  url: 'a url field',
}

/** The field kind an event's link may be read from. */
const CALENDAR_FEED_URL_TYPES: ReadonlySet<string> = new Set(['url'])

/** The relationship kinds that link a row to ONE related row. */
const SINGLE_ROW_RELATIONS: ReadonlySet<unknown> = new Set(['many-to-one', 'one-to-one'])

/** How many links a lookup is followed through before it is refused. */
const MAX_FEED_LOOKUP_DEPTH = 8

/**
 * What a feed key reads once its lookups are followed: the field finally read
 * (`type`), a lookup the table's own check cannot follow (`deferred`), a field
 * the table lacks (`missing`), or a lookup that holds several values
 * (`several`, through a one-to-many or many-to-many link, or a chain too long).
 */
export type CalendarFeedFieldReading =
  | { readonly kind: 'field'; readonly field: FieldForCalendarFeed; readonly direct: boolean }
  | { readonly kind: 'missing' }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'several' }

/** Reads a key's field by name on one table. */
type FieldReader = (name: string) => CalendarFeedFieldReading

/** The table's own fields, a lookup left to the app's check. */
const ownFieldReader =
  (table: TableForCalendarFeed): FieldReader =>
  (name) => {
    const field = table.fields.find((candidate) => candidate.name === name)
    if (field === undefined) return { kind: 'missing' }
    return field.type === 'lookup' ? { kind: 'deferred' } : { kind: 'field', field, direct: true }
  }

/**
 * The field `name` of `tableName` finally reads, following each lookup through
 * its many-to-one or one-to-one link to the related table.
 */
export const readCalendarFeedField = (
  tables: ReadonlyArray<TableForCalendarFeed>,
  tableName: string,
  name: string,
  depth = 0
): CalendarFeedFieldReading => {
  const table = tables.find((candidate) => candidate.name === tableName)
  const field = table?.fields.find((candidate) => candidate.name === name)
  if (table === undefined || field === undefined) return { kind: 'missing' }
  if (field.type !== 'lookup') return { kind: 'field', field, direct: depth === 0 }
  const link = table.fields.find(
    (candidate) => candidate.name === field.relationshipField && candidate.type === 'relationship'
  )
  // A reverse lookup, a list link or a chain that loops holds several values.
  if (
    link === undefined ||
    !SINGLE_ROW_RELATIONS.has(link.relationType) ||
    depth >= MAX_FEED_LOOKUP_DEPTH
  ) {
    return { kind: 'several' }
  }
  return readCalendarFeedField(
    tables,
    String(link.relatedTable),
    String(field.relatedField),
    depth + 1
  )
}

const acceptedTypes = (key: FeedKey): ReadonlySet<string> => {
  if (key === 'start' || key === 'end') return CALENDAR_FEED_TIME_TYPES
  return key === 'url' ? CALENDAR_FEED_URL_TYPES : CALENDAR_FEED_TEXT_TYPES
}

/**
 * May the field read stand for the `key` of an event? A title may also be the
 * table's own link to one related row, read as that row's label.
 */
const isAccepted = (
  key: FeedKey,
  reading: { readonly field: FieldForCalendarFeed; readonly direct: boolean }
): boolean =>
  acceptedTypes(key).has(reading.field.type) ||
  (key === 'title' &&
    reading.direct &&
    reading.field.type === 'relationship' &&
    SINGLE_ROW_RELATIONS.has(reading.field.relationType))

/** The problem with one key of the feed, or `undefined` when it names an acceptable field. */
const checkKey = (
  read: FieldReader,
  key: FeedKey,
  name: string | undefined
): ValidationError | undefined => {
  if (name === undefined) return undefined
  const path = ['calendarFeed', key]
  const reading = read(name)
  if (reading.kind === 'deferred') return undefined
  if (reading.kind === 'missing') {
    return { message: `calendarFeed.${key} '${name}' names no field of the table`, path }
  }
  if (reading.kind === 'several') {
    return {
      message: `calendarFeed.${key} '${name}' is a lookup through a one-to-many or many-to-many relationship; it holds several values and an event's ${key} is one value, read through a many-to-one or one-to-one relationship`,
      path,
    }
  }
  return isAccepted(key, reading)
    ? undefined
    : {
        message: `calendarFeed.${key} '${name}' is a ${reading.field.type} field; an event's ${key} is read from ${KIND_LABEL[key]}`,
        path,
      }
}

/** `end` must be the same kind as `start`: a day range or an instant range, never a mix. */
const checkEndMatchesStart = (
  read: FieldReader,
  feed: NonNullable<TableForCalendarFeed['calendarFeed']>
): ValidationError | undefined => {
  if (feed.end === undefined) return undefined
  const start = read(feed.start)
  const end = read(feed.end)
  if (start.kind !== 'field' || end.kind !== 'field') return undefined
  return start.field.type === end.field.type
    ? undefined
    : {
        message: `calendarFeed.end '${feed.end}' is a ${end.field.type} field and calendarFeed.start '${feed.start}' a ${start.field.type} field; an event starts and ends on fields of the same type`,
        path: ['calendarFeed', 'end'],
      }
}

/** Every key of the feed judged by `read`, then `end` against `start`. */
const checkFeed = (
  read: FieldReader,
  feed: NonNullable<TableForCalendarFeed['calendarFeed']>
): ValidationError | undefined =>
  checkKey(read, 'start', feed.start) ??
  checkKey(read, 'end', feed.end) ??
  checkKey(read, 'title', feed.title) ??
  checkKey(read, 'description', feed.description) ??
  checkKey(read, 'location', feed.location) ??
  checkKey(read, 'url', feed.url) ??
  checkEndMatchesStart(read, feed)

/**
 * Every key of `calendarFeed` must name a field of the table of an accepted
 * kind, and `end` the same kind as `start`. A key naming a lookup is left to
 * {@link validateAllCalendarFeeds}.
 *
 * @returns the first problem, or `undefined` when the table declares no feed
 *   or its feed is acceptable.
 */
export const validateCalendarFeed = (table: TableForCalendarFeed): ValidationError | undefined => {
  const feed = table.calendarFeed
  return feed === undefined ? undefined : checkFeed(ownFieldReader(table), feed)
}

/**
 * Every table's feed, its lookups followed to the field they finally read: a
 * lookup through a many-to-one or one-to-one link is judged by that field, one
 * through a one-to-many or many-to-many link is refused.
 *
 * @returns `true`, or the first problem's message, prefixed with its table.
 */
export const validateAllCalendarFeeds = (app: {
  readonly tables?: ReadonlyArray<TableForCalendarFeed> | undefined
}): true | string => {
  const tables = app.tables ?? []
  const refusal = tables.flatMap((table) => {
    const feed = table.calendarFeed
    if (feed === undefined || table.name === undefined) return []
    const tableName = table.name
    const error = checkFeed((name) => readCalendarFeedField(tables, tableName, name), feed)
    return error === undefined ? [] : [`Table '${tableName}': ${error.message}`]
  })[0]
  return refusal ?? true
}
