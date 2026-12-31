/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The spec and story ids of `bun run template:merge`: what the folded template holds, what a
 * person said survives, and the number each survivor takes. Pure.
 *
 * Both templates number from 001, so an id is never renamed by its prefix: each survivor takes
 * the next free number of the target, in its old order, and every pointer to it goes through
 * the one map built here. An id nobody kept is never written as another id.
 */

import { escapeRegExp } from '@/domain/kernel/sanitize/escape-regexp'

/** A story section of a `stories.md`: its heading line up to the next one. */
export interface StorySection {
  /** `US-TEMPLATE-TOOLO-003`. */
  readonly id: string
  readonly title: string
  /** 0-based line of its heading. */
  readonly start: number
  /** Its lines, without the rule that parts it from the next story. */
  readonly lines: readonly string[]
  /** The numbered spec ids its criteria tables open a row with. */
  readonly specs: readonly string[]
}

export interface SpecTitle {
  readonly id: string
  readonly title: string
}

/** What a person said survives: every numbered id, some of them, or none. */
export type Keep = 'all' | ReadonlySet<string>

const upper = (dir: string): string => escapeRegExp(dir.toUpperCase())

/**
 * Every id written for the template of a directory: `[whole, kind, area, number]`. The area is
 * `''` or `-VEW`; the number is absent from a regression's id and from a bare family.
 */
export const idsOf = (dir: string): RegExp =>
  new RegExp(
    `(?<![A-Z0-9-])(APP|US)-TEMPLATE-${upper(dir)}((?:-[A-Z][A-Z0-9]*)*)(?:-(\\d{3,}))?(?![A-Z0-9])`,
    'g'
  )

/** The story sections of a `stories.md`, in order. */
export const storySections = (text: string, dir: string): readonly StorySection[] => {
  const lines = text.split('\n')
  const headings = lines.flatMap((line, index) => (line.startsWith('## ') ? [index] : []))
  return headings.flatMap((start, nth) => {
    const heading = new RegExp(`^## (US-TEMPLATE-${upper(dir)}[A-Z0-9-]*-\\d{3,}): (.*)$`).exec(
      lines[start] ?? ''
    )
    if (heading === null) return []
    const body = lines.slice(start, headings[nth + 1] ?? lines.length)
    const end = body.findLastIndex((line) => line.trim() !== '' && line.trim() !== '---')
    const own = body.slice(0, end + 1)
    const row = new RegExp(`^\\|\\s*\`?(APP-TEMPLATE-${upper(dir)}[A-Z0-9-]*-\\d{3,})\`?\\s*\\|`)
    return [
      {
        id: heading[1] ?? '',
        title: heading[2] ?? '',
        start,
        lines: own,
        specs: own.flatMap((line) => row.exec(line)?.[1] ?? []),
      },
    ]
  })
}

/** The numbered tests a spec file declares, by the title each opens with. */
export const specTitles = (text: string, dir: string): readonly SpecTitle[] =>
  [
    ...text.matchAll(
      new RegExp(
        `\\btest(?:\\.(?!step\\b|describe\\b)\\w+)*\\(\\s*(['"\`])(APP-TEMPLATE-${upper(dir)}[A-Z0-9-]*-\\d{3,}): ((?:(?!\\1).)*)`,
        'g'
      )
    ),
  ].map(([, , id = '', title = '']) => ({ id, title }))

/** The `@regression` ids a spec file declares. */
export const regressionIds = (text: string, dir: string): readonly string[] => [
  ...new Set(
    [
      ...text.matchAll(
        new RegExp(`['"\`](APP-TEMPLATE-${upper(dir)}(?:-[A-Z0-9]+)*-REGRESSION): `, 'g')
      ),
    ].map(([, id = '']) => id)
  ),
]

/**
 * The survivors a person listed: one id opening each line, whatever follows it. A blank line
 * and one that opens with `#` say nothing.
 */
export const parseKeepList = (
  text: string
): { readonly keep: ReadonlySet<string> } | { readonly error: string } => {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
  const ids = lines.map((line) => /^(?:APP|US)-TEMPLATE-[A-Z0-9-]+/.exec(line)?.[0])
  const wrong = lines.find((_line, index) => ids[index] === undefined)
  return wrong === undefined
    ? { keep: new Set(ids.filter((id) => id !== undefined)) }
    : { error: `the keep list opens a line with no id: ${wrong}` }
}

/** Why a keep list cannot be followed. */
export const keepRefusals = (
  keep: Keep,
  sections: readonly StorySection[],
  specs: readonly SpecTitle[]
): readonly string[] => {
  if (keep === 'all') return []
  const known = new Set([
    ...sections.flatMap(({ id, specs: rows }) => [id, ...rows]),
    ...specs.map(({ id }) => id),
  ])
  return [...keep].flatMap((id) => {
    if (id.endsWith('-REGRESSION')) return [`${id}: a regression is rebuilt, never kept`]
    if (!known.has(id)) return [`${id} is no spec or story of the folded template`]
    const story = sections.find(({ specs: rows }) => rows.includes(id))
    return story === undefined || keep.has(story.id)
      ? []
      : [`${id} survives and its story ${story.id} does not: keep both or neither`]
  })
}

const numbered = (id: string): readonly [string, number] => {
  const at = id.lastIndexOf('-')
  return [id.slice(0, at), Number(id.slice(at + 1))]
}

/** The highest number each family of a template's ids reaches, over some texts. */
export const highestIds = (texts: Iterable<string>, dir: string): ReadonlyMap<string, number> => {
  const highest = new Map<string, number>()
  for (const text of texts) {
    for (const [id, , , digits] of text.matchAll(idsOf(dir))) {
      if (digits === undefined) continue
      const [family, number] = numbered(id)
      highest.set(family, Math.max(highest.get(family) ?? 0, number))
    }
  }
  return highest
}

/** `APP-TEMPLATE-TOOLO-VEW` under the target's name. */
const familyUnder = (family: string, dir: string, target: string): string =>
  family.replace(`-TEMPLATE-${dir.toUpperCase()}`, `-TEMPLATE-${target.toUpperCase()}`)

/** The id each survivor takes: after the target's highest, in the survivors' own order. */
export const renumber = (
  survivors: readonly string[],
  highest: ReadonlyMap<string, number>,
  dir: string,
  target: string
): ReadonlyMap<string, string> => {
  const families = Map.groupBy([...new Set(survivors)], (id) => numbered(id)[0])
  return new Map(
    [...families].flatMap(([family, ids]) => {
      const next = familyUnder(family, dir, target)
      const first = (highest.get(next) ?? 0) + 1
      return ids
        .toSorted((a, b) => numbered(a)[1] - numbered(b)[1])
        .map((id, index) => [id, `${next}-${String(first + index).padStart(3, '0')}`] as const)
    })
  )
}

/** A regression keeps its area under the target's name, unless the target has one there. */
export const renameRegressions = (
  ids: readonly string[],
  taken: ReadonlySet<string>,
  dir: string,
  target: string
): ReadonlyMap<string, string> =>
  new Map(
    ids
      .map((id) => [id, familyUnder(id, dir, target)] as const)
      .filter(([, renamed]) => !taken.has(renamed))
  )

/** `A-011..020`: a run of ids by its first one and its length. */
const span = (id: string, length: number): string =>
  length === 1
    ? id
    : `${id}..${String(numbered(id)[1] + length - 1).padStart(id.length - id.lastIndexOf('-') - 1, '0')}`

/** The map as runs of consecutive ids: `A-011..020 -> B-070..079`. */
export const idRuns = (map: ReadonlyMap<string, string>): readonly string[] => {
  const runs: { from: string; to: string; length: number }[] = []
  for (const [from, to] of map) {
    const [family, number] = numbered(from)
    const last = runs.at(-1)
    if (last !== undefined) {
      const [lastFamily, first] = numbered(last.from)
      if (family === lastFamily && number === first + last.length) {
        last.length += 1
        continue
      }
    }
    runs.push({ from, to, length: 1 })
  }
  return runs.map(({ from, to, length }) => `${span(from, length)} -> ${span(to, length)}`)
}

/** Why a line that holds an id is left to a person. */
export type IdHold = 'droppedId' | 'regression' | 'idRange'

/** `A-048, -049`, `A-063 and 064`, `A-002 to 012`: numbers that lean on the id before them. */
const SHORTHAND =
  /^[`*]*\s*(?:,|to\b|and\b|or\b|&|\/|\.\.+|…|–|—|-)\s*(?:and\s+|or\s+)?[`*]*-?\d{3}(?!\d)/

/** Rewrite the folded ids of one line, or say why the line cannot be. */
export const rewriteIds = (
  line: string,
  map: ReadonlyMap<string, string>,
  dir: string
): { readonly line: string; readonly count: number } | { readonly hold: IdHold } => {
  const holds: IdHold[] = []
  let count = 0
  const words = line.replaceAll(idsOf(dir), (id, _kind, _area, digits, at: number) => {
    const next = map.get(id)
    if (next === undefined) {
      holds.push(
        id.endsWith('-REGRESSION') ? 'regression' : digits === undefined ? 'idRange' : 'droppedId'
      )
      return id
    }
    if (SHORTHAND.test(line.slice(at + id.length))) holds.push('idRange')
    count += 1
    return next
  })
  // The same ids as Markdown anchors, which open a heading's slug.
  const anchors = words.replaceAll(
    new RegExp(`#((?:app|us)-template-${escapeRegExp(dir)}(?:-[a-z][a-z0-9]*)*?)-(\\d{3,})`, 'g'),
    (anchor, family: string, digits: string) => {
      const next = map.get(`${family}-${digits}`.toUpperCase())
      if (next === undefined) {
        holds.push('droppedId')
        return anchor
      }
      count += 1
      return `#${next.toLowerCase()}`
    }
  )
  const [hold] = holds
  return hold === undefined ? { line: anchors, count } : { hold }
}
