/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The parts of a template that stand on a field closed to the page's reader:
 * a component shown under a condition on one (`visibility.record`, a button's
 * `visibleWhen`), a line of a `description-list` about one. Such a part is left
 * out for her whatever its condition says, since an answer to it would be an
 * answer about the field.
 *
 * The fields closed to her ride on the record she is served
 * ({@link withClosedFields}), under a symbol: they follow it through every pass
 * that fills a template from it, and no serialisation of the record holds them.
 */

import { RECORD_NAMESPACE, scopedTokensIn } from '@/domain/models/app/pages/substitute-record-vars'

type Row = Readonly<Record<string, unknown>>

/** `true` for a field, or a dotted path starting at one, closed to the reader. */
export type IsClosed = (field: string) => boolean

const CLOSED_FIELDS: unique symbol = Symbol('fields closed to the reader')

type MarkedRow = Row & { readonly [CLOSED_FIELDS]?: ReadonlySet<string> }

/** `closed` asked by a field's name or by a path, whose first segment is the field. */
export const closedIn =
  (closed: ReadonlySet<string>): IsClosed =>
  (field) =>
    closed.has(field.split('.')[0] ?? field)

/**
 * `record` carrying the fields `closed` to its reader, less those it holds: a
 * role she has on this one record may open a field her account role does not,
 * and the record then carries it. The record itself when nothing is closed.
 */
export const withClosedFields = <R extends Row>(record: R, closed: ReadonlySet<string>): R => {
  const absent = new Set([...closed].filter((name) => record[name] === undefined))
  return absent.size === 0 ? record : { ...record, [CLOSED_FIELDS]: absent }
}

/** What `record` carries of {@link withClosedFields}, for a pass that builds it anew. */
export const closedMarkOf = (record: Row): object => {
  const closed = (record as MarkedRow)[CLOSED_FIELDS]
  return closed === undefined ? {} : { [CLOSED_FIELDS]: closed }
}

/** Whether a field of `record` is closed to its reader. */
export const closedOn = (record: Row): IsClosed =>
  closedIn((record as MarkedRow)[CLOSED_FIELDS] ?? new Set())

/** The entries of a `description-list`, none for any other node. */
const linesOf = (node: object | string): readonly unknown[] | undefined => {
  if (typeof node === 'string') return undefined
  const { type, items } = node as Row
  return type === 'description-list' && Array.isArray(items) ? items : undefined
}

/** The fields one entry is about: the one it names, else those its text prints. */
const fieldsDescribedBy = (item: unknown): readonly string[] => {
  if (typeof item !== 'object' || item === null) return []
  const { field, detail } = item as Row
  if (typeof field === 'string') return [field]
  if (typeof detail !== 'string') return []
  return scopedTokensIn(detail)
    .filter(({ namespace }) => namespace === RECORD_NAMESPACE)
    .map((token) => token.field)
}

/** Whether an entry says nothing but of closed fields; one that says another field stays. */
const isClosedLine = (item: unknown, isClosed: IsClosed): boolean => {
  const fields = fieldsDescribedBy(item)
  return fields.length > 0 && fields.every(isClosed)
}

/**
 * The fields a node is shown under a condition on: `gate`, its
 * `visibility.record`'s, and a button's `visibleWhen`. A `disabledWhen` is none:
 * the button is offered, and its press answered by its own write.
 */
const shownOn = (node: object, gate: string | undefined): readonly string[] => {
  const { type, visibleWhen } = node as Row
  const own = type === 'button' ? (visibleWhen as Row | undefined)?.['field'] : undefined
  return [gate, own].filter((field) => typeof field === 'string')
}

/**
 * Whether `node` stands on a closed field: a condition it is shown under
 * reads one, or it is a `description-list` left with no line.
 */
export const isClosedPart = (
  node: object,
  gate: string | undefined,
  isClosed: IsClosed
): boolean => {
  if (shownOn(node, gate).some(isClosed)) return true
  const items = linesOf(node) ?? []
  return items.length > 0 && items.every((item) => isClosedLine(item, isClosed))
}

/** A `description-list` less its lines about closed fields; the node itself when there is none. */
export const withOpenLines = <N extends object | string>(node: N, isClosed: IsClosed): N => {
  const items = linesOf(node)
  const open = items?.filter((item) => !isClosedLine(item, isClosed))
  if (open === undefined || open.length === items?.length) return node
  return Object.assign({}, node, { items: open })
}

/** Whether a node is one of the parts judged here, whatever is closed. */
export const standsOnFields = (node: object, gate: string | undefined): boolean =>
  shownOn(node, gate).length > 0 || (linesOf(node) ?? []).length > 0
