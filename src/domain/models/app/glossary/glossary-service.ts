/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Finding things by the business's own words.
 *
 * A person says "where are the jobs?" in an app whose screens say Bookings,
 * because the glossary records that a job is a booking. These helpers turn
 * such a word, or a word the business avoids, into what it stands for, so an
 * operation that looks up names (`where_is`, `rename_label`) can answer from
 * the stored name. A name the app itself has always wins: the glossary adds
 * names, it never hides one, so the callers consult it only when their own
 * matching found nothing.
 */

import { isSameBusinessName } from '@/domain/kernel/matching/business-name-match'
import {
  resolveEntity,
  resolveField,
  showMeFor,
  type AppParts,
  type EntityPart,
} from '@/domain/models/app/edit-operation-app-parts-service'
import type { Glossary, GlossaryEntry, GlossaryTerm } from './glossary'
import type { AppPart, RenameLabelArguments } from '@/domain/models/api/config'

/** Whether an entry is a word of the business rather than a rule it states. */
export const isGlossaryTerm = (entry: GlossaryEntry): entry is GlossaryTerm => 'term' in entry

/** The words of the glossary, its rules left out: only a word names something by itself. */
export const glossaryTerms = (glossary: Glossary | undefined): readonly GlossaryTerm[] =>
  (glossary ?? []).filter(isGlossaryTerm)

/** The entry a word named, and the avoided word it was named by, if it was one. */
export interface GlossaryMatch {
  readonly entry: GlossaryTerm
  /** The `avoid` word the person said, when they did not say the term itself. */
  readonly avoided: string | undefined
}

/**
 * The entry whose term is `said`, else the entry avoiding `said`; letter case,
 * spaces and singular or plural ignored. A term outranks an avoided word.
 */
export const findGlossaryEntry = (
  glossary: Glossary | undefined,
  said: string
): GlossaryMatch | undefined => {
  const entries = glossaryTerms(glossary)
  const byTerm = entries.find((entry) => isSameBusinessName(said, entry.term))
  if (byTerm !== undefined) return { entry: byTerm, avoided: undefined }
  const byAvoid = entries.find((entry) =>
    (entry.avoid ?? []).some((word) => isSameBusinessName(said, word))
  )
  if (byAvoid === undefined) return undefined
  return {
    entry: byAvoid,
    avoided: byAvoid.avoid?.find((word) => isSameBusinessName(said, word)),
  }
}

/** A sentence ends with its own stop, or gets one. */
const sentence = (text: string): string =>
  /[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`

/** "Job is your word for Bookings: A booking of three hours or more." */
const leadOf = (match: GlossaryMatch, named: string | undefined): string => {
  const { entry } = match
  const opening =
    match.avoided === undefined
      ? ''
      : `The business does not say "${match.avoided}"; it says ${entry.term}. `
  const meaning = entry.meaning === undefined ? undefined : sentence(entry.meaning)
  if (named === undefined)
    return meaning === undefined
      ? `${opening}${entry.term} is your word. Nothing in the app stands for it.`
      : `${opening}${entry.term} is your word: ${meaning} Nothing in the app stands for it.`
  return meaning === undefined
    ? `${opening}${entry.term} is your word for ${named}.`
    : `${opening}${entry.term} is your word for ${named}: ${meaning}`
}

/** The table an entry names, as the app has it. */
const entityOf = (parts: AppParts, entry: GlossaryTerm): EntityPart | undefined =>
  entry.table === undefined
    ? undefined
    : parts.entities.find((entity) => entity.name === entry.table)

/** The place an entry names, by its stored names; `[]` for a role or nothing. */
const placesOf = (parts: AppParts, entry: GlossaryTerm): readonly AppPart[] | undefined => {
  if (entry.table !== undefined) {
    const entity = entityOf(parts, entry)
    if (entity === undefined) return undefined
    if (entry.field === undefined) {
      const showMe = showMeFor(parts, entity.name)
      return [{ kind: 'entity', name: entity.display, ...(showMe === undefined ? {} : { showMe }) }]
    }
    const field = entity.fields.find((candidate) => candidate.name === entry.field)
    if (field === undefined) return undefined
    const showMe = showMeFor(parts, entity.name, field.name)
    return [
      {
        kind: 'field',
        name: field.display,
        entity: entity.display,
        ...(showMe === undefined ? {} : { showMe }),
      },
    ]
  }
  if (entry.page !== undefined) {
    const screen = [...parts.pages, ...parts.forms].find(
      (candidate) => candidate.name === entry.page
    )
    return screen === undefined
      ? undefined
      : [{ kind: 'page', name: screen.display, showMe: screen.path }]
  }
  return []
}

/** What a glossary word answers a search with: a lead in the person's words, and the places. */
export interface GlossaryPlaces {
  readonly lead: string
  readonly places: readonly AppPart[]
}

/**
 * The places `said` names through the glossary, with the sentence that says so
 * in the person's word; `undefined` when no entry names it, or when the entry
 * names something the app no longer has (decode refuses that, so it is only a
 * guard).
 */
export const glossaryPlacesFor = (
  parts: AppParts,
  glossary: Glossary | undefined,
  said: string
): GlossaryPlaces | undefined => {
  const match = findGlossaryEntry(glossary, said)
  if (match === undefined) return undefined
  const places = placesOf(parts, match.entry)
  if (places === undefined) return undefined
  const named = match.entry.role === undefined ? places[0]?.name : `the ${match.entry.role} role`
  const lead = leadOf(match, named)
  return {
    lead:
      match.entry.role === undefined
        ? lead
        : `${lead} A role is who someone is in the app: there is no page to open.`,
    places,
  }
}

/** Whether the app itself has `said` as a kind of thing or a detail, within `scope`. */
const appHas = (scope: readonly EntityPart[], said: string): boolean =>
  scope.some(
    (entity) =>
      isSameBusinessName(said, entity.name) ||
      isSameBusinessName(said, entity.display) ||
      (entity.label !== undefined && isSameBusinessName(said, entity.label)) ||
      resolveField(entity, said) !== undefined
  )

/** `in` as a stored table name when it is a glossary word for one the app does not itself name. */
const scopeThroughGlossary = (
  parts: AppParts,
  glossary: Glossary | undefined,
  scope: string | undefined
): string | undefined => {
  if (scope === undefined || 'entity' in resolveEntity(parts, scope)) return scope
  const entry = findGlossaryEntry(glossary, scope)?.entry
  return entry?.table !== undefined && entry.field === undefined ? entry.table : scope
}

/**
 * `rename_label`'s arguments with `from` and `in` read through the glossary:
 * a word the app does not itself have, but which is a term (or an avoided
 * word) standing for a table or a field, becomes that stored name. A name the
 * app has is left as it is, and so is a word standing for a page, a role or
 * nothing, which a label rename cannot reach.
 */
export const renameThroughGlossary = (
  parts: AppParts,
  glossary: Glossary | undefined,
  args: RenameLabelArguments
): RenameLabelArguments => {
  const scope = scopeThroughGlossary(parts, glossary, args.in)
  const withScope = (from: string, inTable: string | undefined): RenameLabelArguments => ({
    ...args,
    from,
    ...(inTable === undefined ? {} : { in: inTable }),
  })
  const scoped =
    scope === undefined
      ? parts.entities
      : parts.entities.filter(
          (entity) => 'entity' in resolveEntity({ ...parts, entities: [entity] }, scope)
        )
  if (appHas(scoped, args.from)) return withScope(args.from, scope)
  const entry = findGlossaryEntry(glossary, args.from)?.entry
  if (entry?.table === undefined) return withScope(args.from, scope)
  return entry.field === undefined
    ? withScope(entry.table, scope)
    : withScope(entry.field, scope ?? entry.table)
}
