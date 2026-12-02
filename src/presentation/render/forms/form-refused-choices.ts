/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The choices of a form posted without JavaScript and refused, drawn again as
 * they were posted (`form-refused-markup.ts` draws the rest):
 *
 *  - every radio and checkbox the browser could post is checked when its value
 *    was posted under its name and unchecked otherwise — a scale's number, a
 *    matrix statement's columns (posted under `name[row]`), a ranking's "Keep
 *    this order" box;
 *  - every ranking lists its options in the order posted, numbered again, its
 *    first Move up and last Move down disabled, so a shuffled ranking is never
 *    shuffled again under the respondent.
 *
 * The markup it reads is the server's own (`RankingInput`, `MatrixInput`), so
 * an attribute is found by the way React writes it.
 */

import { decodeHtmlEntities } from '@/domain/kernel/sanitize/html-entity-decoding'

/** The values posted under `name`, as texts; none when it was not posted. */
const postedValues = (answers: Readonly<Record<string, unknown>>, name: string): string[] => {
  if (!Object.hasOwn(answers, name)) return []
  const value = answers[name]
  return (Array.isArray(value) ? value : [value]).flatMap((entry) =>
    typeof entry === 'string' ? [entry] : []
  )
}

/** The value of `attribute` on an opening tag, read back; `undefined` when absent. */
const attributeOf = (tag: string, attribute: string): string | undefined => {
  const match = new RegExp(`\\s${attribute}="([^"]*)"`).exec(tag)
  return match?.[1] === undefined ? undefined : decodeHtmlEntities(match[1])
}

/** `tag` with its boolean `attribute` present or absent. */
const withFlag = (tag: string, attribute: string, present: boolean): string => {
  const bare = tag.replace(new RegExp(`\\s${attribute}(="[^"]*")?(?=[\\s/>])`), '')
  if (!present) return bare
  const close = bare.endsWith('/>') ? bare.length - 2 : bare.length - 1
  return `${bare.slice(0, close)} ${attribute}=""${bare.slice(close)}`
}

/** A radio or checkbox tag checked as posted; any other tag, and a disabled one, as drawn. */
const checkedAsPosted = (tag: string, answers: Readonly<Record<string, unknown>>): string => {
  if (!/\stype="(radio|checkbox)"/.test(tag) || /\sdisabled(="[^"]*")?(?=[\s/>])/.test(tag)) {
    return tag
  }
  const name = attributeOf(tag, 'name')
  if (name === undefined) return tag
  const value = attributeOf(tag, 'value') ?? 'on'
  return withFlag(tag, 'checked', postedValues(answers, name).includes(value))
}

/** One item of a ranking: its markup, and the option value its hidden input posts. */
interface RankingItem {
  readonly html: string
  readonly value: string | undefined
}

/** An item renumbered for `index` of `count`: its place, and its two buttons' ends. */
const settledItem = (html: string, index: number, count: number): string =>
  html
    .replace(/(data-ranking-position=""[^>]*>)\d+/, `$1${index + 1}`)
    .replace(/<button\b[^>]*data-ranking-move="(up|down)"[^>]*>/g, (button, way: string) =>
      withFlag(button, 'disabled', way === 'up' ? index === 0 : index === count - 1)
    )

/** A ranking list's items in the order posted under its options' name, any not posted after. */
const reorderedList = (list: string, answers: Readonly<Record<string, unknown>>): string => {
  const open = list.indexOf('>') + 1
  const close = list.lastIndexOf('</ol>')
  const items: RankingItem[] = Array.from(
    list.slice(open, close).matchAll(/<li\b[\s\S]*?<\/li>/g),
    (m) => ({
      html: m[0],
      value: /type="hidden"[^>]*\svalue="([^"]*)"/.exec(m[0])?.[1],
    })
  )
  const name = /type="hidden"[^>]*\sname="([^"]*)"/.exec(list)?.[1]
  const posted = name === undefined ? [] : postedValues(answers, decodeHtmlEntities(name))
  if (items.length === 0 || posted.length === 0) return list
  const placed = posted.flatMap((value) =>
    items.filter((item) => item.value !== undefined && decodeHtmlEntities(item.value) === value)
  )
  const ordered = [...placed, ...items.filter((item) => !placed.includes(item))]
  const body = ordered.map((item, index) => settledItem(item.html, index, ordered.length)).join('')
  return `${list.slice(0, open)}${body}${list.slice(close)}`
}

/** A form's markup with its choices checked, and its rankings ordered, as posted. */
export const choicesAsPosted = (
  formHtml: string,
  answers: Readonly<Record<string, unknown>>
): string =>
  formHtml
    .replace(/<input\b[^>]*>/g, (tag) => checkedAsPosted(tag, answers))
    .replace(/<ol\b[^>]*data-ranking-list=""[^>]*>[\s\S]*?<\/ol>/g, (list) =>
      reorderedList(list, answers)
    )
