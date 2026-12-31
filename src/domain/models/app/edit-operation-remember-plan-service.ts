/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `remember`: keep a word of the business or a rule it states, in the app's
 * glossary, and nothing else.
 *
 * One call holds exactly one `term` or one `rule`. What it names (`for`, with
 * `in` for a detail) is said in business words and stored by name: a kind of
 * thing first, then a detail, a page or form, a role. The same word again
 * replaces its entry; the same rule again is done with nothing written;
 * `forget` removes the entry, and forgetting what the glossary does not hold
 * is refused with the words it does hold. The decisions register is never
 * written: a rule said in passing is not an architecture decision.
 */

import {
  dropEmptyFlow,
  findKey,
  insertLines,
  renderSequenceItem,
  rootBlock,
  sequenceItems,
  appendPoint,
  type YamlBlock,
} from '@/domain/kernel/config-parsing/yaml-line-edit'
import { editInAnyLayout, type LayoutPath } from '@/domain/kernel/config-parsing/yaml-open-path'
import {
  isSameBusinessName,
  nearestBusinessNames,
} from '@/domain/kernel/matching/business-name-match'
import {
  resolveEntity,
  resolveField,
  saysPage,
  screensNamed,
  type AppParts,
} from './edit-operation-app-parts-service'
import {
  alreadySo,
  cannotPlace,
  refuse,
  type EditPlan,
  type PlanInput,
} from './edit-operation-plan-service'
import { severalKinds } from './edit-operation-several-kinds-service'
import type { GlossaryEntry } from './glossary'
import type { RememberArguments } from '@/domain/models/api/config/edit-operation-arguments'

/** What an entry names, by stored name: at most one of these. */
type Target =
  | { readonly table: string; readonly field?: string | undefined }
  | { readonly page: string }
  | { readonly role: string }

/** A target resolved, with the name the person reads for it. */
interface Resolved {
  readonly target: Target | undefined
  readonly display: string | undefined
}

const ONE_OF = 'remember takes one word of the business (term) or one rule (rule) per call'

/** The refusal of a call holding both a word and a rule, or neither. */
const notExactlyOne = (args: RememberArguments): EditPlan | undefined => {
  if (args.term !== undefined && args.rule !== undefined)
    return refuse(
      'invalid-arguments',
      `${ONE_OF}, never both. Send the word in one call and the rule in another. Nothing was changed.`
    )
  if (args.term === undefined && args.rule === undefined)
    return refuse(
      'invalid-arguments',
      `${ONE_OF}: this call holds neither. Send the word as term or the sentence as rule. Nothing was changed.`
    )
  return undefined
}

/** A page or form the person named, by any word the app shows for it. */
const resolveScreen = (parts: AppParts, said: string): Resolved | undefined => {
  const [screen] = screensNamed([...parts.pages, ...parts.forms], said)
  return screen === undefined
    ? undefined
    : { target: { page: screen.name }, display: screen.display }
}

/** The detail the person named in `in`, or in the one kind of thing that has it. */
const resolveDetail = (
  parts: AppParts,
  said: string,
  scope: string | undefined
): Resolved | EditPlan | undefined => {
  const entities =
    scope === undefined
      ? parts.entities
      : parts.entities.filter(
          (entity) => 'entity' in resolveEntity({ ...parts, entities: [entity] }, scope)
        )
  const found = entities.flatMap((entity) => {
    const field = resolveField(entity, said)
    return field === undefined ? [] : [{ entity, field }]
  })
  if (found.length > 1)
    return refuse(
      'ambiguous-name',
      `"${said}" is a detail of ${found.map(({ entity }) => entity.display).join(' and ')}. Say which with in. Nothing was changed.`,
      found.map(({ entity }) => entity.display)
    )
  const [only] = found
  return only === undefined
    ? undefined
    : {
        target: { table: only.entity.name, field: only.field.name },
        display: `${only.field.display} of ${only.entity.display}`,
      }
}

/** Every name a target may be said by, for the nearest-name refusal. */
const knownNames = (input: PlanInput): readonly string[] => [
  ...input.parts.entities.map((entity) => entity.display),
  ...input.parts.entities.flatMap((entity) => entity.fields.map((field) => field.display)),
  ...[...input.parts.pages, ...input.parts.forms].map((screen) => screen.display),
  ...input.roles,
]

/** A kind of thing, a page or form, or a role named alone (never with `in`). */
const resolveWhole = (input: PlanInput, said: string): Resolved | undefined => {
  const entity = resolveEntity(input.parts, said)
  const screen = resolveScreen(input.parts, said)
  if ('entity' in entity && (screen === undefined || !saysPage(input.parts, said)))
    return { target: { table: entity.entity.name }, display: entity.entity.display }
  if (screen !== undefined) return screen
  const role = input.roles.find((candidate) => isSameBusinessName(said, candidate))
  return role === undefined ? undefined : { target: { role }, display: `the ${role} role` }
}

/** The refusal of a target the app does not have, offering the nearest names. */
const unknownTarget = (input: PlanInput, said: string, scope: string | undefined): EditPlan => {
  const near = nearestBusinessNames(said, knownNames(input), 3)
  const where = scope === undefined ? '' : ` in ${scope}`
  const hint = near.length > 0 ? ` Did you mean ${near.join(', ')}?` : ''
  return refuse(
    'unknown-name',
    `This app has nothing called "${said}"${where}.${hint} Nothing was changed.`,
    near
  )
}

/**
 * What `for` (and `in`) names: a kind of thing first, then a detail, a page or
 * form, a role. With `in`, only a detail of that kind of thing.
 */
const resolveTarget = (input: PlanInput, args: RememberArguments): Resolved | EditPlan => {
  if (args.for === undefined) return { target: undefined, display: undefined }
  const several = args.in === undefined ? severalKinds(input.parts, args.for) : undefined
  if (several !== undefined) return several
  const found =
    args.in === undefined
      ? (resolveWhole(input, args.for) ?? resolveDetail(input.parts, args.for, undefined))
      : resolveDetail(input.parts, args.for, args.in)
  return found ?? unknownTarget(input, args.for, args.in)
}

const isPlan = (value: Resolved | EditPlan): value is EditPlan => 'kind' in value

/** A rule compared as said: spaces and letter case ignored. */
const sameRule = (a: string, b: string): boolean =>
  a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase()

/** Whether `entry` is the one this call names. */
const names = (args: RememberArguments, entry: GlossaryEntry): boolean =>
  args.term !== undefined
    ? 'term' in entry && isSameBusinessName(args.term, entry.term)
    : !('term' in entry) && args.rule !== undefined && sameRule(args.rule, entry.rule)

/** The word or rule an entry holds, as the person said it. */
const wordsOf = (entry: GlossaryEntry): string => ('term' in entry ? entry.term : entry.rule)

/** The entry this call writes, keys in the order the manual shows them. */
const entryOf = (args: RememberArguments, target: Target | undefined): GlossaryEntry =>
  args.term !== undefined
    ? {
        term: args.term,
        ...(args.meaning === undefined ? {} : { meaning: args.meaning }),
        ...target,
        ...(args.avoid === undefined ? {} : { avoid: args.avoid }),
      }
    : { rule: args.rule ?? '', ...target }

/** `said` with the term or rule written as `existing` has it. */
const keepWording = (existing: GlossaryEntry, said: GlossaryEntry): GlossaryEntry => {
  if ('term' in existing) return 'term' in said ? { ...said, term: existing.term } : said
  return 'term' in said ? said : { ...said, rule: existing.rule }
}

/** Two entries holding the same keys and values. */
const sameEntry = (a: GlossaryEntry, b: GlossaryEntry): boolean =>
  JSON.stringify(Object.entries(a).toSorted(([x], [y]) => x.localeCompare(y))) ===
  JSON.stringify(Object.entries(b).toSorted(([x], [y]) => x.localeCompare(y)))

// ---------------------------------------------------------------------------
// The glossary in the root file, as text: only its lines change
// ---------------------------------------------------------------------------

type Lines = readonly string[]

/** The root `glossary:` key when it is written as a list in the root file. */
const glossaryList = (
  lines: Lines
): { readonly line: number; readonly body: YamlBlock } | 'none' | undefined => {
  const found = findKey(lines, rootBlock(lines), 'glossary')
  if (found === undefined) return 'none'
  return found.inline === '' ? { line: found.line, body: found.body } : undefined
}

/** The file with `edit` made on its lines, the glossary's list opened first whatever its layout. */
const editingGlossary = (
  text: string,
  path: LayoutPath,
  edit: (lines: Lines) => Lines | undefined
): string | undefined => {
  const edited = editInAnyLayout(text, () => [path], edit)
  return edited.ok ? edited.text : undefined
}

/** The file with `entry` appended to the glossary, the key added when absent. */
const appendEntry = (text: string, entry: GlossaryEntry): string | undefined =>
  editingGlossary(text, { steps: ['glossary'], last: 'open' }, (given) => {
    const root = rootBlock(given)
    const lines = dropEmptyFlow(given, root, 'glossary')
    const list = glossaryList(lines)
    if (list === undefined) return undefined
    if (list === 'none')
      return insertLines(lines, appendPoint(lines, root), [
        `${' '.repeat(root.indent)}glossary:`,
        ...renderSequenceItem(entry, root.indent + 2),
      ])
    return insertLines(
      lines,
      appendPoint(lines, list.body),
      renderSequenceItem(entry, list.body.indent)
    )
  })

/** The file with item `index` of the glossary replaced by `entry`, or removed when none. */
const rewriteEntry = (
  text: string,
  index: number,
  entry: GlossaryEntry | undefined
): string | undefined =>
  editingGlossary(text, { steps: ['glossary', index], last: 'keep' }, (lines) => {
    const list = glossaryList(lines)
    if (list === undefined || list === 'none') return undefined
    const items = sequenceItems(lines, list.body)
    const item = items[index]
    if (item === undefined) return undefined
    if (entry === undefined && items.length === 1)
      return [...lines.slice(0, list.line), ...lines.slice(item.end)]
    const replacement = entry === undefined ? [] : renderSequenceItem(entry, list.body.indent)
    return [...lines.slice(0, item.start), ...replacement, ...lines.slice(item.end)]
  })

// ---------------------------------------------------------------------------

/** "Customer", "the rule …", with what it names when it names something. */
const rememberedWords = (entry: GlossaryEntry, display: string | undefined): string => {
  if ('term' in entry) {
    const meaning = entry.meaning === undefined ? '' : `: ${entry.meaning.replace(/\.$/, '')}`
    const about = display === undefined ? '' : ` It is your word for ${display}.`
    return `Remembered ${entry.term}${meaning}.${about}`
  }
  const about = display === undefined ? '' : ` It is about ${display}.`
  return `Remembered the rule: ${entry.rule.replace(/\.$/, '')}.${about}`
}

const LEFT_ALONE = 'Nothing people see in the app changes.'

/** What a word remembered says: assistants read it, the app does nothing with it. */
const NOTE = `This is a note for assistants, which the app does not apply. ${LEFT_ALONE}`

/** What a rule remembered says: the app does nothing with it, and what would hold it. */
const NOT_ENFORCED = `This is a note for assistants. The app does not enforce it: change (unique, required, default) on a detail, or set_access, would. ${LEFT_ALONE}`

/** Forget the entry this call names, or refuse with the words the glossary holds. */
const planForget = (input: PlanInput, args: RememberArguments): EditPlan => {
  const glossary = input.parts.glossary ?? []
  const index = glossary.findIndex((entry) => names(args, entry))
  const said = args.term ?? args.rule ?? ''
  const entry = glossary[index]
  if (entry === undefined) {
    const held = glossary.map(wordsOf)
    const near = nearestBusinessNames(said, held, 3)
    const offered = near.length > 0 ? near : held.slice(0, 5)
    return refuse(
      'not-found',
      held.length === 0
        ? `The app holds no word or rule yet, so there is no "${said}" to forget. Nothing was changed.`
        : `The app holds no "${said}" to forget. It holds: ${offered.join(', ')}. Nothing was changed.`,
      offered
    )
  }
  const content = rewriteEntry(input.text, index, undefined)
  if (content === undefined) return cannotPlace("The business's words")
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'label', name: wordsOf(entry) }],
    summary: `Forgot ${'term' in entry ? entry.term : `the rule: ${entry.rule}`}. It was a note for assistants. ${LEFT_ALONE}`,
    unseen: true,
  }
}

/**
 * Plan one `remember` call against the app as it is: a refusal, the answer that
 * it is already so, or the write of the glossary's lines.
 */
/** A word that would say nothing beyond itself: refused before anything is read. */
const bareWord = (args: RememberArguments): EditPlan | undefined =>
  args.term !== undefined &&
  args.meaning === undefined &&
  args.for === undefined &&
  args.avoid === undefined
    ? refuse(
        'invalid-arguments',
        `Say what ${args.term} means (meaning), what in the app it stands for (for), or the words the business avoids for it (avoid). Nothing was changed.`
      )
    : undefined

/** Write the entry this call states, or answer that the app already holds it. */
const planKeep = (input: PlanInput, args: RememberArguments, resolved: Resolved): EditPlan => {
  const glossary = input.parts.glossary ?? []
  const index = glossary.findIndex((candidate) => names(args, candidate))
  const existing = glossary[index]
  // A word or a rule said again keeps the wording the business first gave it.
  const said = entryOf(args, resolved.target)
  const entry = existing === undefined ? said : keepWording(existing, said)
  if (existing !== undefined && sameEntry(existing, entry))
    return alreadySo(`The app already knows ${'term' in entry ? entry.term : 'this rule'}.`)
  const content =
    existing === undefined ? appendEntry(input.text, entry) : rewriteEntry(input.text, index, entry)
  if (content === undefined) return cannotPlace("The business's words")
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'label', name: wordsOf(entry) }],
    summary: `${rememberedWords(entry, resolved.display)} ${'rule' in entry ? NOT_ENFORCED : NOTE}`,
    unseen: true,
  }
}

/**
 * Plan one `remember` call against the app as it is: a refusal, the answer that
 * it is already so, or the write of the glossary's lines.
 */
export const planRemember = (input: PlanInput, args: RememberArguments): EditPlan => {
  const refused = notExactlyOne(args)
  if (refused !== undefined) return refused
  if (args.forget === true) return planForget(input, args)
  const bare = bareWord(args)
  if (bare !== undefined) return bare
  const resolved = resolveTarget(input, args)
  return isPlan(resolved) ? resolved : planKeep(input, args, resolved)
}
