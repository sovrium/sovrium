/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A client-fetching `list`'s body (`listDisplay.itemTemplate.body`), judged
 * for its reader on the server before the list reaches her page.
 *
 * A body draws a field WHOLE under each row, so a reader who may not read that
 * field, or reads it masked, is served a list with no body at all: the key
 * leaves the item template and the island props, so neither the field's name
 * nor any of its values is in her page. Every other entry of the item template
 * printing a field she may not read leaves it the same way, as a grid drops
 * the column. Every later read the island makes goes
 * through the records API, which applies the same field rules, and the island
 * only ever draws a body its template still names.
 *
 * The server prepares each row's body for display (`list-body-display.ts`):
 * the element the row draws, a `rich-text` value cleaned by the sanitiser's
 * record profile, cut past the bound and its headings two levels lower, any
 * other as its text. The first page's bodies are prepared here, into the
 * island props; every later page the list reads carries them too, through the
 * records API's `listBody` parameter (`api/tables/list-body-param.ts`). The
 * browser only inserts the prepared HTML; it never sanitises.
 *
 * A first page holding every value its items print is SETTLED: it carries
 * the time it was read (`at`), and the island takes it as its first read
 * instead of reading it again on mount (`use-records-query.ts`). A list
 * following its table live is never settled: it reads once mounted, so no
 * change made between the server's read and its feed opening is lost.
 */

import { roleWithNoSession } from '@/domain/models/app/auth/anonymous-grant-service'
import { listBodyField } from '@/domain/models/app/pages/components/component-types/data/list/list-body-validation'
import { scopedTokensIn } from '@/domain/models/app/pages/substitute-record-vars'
import {
  isFieldReadableByCaller,
  unmaskedFieldReader,
} from '@/domain/models/app/tables/field-read-filter-service'
import { isListIslandMode } from '@/presentation/render/registry/list-island-mode'
import { componentField, keyOf, rewriteComponent, tableBindingOf } from './component-rewrite'
import { DRAWN_CONTENT_KEY, withDrawnList, type DrawnRows } from './drawn-island-content'
import { LIST_BODY_KEY, listBodyHtml, listBodyText } from './list-body-display'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'

type Row = Readonly<Record<string, unknown>>
type ListReader = Parameters<typeof withDrawnList>[1]

/** The declared type of `field` on `table`, or `undefined` when either is unknown. */
export const bodyFieldType = (
  tables: Tables | undefined,
  table: unknown,
  body: unknown
): string | undefined => {
  const field = listBodyField(body)
  const declared = (tables ?? []).find((candidate) => candidate.name === table)
  return declared?.fields.find((candidate) => candidate.name === field)?.type
}

/** The item template rewritten by `narrow`, written back where the list carries it. */
const withTemplate = (component: Component, narrow: (template: Row) => Row): Component => {
  const rewrite = (display: unknown): unknown => {
    const template = keyOf(display, 'itemTemplate')
    if (typeof template !== 'object' || template === null) return display
    return { ...(display as Row), itemTemplate: narrow(template as Row) }
  }
  const props = (component.props ?? {}) as Row
  return rewriteComponent(component, {
    listDisplay: rewrite(componentField(component, 'listDisplay')),
    ...(props['_listDisplay'] === undefined
      ? {}
      : { props: { ...props, _listDisplay: rewrite(props['_listDisplay']) } }),
  })
}

/** The `$record.` fields one entry of an item template prints. */
const recordFieldsOf = (value: unknown): readonly string[] =>
  typeof value === 'string'
    ? scopedTokensIn(value)
        .filter((token) => token.namespace === 'record')
        .map((token) => token.field)
    : []

/**
 * The entries of `template` its reader may see: an entry printing a field she
 * may not read is left out, as a grid drops the column; the body unless she
 * reads every field it names whole; a metadata entry whose field she may not
 * read, and the metadata list once none is left.
 */
const readableEntries = (
  template: Row,
  reads: { readonly field: (name: string) => boolean; readonly whole: (name: string) => boolean }
): readonly (readonly [string, unknown])[] =>
  Object.entries(template).flatMap(([key, value]): readonly (readonly [string, unknown])[] => {
    if (key === 'metadata' && Array.isArray(value)) {
      const kept = value.filter((entry) => reads.field(String(keyOf(entry, 'field'))))
      return kept.length === 0 ? [] : [[key, kept]]
    }
    const fields = recordFieldsOf(value)
    if (key === 'body') return fields.length > 0 && fields.every(reads.whole) ? [[key, value]] : []
    return fields.every(reads.field) ? [[key, value]] : []
  })

/**
 * The list as its reader may see it: each entry of its item template that
 * prints a field she may not read left out (`readableEntries`), so neither the
 * field's name nor any of its values is in her page; unchanged, by reference,
 * when she reads every field it prints. A list naming no table keeps no body.
 */
function withReadableTemplate(component: Component, reader: ListReader): Component {
  const template = keyOf(componentField(component, 'listDisplay'), 'itemTemplate')
  if (typeof template !== 'object' || template === null) return component
  const table = tableBindingOf(component)?.table
  if (typeof table !== 'string') {
    return keyOf(template, 'body') === undefined
      ? component
      : withTemplate(component, ({ body: _body, ...kept }) => kept)
  }
  const { session, app } = reader
  const caller =
    session === undefined
      ? { role: roleWithNoSession(app) }
      : { role: session.role, groups: session.groups ?? [] }
  const reads = {
    field: (name: string) => isFieldReadableByCaller(app, table, caller, name),
    whole: unmaskedFieldReader(app, table, caller),
  }
  const kept = readableEntries(template as Row, reads)
  const unchanged =
    kept.length === Object.keys(template).length &&
    kept.every(([key, value]) => value === (template as Row)[key])
  return unchanged
    ? component
    : withTemplate(component, (own) => Object.fromEntries(readableEntries(own, reads)))
}

/**
 * One drawn record with its body prepared as its row draws it (`LIST_BODY_KEY`);
 * `cleaned` when its rich text was served by the records API, cleaned on read.
 */
export const withListBody = (
  record: Row,
  field: string,
  richText: boolean,
  cleaned = false
): Row => {
  const value = richText ? record[field] : listBodyText(record, field)
  const html = listBodyHtml(value, richText, { cleaned })
  return html === undefined ? record : { ...record, [LIST_BODY_KEY]: html }
}

/** The drawn first page with its body drawn as each row shows it, when the list draws one. */
function withDrawnBodies(component: Component, app: App): Component {
  const props = (component.props ?? {}) as Row
  const drawn = props[DRAWN_CONTENT_KEY] as DrawnRows | undefined
  const body = keyOf(keyOf(componentField(component, 'listDisplay'), 'itemTemplate'), 'body')
  const field = listBodyField(body)
  if (drawn === undefined || field === undefined) return component
  const richText = bodyFieldType(app.tables, tableBindingOf(component)?.table, body) === 'rich-text'
  // The raw value is sent only when another slot of the row prints it.
  const { body: _body, ...slots } = keyOf(
    componentField(component, 'listDisplay'),
    'itemTemplate'
  ) as Row
  const keepRaw = printedFieldsOf(slots).includes(field)
  const records = drawn.records.map((record) => {
    const { [field]: raw, ...rest } = withListBody(record, field, richText)
    return keepRaw ? { ...rest, [field]: raw } : rest
  })
  return rewriteComponent(component, {
    props: { ...props, [DRAWN_CONTENT_KEY]: { ...drawn, records } },
  })
}

/** Field types whose value is one plain value the records API serves as the server read it. */
const PLAIN_FIELD_TYPES: ReadonlySet<string> = new Set([
  'single-line-text',
  'long-text',
  'rich-text',
  'email',
  'url',
  'phone-number',
  'integer',
  'number',
  'decimal',
  'currency',
  'percentage',
  'rating',
  'duration',
  'checkbox',
  'date',
  'datetime',
  'time',
  'single-select',
  'status',
  'autonumber',
])

/** The fields an item template prints: its `$record.` tokens and its metadata fields. */
const printedFieldsOf = (template: unknown): readonly string[] => [
  ...scopedTokensIn(JSON.stringify(template ?? {}))
    .filter((token) => token.namespace === 'record')
    .map((token) => token.field),
  ...((keyOf(template, 'metadata') as readonly unknown[] | undefined) ?? []).map((entry) =>
    String(keyOf(entry, 'field'))
  ),
]

/**
 * Whether the island may take the drawn page as its first read: the list
 * acts on no item (a click or a selection reads more
 * of a record than its printed values), and every field its items print holds
 * one plain value.
 */
function isSettled(component: Component, app: App): boolean {
  if ((['onRowClick', 'publishes'] as const).some((key) => componentField(component, key))) {
    return false
  }
  const table = app.tables?.find((candidate) => candidate.name === tableBindingOf(component)?.table)
  const template = keyOf(componentField(component, 'listDisplay'), 'itemTemplate')
  const fields = printedFieldsOf(template)
  return (
    table !== undefined &&
    fields.length > 0 &&
    fields.every((name) => {
      const type = table.fields.find((field) => field.name === name)?.type
      return type !== undefined && PLAIN_FIELD_TYPES.has(type)
    })
  )
}

/** The drawn first page stamped with the time it was read, when the island may take it as read. */
function withSettledDrawn(component: Component, app: App, now: number): Component {
  const props = (component.props ?? {}) as Row
  const drawn = props[DRAWN_CONTENT_KEY] as DrawnRows | undefined
  if (drawn === undefined || !isSettled(component, app)) return component
  return rewriteComponent(component, {
    props: { ...props, [DRAWN_CONTENT_KEY]: { ...drawn, at: now } },
  })
}

/**
 * A client-fetching `list` carrying its first page (`withDrawnList`), its body
 * judged for its reader and drawn as each row shows it, and the page stamped
 * settled when the island may take it as read. Any other component is handed
 * to `withDrawnList` as it is.
 */
export async function withListDrawn(component: Component, reader: ListReader): Promise<Component> {
  if (!isListIslandMode(component)) return withDrawnList(component, reader)
  const drawn = await withDrawnList(withReadableTemplate(component, reader), reader)
  return withSettledDrawn(withDrawnBodies(drawn, reader.app), reader.app, Date.now())
}
