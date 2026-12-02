/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A repeating group posted without JavaScript: its add and remove buttons post
 * the page back, which is drawn again with one row more or less, every answer
 * kept and nothing submitted. A page drawn again after any post is drawn with
 * as many rows as were posted, named to the page's GET by one header the
 * server sends itself (`x-sovrium-form-rows: attendees=3`); a visitor sending
 * it can only ask for empty rows, never past the group's `maxRows`.
 */

import { repeatGroupsOf } from '@/domain/models/app/forms/form-repeat-service'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/** The header a page drawn again is asked with, naming each group's rows. */
export const REPEAT_ROWS_HEADER = 'x-sovrium-form-rows'

/** The keys a group's add and remove buttons post under (`form-repeat-group.tsx`). */
const ADD_KEY = '$repeatAdd'
const REMOVE_KEY = '$repeatRemove'

/** A page key of a row's answer: `<group>.<index>.<column>`. */
const ROW_KEY = /^([a-z][a-z0-9_]{0,62})\.(\d{1,2})\.([A-Za-z_][A-Za-z0-9_]*)$/

/** How many rows each group's posted page keys name: one past the highest index. */
const rowCountsOf = (
  answers: Readonly<Record<string, unknown>>
): Readonly<Record<string, number>> =>
  Object.keys(answers).reduce<Readonly<Record<string, number>>>((counts, key) => {
    const match = ROW_KEY.exec(key)
    if (match === null) return counts
    const group = match[1]!
    return { ...counts, [group]: Math.max(counts[group] ?? 0, Number(match[2]) + 1) }
  }, {})

/** The header naming each group's posted rows, or nothing when no row was posted. */
export const repeatRowsHeaderOf = (
  answers: Readonly<Record<string, unknown>>
): string | undefined => {
  const counts = Object.entries(rowCountsOf(answers))
  return counts.length === 0 ? undefined : counts.map(([group, n]) => `${group}=${n}`).join(',')
}

/** The rows a page's request asks each group drawn with, read from its header. */
export const requestedRowCountsOf = (c: Context): Readonly<Record<string, number>> =>
  Object.fromEntries(
    (c.req.header(REPEAT_ROWS_HEADER) ?? '').split(',').flatMap((entry) => {
      const match = /^([a-z][a-z0-9_]{0,62})=(\d{1,2})$/.exec(entry.trim())
      return match === null ? [] : [[match[1]!, Number(match[2])] as const]
    })
  )

/** The answers less every row of `index` in `group`, the rows after it moved up one. */
const withoutRow = (
  answers: Readonly<Record<string, unknown>>,
  group: string,
  index: number
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(answers).flatMap(([key, value]) => {
      const match = ROW_KEY.exec(key)
      if (match === null || match[1] !== group) return [[key, value] as const]
      const at = Number(match[2])
      if (at === index) return []
      return [[at > index ? `${group}.${String(at - 1)}.${match[3]!}` : key, value] as const]
    })
  )

/**
 * The answers a row change asks the page drawn again with: one empty row more
 * for an add, one row less for a remove; `undefined` when the post names
 * neither (a submission) or a group the form does not declare.
 */
export const rowChangeOf = (
  form: Readonly<Form>,
  body: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> | undefined => {
  const { [ADD_KEY]: added, [REMOVE_KEY]: removed, ...answers } = body
  const groups = repeatGroupsOf(form)
  const addTo = groups.find((group) => group.name === added)
  if (addTo !== undefined) {
    const next = rowCountsOf(answers)[addTo.name] ?? 1
    const first = addTo.fields[0]?.column ?? ''
    return { ...answers, [`${addTo.name}.${String(next)}.${first}`]: '' }
  }
  const [group, index] = typeof removed === 'string' ? removed.split('.') : []
  if (!groups.some((candidate) => candidate.name === group) || !/^\d{1,2}$/.test(index ?? '')) {
    return undefined
  }
  return withoutRow(answers, group!, Number(index))
}
