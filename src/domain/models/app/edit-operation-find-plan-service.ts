/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The two operations that work on names already in the app: `where_is`, which
 * finds them and changes nothing, and `rename_label`, which changes only the
 * wording the app shows. A rename never touches a stored name, so no data
 * moves and nothing can be lost.
 */

import {
  isSameBusinessName,
  nearestBusinessNames,
  normalizeBusinessName,
  pluralOf,
  singularOf,
} from '@/domain/kernel/matching/business-name-match'
import {
  PLACES_MAX,
  SUMMARY_MAX_BYTES,
  type AppPart,
  type RenameLabelArguments,
  type WhereIsArguments,
} from '@/domain/models/api/config'
import {
  kindOfType,
  resolveEntity,
  resolveField,
  showMeFor,
  singularDisplayOf,
  type AppParts,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import {
  alreadySo,
  cannotPlace,
  fitSummary,
  listWords,
  refuse,
  unknownEntity,
  type EditPlan,
  type PlanInput,
} from './edit-operation-plan-service'
import { isSecretDetail, renamedSecretWords } from './edit-operation-secret-detail-service'
import {
  accountsNameIsBuiltInWords,
  DEFAULT_LOGIN_PAGE,
  isAccountsName,
  isSignInWord,
  signedInPageWords,
} from './edit-operation-sign-in-service'
import { renameColumnHeadings, setFieldValue, setTableValue } from './edit-operation-yaml-service'
import { glossaryPlacesFor, renameThroughGlossary } from './glossary/glossary-service'

/** Every name an entity answers to. */
const entityNames = (entity: EntityPart): readonly string[] => [
  entity.name,
  entity.display,
  ...(entity.label === undefined ? [] : [entity.label]),
]

const withShowMe = (part: AppPart, showMe: string | undefined): AppPart =>
  showMe === undefined ? part : { ...part, showMe }

/** The parts whose name passes `matches`, entities first, then details, then pages. */
const partsWhere = (parts: AppParts, matches: (name: string) => boolean): readonly AppPart[] => [
  ...parts.entities
    .filter((entity) => entityNames(entity).some(matches))
    .map((entity) =>
      withShowMe({ kind: 'entity', name: entity.display }, showMeFor(parts, entity.name))
    ),
  // A detail is found by the name the app SHOWS: once renamed, its old wording
  // is no longer where the person will see it, even though it is still stored so.
  ...parts.entities.flatMap((entity) =>
    entity.fields
      .filter((field) => matches(field.display))
      .map((field) =>
        withShowMe(
          { kind: 'field', name: field.display, entity: entity.display },
          showMeFor(parts, entity.name, field.name)
        )
      )
  ),
  ...[...parts.pages, ...parts.forms]
    .filter((screen) => matches(screen.display) || matches(screen.name))
    .map((screen) => ({ kind: 'page' as const, name: screen.display, showMe: screen.path })),
]

/** Whether `name` holds the words of `query`, in order, as whole words. */
const holdsWords = (query: string) => (name: string) =>
  ` ${normalizeBusinessName(name)} `.includes(` ${normalizeBusinessName(query)} `)

/** Every name a search can offer as "did you mean". */
const allNames = (parts: AppParts): readonly string[] => [
  ...parts.entities.map((entity) => entity.display),
  ...parts.entities.flatMap((entity) => entity.fields.map((field) => field.display)),
  ...[...parts.pages, ...parts.forms].map((screen) => screen.display),
]

const describePlace = (place: AppPart): string => {
  const what =
    place.kind === 'field'
      ? `${place.name} is a detail of ${place.entity ?? ''}`
      : place.kind === 'page'
        ? `${place.name} is a page`
        : `${place.name} is a kind of thing the app tracks`
  return place.showMe === undefined ? `${what}.` : `${what}, shown on ${place.showMe}.`
}

const encoder = new TextEncoder()

/**
 * What an empty search says: the name is not in the app yet, every kind of
 * thing the app has with its details while the summary fits (details leave
 * from the end first, then kinds, the rest counted), and three ways on: a page
 * of only some records, kept by `if` on a detail, a new detail added with
 * `add_field`, or a new kind of thing added with `add_entities`. An app that
 * tracks nothing yet can only take it as a kind of
 * thing of its own.
 */
const notYetWords = (parts: AppParts, query: string): string => {
  const opening = `Nothing in this app is called "${query}" yet.`
  const kinds = parts.entities
  if (kinds.length === 0)
    return fitSummary(
      `${opening} It tracks nothing yet: add it as a kind of thing with add_entities. Nothing was changed.`
    )
  const said = (listed: string) =>
    `${opening} In the app: ${listed}. To show only some records, call add_page with "if" on one of their details; to record it on a kind of thing, add it there as a detail with add_field (a name is text); to keep track of a new kind of thing, add_entities. Nothing was changed.`
  const withDetails = (entity: AppParts['entities'][number], count: number) =>
    count === 0
      ? entity.display
      : `${entity.display} (${entity.fields
          .slice(0, count)
          .map((field) => field.display)
          .join(', ')})`
  const most = Math.max(0, ...kinds.map((entity) => entity.fields.length))
  const detailed = Array.from({ length: most + 1 }, (_, dropped) =>
    kinds.map((entity) => withDetails(entity, most - dropped)).join(', ')
  )
  const counted = kinds.map((_, index) => {
    const count = kinds.length - index
    const rest = kinds.length - count
    return `${kinds
      .slice(0, count)
      .map((entity) => entity.display)
      .join(', ')}${rest > 0 ? `, and ${rest} more` : ''}`
  })
  const lists = [...detailed, ...counted]
  const fitting = lists.find((listed) => encoder.encode(said(listed)).length <= SUMMARY_MAX_BYTES)
  return fitSummary(said(fitting ?? lists.at(-1) ?? ''))
}

/**
 * A search for where people sign in ("login", "connexion", "password"…): the
 * sign-in page with sign-in; without, no place, and the call that turns it on.
 */
const signInAnswer = (input: PlanInput): EditPlan => {
  if (!input.signIn)
    return {
      kind: 'answer',
      result: {
        status: 'found',
        summary: fitSummary(
          `Nobody signs in to this app yet, so it has no sign-in page. A page for signed-in people turns sign-in on (email and password, no sign-up): ${signedInPageWords(input.parts)}. Nothing was changed.`
        ),
        places: [],
      },
    }
  const showMe = input.loginPage ?? DEFAULT_LOGIN_PAGE
  return {
    kind: 'answer',
    result: {
      status: 'found',
      summary: `People sign in to this app on its sign-in page, ${showMe}, with the accounts the app holds; they are built in, not a kind of thing.`,
      places: [{ kind: 'page', name: 'Sign-in page', showMe }],
      showMe,
    },
  }
}

/** `where_is`: where something is, and the page that shows it. Changes nothing. */
export const planWhereIs = (input: PlanInput, args: WhereIsArguments): EditPlan => {
  const exact = partsWhere(input.parts, (name) => isSameBusinessName(args.query, name))
  if (exact.length === 0 && isSignInWord(args.query)) return signInAnswer(input)
  // A name the app has wins; else the business's own word, before any looser match.
  const byWord =
    exact.length > 0 ? undefined : glossaryPlacesFor(input.parts, input.parts.glossary, args.query)
  if (byWord !== undefined) {
    const said = [byWord.lead, ...byWord.places.slice(0, 4).map(describePlace)].join(' ')
    const result = { status: 'found' as const, summary: fitSummary(said), places: byWord.places }
    return { kind: 'answer', result }
  }
  const places = exact.length > 0 ? exact : partsWhere(input.parts, holdsWords(args.query))
  if (places.length === 0) {
    const near = nearestBusinessNames(args.query, allNames(input.parts))
    // A name close to one the app has is a mistake to correct; a new name is
    // not a mistake, so it is an empty search that says how it is added.
    if (near.length > 0)
      return refuse(
        'unknown-name',
        `Nothing in this app is called "${args.query}". Did you mean ${near[0] ?? ''}?`,
        near
      )
    return {
      kind: 'answer',
      result: { status: 'found', summary: notYetWords(input.parts, args.query), places: [] },
    }
  }
  const shown = places.slice(0, PLACES_MAX)
  return {
    kind: 'answer',
    result: {
      status: 'found',
      summary: fitSummary(shown.slice(0, 4).map(describePlace).join(' ')),
      places: shown,
    },
  }
}

/** One thing a rename may mean. */
type RenameTarget =
  | { readonly kind: 'entity'; readonly entity: EntityPart }
  | { readonly kind: 'field'; readonly entity: EntityPart; readonly field: FieldPart }

const targetName = (target: RenameTarget): string =>
  target.kind === 'entity'
    ? target.entity.display
    : `${target.field.display} in ${target.entity.display}`

/** What `from` names, within `in` when it is given. */
const renameTargets = (
  input: PlanInput,
  args: RenameLabelArguments
): readonly RenameTarget[] | EditPlan => {
  if (args.in !== undefined) {
    const scope = resolveEntity(input.parts, args.in)
    if (!('entity' in scope)) return unknownEntity(input.parts, args.in, scope.suggestions)
    const field = resolveField(scope.entity, args.from)
    if (field !== undefined) return [{ kind: 'field', entity: scope.entity, field }]
    return entityNames(scope.entity).some((name) => isSameBusinessName(args.from, name))
      ? [{ kind: 'entity', entity: scope.entity }]
      : []
  }
  const entities = input.parts.entities.filter((entity) =>
    entityNames(entity).some((name) => isSameBusinessName(args.from, name))
  )
  // A link named after a kind of thing follows that kind of thing: it never
  // makes its rename ambiguous.
  const named = new Set(entities.map((entity) => entity.name))
  return [
    ...entities.map((entity) => ({ kind: 'entity' as const, entity })),
    ...input.parts.entities.flatMap((entity) => {
      const field = resolveField(entity, args.from)
      return field === undefined || named.has(linkedTableOf(field) ?? '')
        ? []
        : [{ kind: 'field' as const, entity, field }]
    }),
  ]
}

/** The table a link detail points to; `undefined` for any other detail. */
const linkedTableOf = (field: FieldPart): string | undefined => {
  const related = field.raw['relatedTable']
  return field.type === 'relationship' && typeof related === 'string' ? related : undefined
}

/** One word the app said, and the word it says now. */
type WordChange = readonly [from: string, to: string]

/** The word of `changes` that `said` repeats, letter case ignored. */
const followedWord = (changes: readonly WordChange[], said: string): string | undefined =>
  changes.find(([from]) => from.trim().toLowerCase() === said.trim().toLowerCase())?.[1]

/**
 * `text` with every link to `entity` renamed where it repeats the old word:
 * the link's own label, when it is the old singular or plural, and each page
 * column of the link headed with that word. A heading worded otherwise stays.
 */
const followLinks = (
  text: string,
  input: PlanInput,
  entity: EntityPart,
  changes: readonly WordChange[]
): { readonly text: string; readonly changed: readonly AppPart[] } =>
  input.parts.entities
    .flatMap((owner) =>
      owner.fields
        .filter((field) => linkedTableOf(field) === entity.name)
        .map((field) => ({ owner, field }))
    )
    .reduce(
      (current, { owner, field }) => {
        const word = followedWord(changes, field.display)
        const free =
          word !== undefined &&
          !owner.fields.some((other) => other !== field && isSameBusinessName(word, other.display))
        const labelled = free
          ? setFieldValue(current.text, owner.name, field.name, { label: word })
          : undefined
        const headed = changes.reduce(
          (doc, [from, to]) =>
            renameColumnHeadings(doc, { table: owner.name, field: field.name, from, to }),
          labelled ?? current.text
        )
        return {
          text: headed,
          changed:
            labelled === undefined || word === undefined
              ? current.changed
              : [...current.changed, { kind: 'label' as const, name: word, entity: owner.display }],
        }
      },
      { text, changed: [] as readonly AppPart[] }
    )

const renameEntity = (input: PlanInput, entity: EntityPart, to: string): EditPlan => {
  const plural = pluralOf(to)
  if (entity.display === plural) return alreadySo(`${entity.display} are already called so.`)
  const clash = input.parts.entities.find(
    (other) => other !== entity && entityNames(other).some((name) => isSameBusinessName(to, name))
  )
  if (clash !== undefined)
    return refuse('already-exists', `This app already has ${clash.display}. Nothing was changed.`)
  const singular = singularOf(to)
  const labelled = setTableValue(input.text, entity.name, ['label'], singular)
  const relabelled =
    labelled === undefined
      ? undefined
      : setTableValue(labelled, entity.name, ['labelPlural'], plural)
  if (relabelled === undefined) return cannotPlace(entity.display)
  const links = followLinks(relabelled, input, entity, [
    [singularDisplayOf(entity), singular],
    [entity.display, plural],
  ])
  return {
    kind: 'write',
    content: links.text,
    changed: [{ kind: 'label', name: plural }, ...links.changed],
    summary: `${entity.display} are now called ${plural}. Their data is unchanged.`,
    showMe: showMeFor(input.parts, entity.name),
  }
}

const renameField = (
  input: PlanInput,
  entity: EntityPart,
  field: FieldPart,
  to: string
): EditPlan => {
  if (field.display === to) return alreadySo(`${field.display} is already called so.`)
  const clash = entity.fields.find(
    (other) =>
      other !== field &&
      (isSameBusinessName(to, other.display) || isSameBusinessName(to, other.name))
  )
  if (clash !== undefined)
    return refuse(
      'already-exists',
      `${entity.display} already have a detail called ${clash.display}. Nothing was changed.`
    )
  // A text detail renamed for a password is kept from every reader in the same
  // write; a write-only detail never becomes readable again by a rename.
  const kind = kindOfType(field.type)
  const secret =
    field.raw['writeOnly'] !== true && kind !== undefined && isSecretDetail({ name: to, kind })
  const labelled = setFieldValue(
    input.text,
    entity.name,
    field.name,
    secret ? { label: to, writeOnly: true } : { label: to }
  )
  if (labelled === undefined) return cannotPlace(`${field.display} in ${entity.display}`)
  // A page heading that repeats the old label follows it; one worded otherwise stays.
  const content = renameColumnHeadings(labelled, {
    table: entity.name,
    field: field.name,
    from: field.display,
    to,
  })
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'label', name: to, entity: entity.display }],
    summary: `${field.display} in ${entity.display} is now called ${to}. Its data is unchanged.${secret ? renamedSecretWords(to) : ''}`,
    showMe: showMeFor(input.parts, entity.name, field.name),
  }
}

/**
 * The one name the app has (a kind of thing or a detail, within `in` when it
 * is sent) whose words `from` holds whole, as Room in "column room"; none
 * when no name or several do. It is offered, never renamed unasked.
 */
const heldName = (parts: AppParts, args: RenameLabelArguments): string | undefined => {
  const scope = args.in === undefined ? undefined : resolveEntity(parts, args.in)
  const entities = scope === undefined ? parts.entities : 'entity' in scope ? [scope.entity] : []
  const names = new Set(
    entities.flatMap((entity) => [entity.display, ...entity.fields.map((field) => field.display)])
  )
  const held = [...names].filter((name) => holdsWords(name)(args.from))
  return held.length === 1 ? held[0] : undefined
}

/**
 * Rename the one part a name found. A kind of thing is never renamed for the
 * accounts of the people who sign in, which are built in.
 */
const renameOne = (input: PlanInput, only: RenameTarget, to: string): EditPlan => {
  if (only.kind === 'field') return renameField(input, only.entity, only.field, to)
  if (isAccountsName(to))
    return refuse('already-exists', accountsNameIsBuiltInWords(to, only.entity.display))
  return renameEntity(input, only.entity, to)
}

/** `rename_label`: change what the app calls something, never its stored name. */
export const planRenameLabel = (input: PlanInput, sent: RenameLabelArguments): EditPlan => {
  const args = renameThroughGlossary(input.parts, input.parts.glossary, sent)
  const targets = renameTargets(input, args)
  if (!Array.isArray(targets)) return targets as EditPlan
  const [only, ...others] = targets as readonly RenameTarget[]
  if (only === undefined) {
    const near = nearestBusinessNames(args.from, allNames(input.parts))
    const held = near.length > 0 ? undefined : heldName(input.parts, args)
    if (held !== undefined) {
      const call = JSON.stringify({
        from: held,
        to: args.to,
        ...(args.in === undefined ? {} : { in: args.in }),
      })
      return refuse(
        'unknown-name',
        `Nothing in this app is called "${args.from}". Did you mean ${held}? Call rename_label as in ${call}. Nothing was changed.`,
        [held]
      )
    }
    const hint = near.length > 0 ? ` Did you mean ${near[0] ?? ''}?` : ''
    return refuse('unknown-name', `Nothing in this app is called "${args.from}".${hint}`, near)
  }
  if (others.length > 0) {
    const named = (targets as readonly RenameTarget[]).map(targetName)
    return refuse(
      'ambiguous-name',
      `"${args.from}" names ${listWords(named)}. Say which with "in", for example in: "${only.entity.display}". Nothing was changed.`,
      named
    )
  }
  return renameOne(input, only, args.to)
}
