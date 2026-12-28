/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What one edit operation decides, before anything is written.
 *
 * Each planner reads the app as written and the operation's decoded arguments,
 * and answers either a result to give as it is (a refusal, a search, a change
 * already made) or the new bytes of the file with what they change. Pure: the
 * write, the guards and the wait for a running app belong to the caller, so a
 * plan can be judged by a test without a disk.
 *
 * Every summary is for the person, in their words: the kinds of detail are the
 * operation's own words (`money`, never the field type), and no summary names
 * a file, a key or an option.
 */

import {
  isSameBusinessName,
  nearestBusinessNames,
  pluralOf,
  singularOf,
  storedNameOf,
} from '@/domain/kernel/matching/business-name-match'
import {
  SUMMARY_MAX_BYTES,
  type AddEntitiesArguments,
  type AddFieldArguments,
  type AppPart,
  type EditOperationResult,
  type FieldSpec,
  type OpenToAnyone,
  type RefusalReason,
} from '@/domain/models/api/config'
import {
  kindOfType,
  kindWordOf,
  resolveEntity,
  resolveField,
  showMeFor,
  singularDisplayOf,
  typeOfKind,
  type AppParts,
  type EntityPart,
} from './edit-operation-app-parts-service'
import {
  addEntitiesCallWords,
  addEntitiesFirstWords,
  alreadyHasWords,
  asTextCallWords,
  changeDetailCallWords,
} from './edit-operation-next-call-service'
import { isSecretDetail, secretDetailsWords } from './edit-operation-secret-detail-service'
import {
  accountsAreBuiltInWords,
  isSignInPartName,
  signedInPageCall,
} from './edit-operation-sign-in-service'
import { appendField, appendRootItems } from './edit-operation-yaml-service'

/** What a planner answers. */
/**
 * Records a plan needs counted before it can decide: of a kind of thing (its
 * stored name), those holding a value in `column`, those whose details equal
 * `where`, those whose list in `holdsAny.column` holds one of its `values`, or
 * those sharing their `column` value with another (`duplicates`).
 * Live records, or with `trashed` those in the trash instead.
 */
export interface CountTarget {
  readonly table: string
  readonly column?: string | undefined
  readonly where?: ReadonlyArray<{ readonly column: string; readonly value: string }> | undefined
  readonly holdsAny?: { readonly column: string; readonly values: readonly string[] } | undefined
  readonly duplicates?: true | undefined
  readonly trashed?: true | undefined
}

/** A count read: a number, or `undefined` when it could not be read (or passed the ceiling). */
export type CountRead = number | undefined

/** What the person decides on before a write that costs records a value. */
export interface WriteStakes {
  /** Each thing lost, counted; `undefined` when it could not be counted. */
  readonly losses: ReadonlyArray<{ readonly what: string; readonly count: CountRead }>
  /** What asking says, in words a model reads. */
  readonly summary: string
  /** The person is asked even when nothing is lost: a whole kind of thing goes. */
  readonly always?: true | undefined
}

export type EditPlan =
  | { readonly kind: 'answer'; readonly result: EditOperationResult }
  | {
      readonly kind: 'write'
      readonly content: string
      readonly changed: readonly AppPart[]
      readonly summary: string
      readonly showMe?: string | undefined
      /** For a page or a kind of thing kept for signed-in people: what anyone can still do. */
      readonly openToAnyone?: readonly OpenToAnyone[] | undefined
      /** true when nothing a person using the app sees changes (the glossary): no "it shows" sentence. */
      readonly unseen?: true | undefined
      /** Values records would lose: the write waits for the person's yes. */
      readonly stakes?: WriteStakes | undefined
    }
  | {
      /** The plan needs records counted first: `then` decides once they are. */
      readonly kind: 'count'
      readonly targets: readonly CountTarget[]
      readonly then: (counts: readonly CountRead[]) => EditPlan
    }

/** What every planner reads. */
export interface PlanInput {
  /** The root file's bytes. */
  readonly text: string
  readonly parts: AppParts
  /** Every role the app has, highest first. */
  readonly roles: readonly string[]
  /** Whether anyone signs in to the app: it declares sign-in. */
  readonly signIn: boolean
  /** The page people sign in on, when the app names its own (`auth.loginPage`). */
  readonly loginPage?: string | undefined
  /** Whether anyone can get a signed-in session: an open sign-up on any way in, or a guest way in. */
  readonly signUpOpen?: boolean | undefined
}

const encoder = new TextEncoder()

/** `summary` cut on a word to fit the 500-byte budget, an ellipsis marking the cut. */
export const fitSummary = (summary: string): string => {
  if (encoder.encode(summary).length <= SUMMARY_MAX_BYTES) return summary
  // Words leave from the end only: once one does not fit, none after it is kept.
  const words = summary.split(' ')
  const kept = words.reduce<{ readonly text: string; readonly full: boolean }>(
    (fitted, word) => {
      if (fitted.full) return fitted
      const next = `${fitted.text}${fitted.text === '' ? '' : ' '}${word}`
      return encoder.encode(`${next} …`).length <= SUMMARY_MAX_BYTES
        ? { text: next, full: false }
        : { text: fitted.text, full: true }
    },
    { text: '', full: false }
  )
  return `${kept.text} …`
}

/** A refusal: nothing was written. */
export const refuse = (
  reason: RefusalReason,
  summary: string,
  suggestions?: readonly string[]
): EditPlan => ({
  kind: 'answer',
  result: {
    status: 'refused',
    reason,
    summary: fitSummary(summary),
    ...(suggestions === undefined || suggestions.length === 0
      ? {}
      : { suggestions: suggestions.slice(0, 5) }),
  },
})

/** The change is already there: done, nothing written. */
export const alreadySo = (summary: string, showMe?: string): EditPlan => ({
  kind: 'answer',
  result: {
    status: 'done',
    summary: fitSummary(`${summary} Nothing was changed.`),
    changed: [],
    live: false,
    ...(showMe === undefined ? {} : { showMe }),
  },
})

/** The refusal of a part this operation cannot place in the file with certainty. */
export const cannotPlace = (what: string): EditPlan =>
  refuse(
    'not-allowed-here',
    `${what} is kept somewhere this operation cannot change safely (another file, or an unusual layout). Nothing was changed; make this change by hand.`
  )

/** "A, B and C". */
export const listWords = (words: readonly string[]): string =>
  words.length <= 1
    ? (words[0] ?? '')
    : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1] ?? ''}`

/** The opening of every answer about an app nobody signs in to. */
export const NOBODY_SIGNS_IN = 'Nobody signs in to this app'

/**
 * A field spec as this app can hold it: in an app nobody signs in to, a person
 * detail is a line of text, since there are no people in it to pick from.
 */
const heldKind = (input: PlanInput, spec: FieldSpec): FieldSpec =>
  spec.kind === 'person' && !input.signIn ? { ...spec, kind: 'text' } : spec

/** "Added Engineer to Bookings as a text detail: …", or nothing when no person detail was turned into text. */
const asTextWords = (input: PlanInput, specs: readonly FieldSpec[], entity: string): string => {
  const names = input.signIn
    ? []
    : specs.filter((spec) => spec.kind === 'person').map((spec) => asLabel(spec.name))
  if (names.length === 0) return ''
  const what = names.length === 1 ? 'a text detail' : 'text details'
  return ` Added ${listWords(names)} to ${entity} as ${what}: nobody signs in to this app, so there are no people in it to pick from.`
}

/** How a kind of thing the app lacks is added, said without a call to copy. */
const NEW_KIND_WORDS =
  'A new kind of thing is added with add_entities, only when one was asked for.'

/**
 * How a new kind of thing is added: its ready call when asked for, never for
 * the people who sign in; in an app that tracks nothing, that call then the page again.
 */
const newKindWords = (said: string, withAddCall: boolean, tracksNothing: boolean): string =>
  !withAddCall || isSignInPartName(said)
    ? NEW_KIND_WORDS
    : tracksNothing
      ? addEntitiesFirstWords(said.trim())
      : addEntitiesCallWords(said.trim())

/**
 * The refusal of a kind of thing the app does not have: the nearest one, else
 * the ones it has (the same thing in other words), and how a new one is added.
 * Only a page asked for it (`withAddCall`) hands the ready `add_entities` call,
 * never for a name of the people who sign in:
 * a list of something is a request to keep track of it, while a rule, a
 * detail or a summary of it acts on something meant to be there already.
 */
export const unknownEntity = (
  parts: AppParts,
  said: string,
  near: readonly string[],
  {
    next = '',
    withAddCall = false,
  }: { readonly next?: string; readonly withAddCall?: boolean } = {}
): EditPlan => {
  const known = parts.entities.map((entity) => entity.display)
  const offered = near.length > 0 ? near : known
  const hint =
    near.length > 0
      ? ` Did you mean ${near[0] ?? ''}?`
      : known.length > 0
        ? ` It has ${listWords(known.slice(0, 5))}: call again with one if it is the same thing.`
        : ' It tracks nothing yet.'
  return refuse(
    'unknown-name',
    `This app has no "${said}".${hint} ${newKindWords(said, withAddCall, known.length === 0)} Nothing was changed.${next === '' ? '' : ` ${next}`}`,
    offered
  )
}

/** "Due date" with its first letter up. */
const asLabel = (said: string): string =>
  `${said.trim().charAt(0).toUpperCase()}${said.trim().slice(1)}`

/** The currency a new money detail uses: the one the app already counts in, else euros. */
const currencyOf = (parts: AppParts): string => {
  const existing = parts.entities
    .flatMap((entity) => entity.fields)
    .find((field) => field.type === 'currency' && typeof field.raw['currency'] === 'string')
  return typeof existing?.raw['currency'] === 'string' ? existing.raw['currency'] : 'EUR'
}

/** The kinds given their options in `choices`. */
const CHOICE_KINDS: ReadonlySet<string> = new Set(['choice', 'choices', 'status'])

/** The kinds kept as files, in the app's private storage. */
const FILE_KINDS: ReadonlySet<string> = new Set(['file', 'files'])

/** The bucket the app's private files are kept in when it declares none. */
const PRIVATE_FILES_BUCKET = 'files'

/**
 * The private bucket a file detail is kept in: the app's first private one,
 * else the one this change declares, named so it takes no public bucket's name.
 */
const privateBucketOf = (
  parts: AppParts
): { readonly name: string; readonly declared: boolean } => {
  const buckets = parts.buckets ?? []
  const existing = buckets.find((bucket) => !bucket.public)
  if (existing !== undefined) return { name: existing.name, declared: false }
  const taken = new Set(buckets.map((bucket) => bucket.name))
  const name =
    [PRIVATE_FILES_BUCKET, 'private-files', 'kept-files'].find((each) => !taken.has(each)) ??
    `files-${buckets.length + 1}`
  return { name, declared: true }
}

/** Why a field spec cannot become a field, or `undefined` when it can. */
const specProblem = (spec: FieldSpec): EditPlan | undefined => {
  if (storedNameOf(spec.name) === undefined)
    return refuse('invalid-arguments', `"${spec.name}" needs a letter first to be a detail's name.`)
  if (CHOICE_KINDS.has(spec.kind) && spec.choices === undefined)
    return refuse(
      'invalid-arguments',
      `A ${spec.kind} detail needs its options: give them in choices, for example ["Draft", "Sent", "Paid"].`
    )
  if (spec.kind === 'link' && spec.linksTo === undefined)
    return refuse('invalid-arguments', 'A link needs linksTo: the kind of thing it points at.')
  return undefined
}

/** The keys only some kinds carry: a currency, options, a link target. */
const kindExtras = (
  spec: FieldSpec,
  parts: AppParts,
  target: string | undefined
): Readonly<Record<string, unknown>> => {
  if (spec.kind === 'money') return { currency: currencyOf(parts) }
  // A status starts every new record at its first option.
  if (spec.kind === 'status') return { options: spec.choices, default: spec.choices?.[0] }
  if (spec.kind === 'choice' || spec.kind === 'choices') return { options: spec.choices }
  if (FILE_KINDS.has(spec.kind)) return { bucket: privateBucketOf(parts).name }
  if (target !== undefined) return { relatedTable: target, relationType: 'many-to-one' }
  return {}
}

/** A new field, or why it cannot be one. `linkTarget` resolves a link to a stored table name. */
const buildField = (
  spec: FieldSpec,
  id: number,
  parts: AppParts,
  linkTarget: (said: string) => string | EditPlan
): Readonly<Record<string, unknown>> | EditPlan => {
  const problem = specProblem(spec)
  if (problem !== undefined) return problem
  const target = spec.kind === 'link' ? linkTarget(spec.linksTo ?? '') : undefined
  if (typeof target === 'object') return target
  return {
    id,
    name: storedNameOf(spec.name),
    label: asLabel(spec.name),
    type: typeOfKind(spec.kind),
    ...kindExtras(spec, parts, target),
    ...(spec.required === true ? { required: true } : {}),
    ...(isSecretDetail(spec) ? { writeOnly: true } : {}),
  }
}

/** The labels of the built fields stored write-only. */
const secretLabelsOf = (fields: readonly Readonly<Record<string, unknown>>[]): readonly string[] =>
  fields.filter((field) => field['writeOnly'] === true).map((field) => String(field['label']))

const isPlan = (value: unknown): value is EditPlan =>
  typeof value === 'object' && value !== null && 'kind' in value && 'result' in value

/** The id a new field of `entity` takes: past every explicit id and every position. */
const nextFieldId = (entity: EntityPart): number =>
  Math.max(entity.fields.length, ...entity.fields.map((field) => field.id ?? 0)) + 1

/** Resolve a link target, or refuse with the nearest names; with none, with the detail as text. */
const existingLinkTarget =
  (parts: AppParts, entity: EntityPart, detailName: string) =>
  (said: string): string | EditPlan => {
    const found = resolveEntity(parts, said)
    if ('entity' in found) return found.entity.name
    const asText = found.suggestions.length > 0 ? '' : asTextCallWords(entity.display, detailName)
    return unknownEntity(parts, said, found.suggestions, { next: asText })
  }

/** `add_field`: one more detail on a kind of thing the app has. */
export const planAddField = (input: PlanInput, args: AddFieldArguments): EditPlan => {
  const resolved = resolveEntity(input.parts, args.entity)
  if (!('entity' in resolved)) return unknownEntity(input.parts, args.entity, resolved.suggestions)
  const { entity } = resolved
  // Records already there have no value for a new detail, and the app would
  // not start with it required: it is added optional, and the answer says why.
  const spec = { ...heldKind(input, args), required: false }
  const existing = resolveField(entity, args.name)
  if (existing !== undefined) {
    const has = `${entity.display} already have ${existing.display}, as ${kindWordOf(existing.type)}.`
    return kindOfType(existing.type) === spec.kind
      ? alreadySo(has, showMeFor(input.parts, entity.name, existing.name))
      : refuse(
          'already-exists',
          `${has} Nothing was changed: give the new detail another name, or keep this one. ${changeDetailCallWords(existing.display, entity.display)}`
        )
  }
  const linkTarget = existingLinkTarget(input.parts, entity, args.name)
  const field = buildField(spec, nextFieldId(entity), input.parts, linkTarget)
  if (isPlan(field)) return field
  const files = withPrivateFiles(input, FILE_KINDS.has(spec.kind))
  const content = files.text === undefined ? undefined : appendField(files.text, entity.name, field)
  if (content === undefined) return cannotPlace(entity.display)
  const label = String(field['label'])
  const showMe = showMeFor(input.parts, entity.name)
  const asText = asTextWords(input, [args], entity.display).trim()
  const added = asText === '' ? `Added ${label} (${args.kind}) to ${entity.display}.` : asText
  const said = `${added}${files.words}${secretDetailsWords(secretLabelsOf([field]))}`
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'field', name: label, entity: entity.display }],
    summary: args.required === true ? `${said} ${optionalWords(entity)}` : said,
    showMe,
  }
}

/** What a file detail says about where its files are kept. */
const FILES_KEPT_WORDS =
  'Its files are kept privately: only people signed in to the app can open them, never a visitor.'

/**
 * The file with the private bucket a file detail needs declared, when the app
 * has none, and the sentence saying where its files are kept; the file as it
 * is, and no sentence, when no file detail is added.
 */
const withPrivateFiles = (
  input: PlanInput,
  files: boolean
): { readonly text: string | undefined; readonly words: string } => {
  if (!files) return { text: input.text, words: '' }
  const bucket = privateBucketOf(input.parts)
  return {
    text: bucket.declared
      ? appendRootItems(input.text, 'buckets', [{ name: bucket.name }])
      : input.text,
    words: ` ${FILES_KEPT_WORDS}`,
  }
}

/** Why a detail asked as required was added optional, and when it can be required. */
const optionalWords = (entity: EntityPart): string =>
  `It is optional: ${entity.display.toLowerCase()} already recorded have none, and the app would not start with it required. It can be made required once every ${singularDisplayOf(entity).toLowerCase()} has one.`

/** The fields a new kind of thing starts with: a Name when none is given. */
const DEFAULT_FIELDS: readonly FieldSpec[] = [{ name: 'Name', kind: 'text', required: true }]

/** The access a new kind of thing starts with (every signed-in member; deleted by an admin). */
const DEFAULT_ACCESS = {
  read: 'authenticated',
  create: 'authenticated',
  update: 'authenticated',
  delete: ['admin'],
} as const

const SIGNED_IN_ACCESS_WORDS =
  'Every signed-in member can see, add and change them; an admin can delete them.'

/** What a new kind of thing for signed-in people says when anyone can get signed in by themselves. */
const ANYONE_GETS_IN_WORDS =
  'Anyone can get in to this app by themselves, so anyone can see and change them.'

/**
 * What `add_entities` says in an app nobody signs in to: no page shows them
 * yet, and the one call that does, a page for signed-in people, which turns
 * sign-in on in the same write.
 */
const noSignInAccessWords = (first: string, several: boolean): string =>
  `${NOBODY_SIGNS_IN} yet, so no page shows ${several ? 'them' : first}. To show ${several ? 'each' : 'them'} to signed-in people, call add_page, as in ${signedInPageCall(first)}; it turns sign-in on.`

/** One planned table of an `add_entities` call. */
interface NewTable {
  readonly said: string
  readonly name: string
  readonly display: string
}

/** The table a new kind of thing is stored as, and how the app names several of them. */
export const newTableOf = (
  said: string
): { readonly said: string; readonly name: string | undefined; readonly display: string } => ({
  said,
  name: storedNameOf(pluralOf(said)),
  display: pluralOf(asLabel(said)),
})

const planNewTables = (
  input: PlanInput,
  args: AddEntitiesArguments
): readonly NewTable[] | EditPlan => {
  const accounts = args.entities.find((entity) => isSignInPartName(entity.name))
  if (accounts !== undefined)
    return refuse(
      'already-exists',
      accountsAreBuiltInWords(accounts.name, input.parts, args.entities.length === 1)
    )
  const planned = args.entities.map((entity) => newTableOf(entity.name))
  const unnamed = planned.find((table) => table.name === undefined)
  if (unnamed !== undefined)
    return refuse('invalid-arguments', `"${unnamed.said}" needs a letter first to be a name.`)
  const taken = planned.find(
    (table) =>
      'entity' in resolveEntity(input.parts, table.said) ||
      input.parts.entities.some((entity) => entity.name === table.name)
  )
  if (taken !== undefined) {
    const found = resolveEntity(input.parts, taken.said)
    const name = 'entity' in found ? found.entity.display : taken.display
    const detail = args.entities[planned.indexOf(taken)]?.fields?.[0]
    return refuse('already-exists', alreadyHasWords(name, planned.length === 1, detail), [name])
  }
  const twice = planned.find((table, index) =>
    planned.slice(0, index).some((earlier) => isSameBusinessName(earlier.said, table.said))
  )
  if (twice !== undefined)
    return refuse(
      'invalid-arguments',
      `${twice.display} is named twice in this call; name it once.`
    )
  return planned as readonly NewTable[]
}

/** `add_entities`: the kinds of thing the business tracks, linked as said. */
export const planAddEntities = (input: PlanInput, args: AddEntitiesArguments): EditPlan => {
  const tables = planNewTables(input, args)
  if (isPlan(tables)) return tables
  const linkTarget = (said: string): string | EditPlan => {
    const fresh = tables.find((table) => isSameBusinessName(said, table.said))
    if (fresh !== undefined) return fresh.name
    const found = resolveEntity(input.parts, said)
    if ('entity' in found) return found.entity.name
    const near = nearestBusinessNames(said, [
      ...input.parts.entities.map((entity) => entity.display),
      ...tables.map((table) => table.display),
    ])
    return unknownEntity(input.parts, said, near)
  }
  const firstId = Math.max(0, ...input.parts.entities.map((entity) => entity.id ?? 0)) + 1
  const built = args.entities.map((entity, index) => {
    // An empty list of details is no list: it starts with a Name, as none does.
    const specs =
      entity.fields !== undefined && entity.fields.length > 0 ? entity.fields : DEFAULT_FIELDS
    const fields = specs.map((spec, at) =>
      buildField(heldKind(input, spec), at + 1, input.parts, linkTarget)
    )
    const failed = fields.find(isPlan)
    if (failed !== undefined) return failed
    const table = tables[index] as NewTable
    return {
      id: firstId + index,
      name: table.name,
      label: singularOf(asLabel(entity.name)),
      labelPlural: table.display,
      fields,
      // An app nobody signs in to has no members to grant: its kinds of thing
      // carry no rule, so nobody sees them until a rule for anyone opens them.
      ...(input.signIn ? { permissions: DEFAULT_ACCESS } : {}),
    }
  })
  const failed = built.find(isPlan)
  if (failed !== undefined) return failed
  const files = withPrivateFiles(
    input,
    args.entities.some((entity) => (entity.fields ?? []).some((spec) => FILE_KINDS.has(spec.kind)))
  )
  const content =
    files.text === undefined
      ? undefined
      : appendRootItems(files.text, 'tables', built as readonly Record<string, unknown>[])
  if (content === undefined) return cannotPlace('The list of what this app tracks')
  const names = tables.map((table) => table.display)
  const asText = args.entities
    .map((entity, index) => asTextWords(input, entity.fields ?? [], names[index] ?? ''))
    .join('')
  const secrets = secretDetailsWords(
    (built as readonly { readonly fields: readonly Readonly<Record<string, unknown>>[] }[]).flatMap(
      (table) => secretLabelsOf(table.fields)
    )
  )
  const access = input.signIn
    ? `${SIGNED_IN_ACCESS_WORDS}${input.signUpOpen === true ? ` ${ANYONE_GETS_IN_WORDS}` : ''}`
    : noSignInAccessWords(names[0] ?? '', names.length > 1)
  return {
    kind: 'write',
    content,
    changed: names.map((name) => ({ kind: 'entity' as const, name })),
    summary: `Added ${listWords(names)}.${files.words}${secrets} ${access}${asText}`,
    ...(input.signIn && input.signUpOpen === true ? { openToAnyone: ['sign-up'] as const } : {}),
  }
}
