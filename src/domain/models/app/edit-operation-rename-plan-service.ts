/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `rename_label`: the business calls something by another word, so the app
 * does. The word changes in every label that says it, in the language it was
 * said in; a longer text that says it is left and counted, and each other
 * language keeps its own word. A stored name never changes: no data moves.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { readYaml } from '@/domain/kernel/config-parsing/yaml-open-path'
import { editToTree } from '@/domain/kernel/config-parsing/yaml-tree-edit'
import {
  isSameBusinessName,
  pluralOf,
  singularOf,
} from '@/domain/kernel/matching/business-name-match'
import { showMeFor, shownAt } from './edit-operation-address-service'
import { changeLabels, changeOwnLabel, type LabelsLeft } from './edit-operation-app-labels-service'
import {
  entityCalled,
  fieldCalled,
  readAppParts,
  resolveEntity,
  type AppParts,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import {
  appLanguagesOf,
  humanize,
  wordReaderIn,
  type AppLanguage,
} from './edit-operation-app-words-service'
import {
  alreadySo,
  cannotPlace,
  listWords,
  refuse,
  unknownEntity,
  type EditPlan,
  type PlanInput,
} from './edit-operation-plan-service'
import {
  becomesSecret,
  detailsLeft,
  withSecretsKept,
} from './edit-operation-rename-details-service'
import {
  renameTargets,
  severalNamed,
  targetsWithin,
  unknownName,
  type RenameTarget,
} from './edit-operation-rename-target-service'
import { namesSaid } from './edit-operation-said-name-service'
import { renamedSecretWords } from './edit-operation-secret-detail-service'
import { accountsNameIsBuiltInWords, isAccountsName } from './edit-operation-sign-in-service'
import { changeWord, inCaseOf, type WordForms } from './edit-operation-word-change-service'
import { setFieldValue } from './edit-operation-yaml-service'
import { renameThroughGlossary } from './glossary/glossary-service'
import type { ScreenPart } from './edit-operation-screen-parts-service'
import type { AppPart, RenameLabelArguments } from '@/domain/models/api/config'

type Node = Readonly<Record<string, unknown>>

/** A rename read: the app, the language spoken, and the old and the new name in it. */
interface Renaming {
  readonly doc: Node
  readonly language: AppLanguage | undefined
  readonly from: WordForms
  readonly to: WordForms
}

const NO_LABEL_LEFT: LabelsLeft = { keys: new Set(), fields: new Set() }

/** The language `from` is said in: the first one where `words` has it, else the one the app opens in. */
const languageOf = (
  doc: Node,
  from: string,
  words: readonly unknown[]
): AppLanguage | undefined => {
  const languages = appLanguagesOf(doc)
  const names = namesSaid(from).map(({ name }) => name)
  return (
    languages.find((language) => {
      const read = wordReaderIn(doc, language)
      return words.some((word) => {
        const shown = read(word)
        return shown !== undefined && names.some((name) => isSameBusinessName(name, shown))
      })
    }) ?? languages[0]
  )
}

/** "Français keeps \"Entreprises\"." for each other language that has its own word for it. */
const keptWords = (doc: Node, said: AppLanguage | undefined, written: unknown): string => {
  const kept = appLanguagesOf(doc)
    .filter(({ code }) => code !== said?.code)
    .flatMap((language) => {
      const word =
        typeof written === 'string' && written.startsWith('$t:')
          ? wordReaderIn(doc, language)(written)
          : undefined
      return word === undefined ? [] : [`${language.label} keeps "${word}"`]
    })
  return kept.length === 0 ? '' : ` ${listWords(kept)}.`
}

/** How many longer texts still say the old word. */
const longerWords = (longer: number, word: string): string =>
  longer === 0
    ? ''
    : longer === 1
      ? ` One longer text still says "${word}": it was left as written.`
      : ` ${longer} longer texts still say "${word}": they were left as written.`

/** Every other kind of thing, and every detail, whose shown name differs between two readings of the app. */
const namesFollowing = (before: AppParts, after: AppParts, renamed: string): readonly AppPart[] => {
  const pairs = after.entities.map((entity) => ({
    entity,
    had: before.entities.find(({ name }) => name === entity.name),
  }))
  return [
    ...pairs
      .filter(({ entity, had }) => entity.name !== renamed && had?.display !== entity.display)
      .map(({ entity }) => ({ kind: 'label' as const, name: entity.display })),
    ...pairs.flatMap(({ entity, had }) =>
      entity.fields
        .filter(
          (field) => had?.fields.find(({ name }) => name === field.name)?.display !== field.display
        )
        .map((field) => ({ kind: 'label' as const, name: field.display, entity: entity.display }))
    ),
  ]
}

/** The most parts one answer names as changed. */
const CHANGED_MAX = 50

/** The document with a kind of thing's own two labels set, where they are written in place or missing. */
const withOwnLabels = (doc: Node, entity: EntityPart, to: WordForms): Node => {
  const { tables } = doc
  if (!Array.isArray(tables)) return doc
  const named = (key: 'label' | 'labelPlural', word: string, table: Node): Node =>
    typeof table[key] === 'string' && table[key].startsWith('$t:') ? {} : { [key]: word }
  return {
    ...doc,
    tables: tables.map((table: unknown) =>
      isRecord(table) && table['name'] === entity.name
        ? { ...table, ...named('label', to.one, table), ...named('labelPlural', to.many, table) }
        : table
    ),
  }
}

/** The names of a kind of thing as `language` shows them, for one and for several. */
const formsIn = (doc: Node, language: AppLanguage | undefined, entity: EntityPart): WordForms => {
  const read = wordReaderIn(doc, language)
  const one = read(entity.raw['label'])
  const many = read(entity.raw['labelPlural']) ?? (one === undefined ? undefined : pluralOf(one))
  const shown = many ?? humanize(entity.name)
  return { one: one ?? singularOf(shown), many: shown }
}

/** The new name for one and for several, written as the old one is. */
const newForms = (to: string, { many }: WordForms): WordForms => {
  const said = to.trim()
  const cased = /^\p{Lu}/u.test(many) ? inCaseOf(said, 'Aa') : said
  return { one: singularOf(cased), many: pluralOf(cased) }
}

/**
 * A kind of thing shown under the same name as another one: its own two labels
 * change and nothing else, since a word both are called by does not say which.
 */
const renameToldApart = (
  input: PlanInput,
  entity: EntityPart,
  { doc, language, from, to }: Renaming
): EditPlan => {
  const place = { table: entity.name }
  const { label, labelPlural } = entity.raw
  const relabelled = changeOwnLabel(doc, language, {
    place,
    property: 'label',
    written: label,
    shown: from.one,
    to: to.one,
  })
  const content = editToTree(
    input.text,
    changeOwnLabel(relabelled, language, {
      place,
      property: 'labelPlural',
      written: labelPlural,
      shown: from.many,
      to: to.many,
    })
  )
  if (content === undefined) return cannotPlace(entity.display)
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'label', name: to.many }],
    summary: `${entity.display} are now called ${to.many}.${keptWords(doc, language, labelPlural ?? label)} Their data is unchanged.`,
    showMe: showMeFor(input.parts, entity.name),
  }
}

const renameEntity = (
  input: PlanInput,
  entity: EntityPart,
  args: RenameLabelArguments
): EditPlan => {
  const doc = readYaml(input.text)
  if (!isRecord(doc)) return cannotPlace(entity.display)
  const { label } = entity.raw
  const several = entity.raw['labelPlural'] ?? label
  const language = languageOf(doc, args.from, [several, label])
  const from = formsIn(doc, language, entity)
  const to = newForms(args.to, from)
  if (from.many === to.many) return alreadySo(`${from.many} are already called so.`)
  const clash = entityCalled(
    { ...input.parts, entities: input.parts.entities.filter((other) => other !== entity) },
    args.to
  )
  if (clash !== undefined)
    return refuse('already-exists', `This app already has ${clash.display}. Nothing was changed.`)
  if (entity.isToldApart === true)
    return renameToldApart(input, entity, { doc, language, from, to })
  const word = { from, to, language: language?.code }
  const read = wordReaderIn(doc, language)
  const reads = (field: FieldPart): string => read(field.raw['label']) ?? field.display
  const kept = detailsLeft(input.parts, reads, word)
  const { doc: changed, longer } = changeLabels(doc, language, word, kept.left)
  const isInPlace = language === undefined || language.isDefault
  const next = isInPlace ? withOwnLabels(changed, entity, to) : changed
  const after = readAppParts(next)
  const readsNow = wordReaderIn(next, language)
  const secrets = withSecretsKept(
    editToTree(input.text, next),
    { parts: input.parts, read: reads },
    { parts: after, read: (field) => readsNow(field.raw['label']) ?? field.display }
  )
  const { content } = secrets
  if (content === undefined) return cannotPlace(entity.display)
  return {
    kind: 'write',
    content,
    changed: [
      { kind: 'label' as const, name: to.many },
      ...namesFollowing(input.parts, after, entity.name),
    ].slice(0, CHANGED_MAX),
    summary: `${from.many} are now called ${to.many}.${keptWords(doc, language, several)}${kept.words}${longerWords(longer, from.many)} Their data is unchanged.${secrets.words}`,
    showMe: showMeFor(input.parts, entity.name),
  }
}

const renameField = (
  input: PlanInput,
  { entity, field }: { readonly entity: EntityPart; readonly field: FieldPart },
  args: RenameLabelArguments
): EditPlan => {
  const doc = readYaml(input.text)
  if (!isRecord(doc)) return cannotPlace(`${field.display} in ${entity.display}`)
  const { label } = field.raw
  const language = languageOf(doc, args.from, [label])
  const { to } = args
  const shown = wordReaderIn(doc, language)(label) ?? field.display
  if (shown === to) return alreadySo(`${shown} is already called so.`)
  const others = { ...entity, fields: entity.fields.filter((other) => other !== field) }
  const clash = fieldCalled(others, to)
  if (clash !== undefined)
    return refuse(
      'already-exists',
      `${entity.display} already have a detail called ${clash.display}. Nothing was changed.`
    )
  const next = changeOwnLabel(doc, language, {
    place: { table: entity.name, field: field.name },
    property: 'label',
    written: label,
    shown,
    to,
  })
  const labelled = editToTree(input.text, next)
  const isSecret = becomesSecret(field, to)
  const content =
    isSecret && labelled !== undefined
      ? setFieldValue(labelled, entity.name, field.name, { writeOnly: true })
      : labelled
  if (content === undefined) return cannotPlace(`${field.display} in ${entity.display}`)
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'label', name: to, entity: entity.display }],
    summary: `${shown} in ${entity.display} is now called ${to}.${keptWords(doc, language, label)} Its data is unchanged.${isSecret ? renamedSecretWords([to]) : ''}`,
    showMe: showMeFor(input.parts, entity.name, field.name),
  }
}

/** A word only a menu, a title or a heading shows: it changes wherever a label says it. */
const renamePage = (
  input: PlanInput,
  page: ScreenPart,
  args: RenameLabelArguments
): EditPlan | undefined => {
  const doc = readYaml(input.text)
  if (!isRecord(doc)) return undefined
  const [language] = appLanguagesOf(doc)
  const from = { one: singularOf(page.display), many: pluralOf(page.display) }
  const to = newForms(args.to, from)
  const word = { from, to, language: language?.code }
  const { doc: next, longer } = changeLabels(doc, language, word, NO_LABEL_LEFT)
  const content = editToTree(input.text, next)
  if (content === undefined) return cannotPlace(`The page ${page.display}`)
  if (content === input.text) return undefined
  const name = changeWord(page.display, word).text
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'label', name, ...shownAt(input.parts, page) }],
    summary: `The page ${page.display} is now called ${name}, at the same address.${longerWords(longer, page.display)}`,
    ...shownAt(input.parts, page),
  }
}

/**
 * Rename the one part a name found. A kind of thing is never renamed for the
 * accounts of the people who sign in, which are built in.
 */
const renameOne = (input: PlanInput, only: RenameTarget, args: RenameLabelArguments): EditPlan => {
  if (only.kind === 'field') return renameField(input, only, args)
  if (only.kind === 'page')
    return renamePage(input, only.page, args) ?? unknownName(input.parts, args)
  if (isAccountsName(args.to))
    return refuse('already-exists', accountsNameIsBuiltInWords(args.to, only.entity.display))
  return renameEntity(input, only.entity, args)
}

/** `rename_label`: change what the app calls something, never its stored name. */
export const planRenameLabel = (input: PlanInput, sent: RenameLabelArguments): EditPlan => {
  const { parts } = input
  const args = renameThroughGlossary(parts, parts.glossary, sent)
  const scope = args.in === undefined ? undefined : resolveEntity(parts, args.in)
  if (scope !== undefined && !('entity' in scope))
    return unknownEntity(parts, args.in ?? '', scope.suggestions)
  const targets =
    scope === undefined
      ? renameTargets(parts, args.from)
      : targetsWithin(parts, scope.entity, args.from)
  const [only, ...others] = targets
  if (only === undefined) return unknownName(parts, args)
  return others.length > 0 ? severalNamed(args.from, targets) : renameOne(input, only, args)
}
