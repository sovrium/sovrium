/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The glossary against the whole app: every word stands for something the app
 * has, says something, and is said once; every rule is about something the app
 * has, or about nothing in particular.
 *
 * Refused, each at the path of what is wrong, the message naming the term:
 * a table, a field of that table, a page or form, or a role the app does not
 * have (with the nearest stored names it does have); `field` without `table`;
 * two targets; an entry with no meaning, no target and no `avoid`; a role in
 * an app nobody signs in to; the same term twice (compared as business names:
 * letter case and singular or plural ignored); an `avoid` word that is another
 * entry's term. A stale glossary misleads exactly the assistant it is for, so a
 * dangling word is refused like every other dangling reference.
 */

import {
  isSameBusinessName,
  nearestBusinessNames,
} from '@/domain/kernel/matching/business-name-match'
import { BUILT_IN_ROLES } from '@/domain/models/app/auth/roles/role'
import type { Glossary, GlossaryEntry, GlossaryTerm } from './glossary'

/** One refused glossary entry: where it sits, and why. */
export interface GlossaryIssue {
  readonly path: readonly (string | number)[]
  readonly issue: string
}

interface Named {
  readonly name: string
}

/** What the glossary is checked against. */
export interface GlossaryCheckedApp {
  readonly glossary?: Glossary | undefined
  readonly tables?:
    ReadonlyArray<Named & { readonly fields?: ReadonlyArray<Named> | undefined }> | undefined
  readonly pages?: ReadonlyArray<{ readonly name?: string | undefined }> | undefined
  readonly forms?: ReadonlyArray<{ readonly name?: string | undefined }> | undefined
  readonly auth?: { readonly roles?: ReadonlyArray<Named> | undefined } | undefined
}

type Path = readonly (string | number)[]

/** How a refusal names an entry: `term "Customer"` or `rule "We never…"`. */
const named = (entry: GlossaryEntry): string =>
  'term' in entry ? `term "${entry.term}"` : `rule "${entry.rule}"`

/** What a refusal says the entry does with its target: a word stands for it, a rule is about it. */
const verbOf = (entry: GlossaryEntry): string => ('term' in entry ? 'stands for' : 'is about')

/** "Did you mean "clients"?", or the names there are when none is near. */
const nearestWords = (said: string, known: readonly string[], what: string): string => {
  const near = nearestBusinessNames(said, known, 3)
  if (near.length > 0) return ` Did you mean "${near.join('", "')}"? Write that stored name.`
  return known.length === 0
    ? ` This app has no ${what}.`
    : ` The ${what} it has: ${known.slice(0, 10).join(', ')}.`
}

/** One target an entry names, and the names of its kind the app has. */
interface Lookup {
  readonly key: 'table' | 'field' | 'page' | 'role'
  readonly said: string | undefined
  readonly kind: string
  readonly known: readonly string[]
  readonly what: string
}

/** The refusal of a target the app does not have; `[]` when it has it or none is named. */
const unknownTarget = (entry: GlossaryEntry, at: Path, lookup: Lookup): readonly GlossaryIssue[] =>
  lookup.said === undefined || lookup.known.includes(lookup.said)
    ? []
    : [
        {
          path: [...at, lookup.key],
          issue: `Glossary ${named(entry)} ${verbOf(entry)} the ${lookup.kind} "${lookup.said}", which this app does not have.${nearestWords(lookup.said, lookup.known, lookup.what)}`,
        },
      ]

/** A word that says nothing beyond itself: no meaning, no target, no `avoid`. */
const saysNothing = (entry: GlossaryTerm): boolean =>
  entry.rule === undefined &&
  entry.meaning === undefined &&
  entry.table === undefined &&
  entry.page === undefined &&
  entry.role === undefined &&
  entry.field === undefined &&
  entry.avoid === undefined

/** The shape rules of one entry, judged alone. */
const shapeIssues = (entry: GlossaryEntry, at: Path): readonly GlossaryIssue[] => {
  const targets = [entry.table, entry.page, entry.role].filter((target) => target !== undefined)
  return [
    ...('term' in entry && entry.rule !== undefined
      ? [
          {
            path: [...at, 'rule'],
            issue: `Glossary term "${entry.term}" also holds a rule. An entry is a word or a rule, never both: write the rule as an entry of its own.`,
          },
        ]
      : []),
    ...('term' in entry && saysNothing(entry)
      ? [
          {
            path: at,
            issue: `Glossary term "${entry.term}" says nothing beyond its word. Say what it means (meaning), what it stands for (table, field, page or role), or the words the business avoids (avoid).`,
          },
        ]
      : []),
    ...(entry.field !== undefined && entry.table === undefined
      ? [
          {
            path: [...at, 'field'],
            issue: `Glossary ${named(entry)} names the field "${entry.field}" without its table. Add the table the field belongs to.`,
          },
        ]
      : []),
    ...(targets.length > 1
      ? [
          {
            path: at,
            issue: `Glossary ${named(entry)} ${verbOf(entry)} two things (table, page and role are one choice). Keep one; add a second entry for the other.`,
          },
        ]
      : []),
  ]
}

/** The target of one entry against what the app has. */
const targetIssues = (
  app: GlossaryCheckedApp,
  entry: GlossaryEntry,
  at: Path
): readonly GlossaryIssue[] => {
  const tables = app.tables ?? []
  const table = tables.find((candidate) => candidate.name === entry.table)
  const screens = [...(app.pages ?? []), ...(app.forms ?? [])].flatMap((screen) =>
    screen.name === undefined ? [] : [screen.name]
  )
  const tableNames = tables.map((candidate) => candidate.name)
  return [
    ...unknownTarget(entry, at, {
      key: 'table',
      said: entry.table,
      kind: 'table',
      known: tableNames,
      what: 'tables',
    }),
    ...(table === undefined
      ? []
      : unknownTarget(entry, at, {
          key: 'field',
          said: entry.field,
          kind: `field of ${table.name}`,
          known: (table.fields ?? []).map((field) => field.name),
          what: `fields in ${table.name}`,
        })),
    ...unknownTarget(entry, at, {
      key: 'page',
      said: entry.page,
      kind: 'page or form',
      known: screens,
      what: 'pages or forms',
    }),
    ...roleIssues(app, entry, at),
  ]
}

/** A role the app has, built-in or declared; none at all in an app nobody signs in to. */
const roleIssues = (
  app: GlossaryCheckedApp,
  entry: GlossaryEntry,
  at: Path
): readonly GlossaryIssue[] => {
  if (entry.role === undefined) return []
  if (app.auth === undefined)
    return [
      {
        path: [...at, 'role'],
        issue: `Glossary ${named(entry)} ${verbOf(entry)} the role "${entry.role}", but nobody signs in to this app, so it has no roles. Remove role, or add sign-in first.`,
      },
    ]
  const roles = [...BUILT_IN_ROLES, ...(app.auth.roles ?? []).map((role) => role.name)]
  return unknownTarget(entry, at, {
    key: 'role',
    said: entry.role,
    kind: 'role',
    known: roles,
    what: 'roles',
  })
}

/** Every word entry, at its index in the whole glossary. */
const termsOf = (
  glossary: Glossary
): ReadonlyArray<{ readonly entry: GlossaryTerm; readonly index: number }> =>
  glossary.flatMap((entry, index) => ('term' in entry ? [{ entry, index }] : []))

/** The rules between words: one term once, and no avoided word that is another's term. */
const crossIssues = (glossary: Glossary): readonly GlossaryIssue[] => {
  const terms = termsOf(glossary)
  return terms.flatMap(({ entry, index }) => {
    const earlier = terms
      .filter((other) => other.index < index)
      .map((other) => other.entry)
      .find((other) => isSameBusinessName(entry.term, other.term))
    const duplicate =
      earlier === undefined
        ? []
        : [
            {
              path: ['glossary', index, 'term'],
              issue: `Glossary term "${entry.term}" is already in the glossary as "${earlier.term}" (letter case and singular or plural are ignored). Merge them into one entry.`,
            },
          ]
    const avoided = (entry.avoid ?? []).flatMap((word, position) => {
      const owner = terms.find(
        (other) => other.index !== index && isSameBusinessName(word, other.entry.term)
      )?.entry
      return owner === undefined
        ? []
        : [
            {
              path: ['glossary', index, 'avoid', position],
              issue: `Glossary term "${entry.term}" avoids "${word}", which is the term of another entry ("${owner.term}"). Remove "${word}" from avoid.`,
            },
          ]
    })
    return [...duplicate, ...avoided]
  })
}

/**
 * Every refused glossary entry, in the order of the glossary; `[]` when it
 * passes or the app has none.
 *
 * Pure; `AppSchema` runs it as one of its checks, each issue reported at its
 * path under `glossary`.
 */
export const validateGlossaryReferences = (app: GlossaryCheckedApp): readonly GlossaryIssue[] => {
  const glossary = app.glossary ?? []
  return [
    ...glossary.flatMap((entry, index) => {
      const at: Path = ['glossary', index]
      return [...shapeIssues(entry, at), ...targetIssues(app, entry, at)]
    }),
    ...crossIssues(glossary),
  ]
}
