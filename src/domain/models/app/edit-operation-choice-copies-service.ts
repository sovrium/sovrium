/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The details an app fills from one another: the message prepared from a step
 * takes the kind of that step. Such a pair offers the same choices, and has to:
 * a choice only one of them knows is refused when the app copies it. Two lists
 * that only look alike are left alone; what makes a pair is the same choices
 * AND something of the app writing the one from the other.
 */

import { arrayOf, isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { escapeRegExp } from '@/domain/kernel/sanitize/escape-regexp'
import type { DetailName } from './edit-operation-detail-uses-service'

type Node = Readonly<Record<string, unknown>>

/** A detail, and its choices as one text to compare. */
interface Listed extends DetailName {
  readonly choices: string
}

const choicesOf = (field: Node): string | undefined => {
  const options = arrayOf(field['options'])
  return options.length === 0
    ? undefined
    : JSON.stringify(options.map((option) => (isRecord(option) ? option['value'] : option)))
}

/** Every detail of the app with choices. */
const listedIn = (doc: Node): readonly Listed[] =>
  arrayOf(doc['tables'])
    .filter(isRecord)
    .flatMap((table) =>
      arrayOf(table['fields'])
        .filter(isRecord)
        .flatMap((field) => {
          const choices = choicesOf(field)
          return choices === undefined
            ? []
            : [{ table: String(table['name']), field: String(field['name']), choices }]
        })
    )

/** What writes `to` from `from`: in the text of a step, or as one value of a mapping. */
const isFilling = (key: string, text: string, from: string, to: string): boolean => {
  const [read, written] = [from, to].map(escapeRegExp)
  return (
    (key === to && new RegExp(String.raw`\.${read}(?:\.raw)?\s*(?:\}\}|$)`).test(text)) ||
    new RegExp(String.raw`(?:^|[\s{,'"])${written}['"]?\s*:\s*[\w$.?!]+\.${read}(?!\w)`).test(text)
  )
}

const isFilledUnder = (node: unknown, key: string, from: string, to: string): boolean => {
  if (typeof node === 'string') return isFilling(key, node, from, to)
  if (Array.isArray(node)) return node.some((each) => isFilledUnder(each, key, from, to))
  return (
    isRecord(node) &&
    Object.entries(node).some(([under, value]) => isFilledUnder(value, under, from, to))
  )
}

/** Whether one part of the app names both kinds of thing and writes the one detail from the other. */
const isCopied = (parts: readonly Said[], one: DetailName, other: DetailName): boolean =>
  parts.some(
    ({ part, text }) =>
      [one.table, other.table].every((table) =>
        new RegExp(String.raw`['"]${escapeRegExp(table)}\\?['"]`).test(text)
      ) &&
      (isFilledUnder(part, '', one.field, other.field) ||
        isFilledUnder(part, '', other.field, one.field))
  )

/** A part of the app, and all it says. */
interface Said {
  readonly part: unknown
  readonly text: string
}

/** The details that share the choices of `detail`, itself left out, near ones first. */
export const copiesOf = (doc: unknown, detail: DetailName): readonly DetailName[] => {
  if (!isRecord(doc)) return []
  const all = listedIn(doc)
  const isSame = (one: DetailName, other: DetailName): boolean =>
    one.table === other.table && one.field === other.field
  const own = all.find((each) => isSame(each, detail))
  const alike = all.filter((each) => each.choices === own?.choices && !isSame(each, detail))
  if (alike.length === 0) return []
  const parts = ['automations', 'pages', 'components', 'forms'].flatMap((key) =>
    arrayOf(doc[key]).map((part) => ({ part, text: JSON.stringify(part) }))
  )
  const reach = (known: readonly DetailName[]): readonly DetailName[] => {
    const next = alike.filter(
      (each) =>
        !known.some((one) => isSame(one, each)) && known.some((one) => isCopied(parts, one, each))
    )
    return next.length === 0 ? known : reach([...known, ...next])
  }
  return reach([detail])
    .slice(1)
    .map(({ table, field }) => ({ table, field }))
}
