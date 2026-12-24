/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `remove`: take one part out of the app, never by a guess.
 *
 * A name two parts share is refused naming both, with the call that names one
 * alone; a kind of thing another one links to is refused with the call that
 * removes the link first; a detail whose records hold values is counted first,
 * and answered `needs-consent` with how many would lose them. A kind of thing
 * is always asked first, records or not: taking it out also takes out the
 * pages, forms and automations that only it fed.
 */

import { nearestBusinessNames } from '@/domain/kernel/matching/business-name-match'
import {
  automationTableOf,
  humanize,
  resolveAutomation,
  resolveEntity,
  resolveField,
  resolvePage,
  singularDisplayOf,
  type AutomationPart,
  type EntityPart,
  type FieldPart,
  type ScreenPart,
} from './edit-operation-app-parts-service'
import { callWords, findDetail, recordsWords } from './edit-operation-change-plan-service'
import { NOTHING_WRITTEN } from './edit-operation-consent-words-service'
import { appDetailsOf } from './edit-operation-next-call-service'
import {
  cannotPlace,
  listWords,
  refuse,
  type EditPlan,
  type PlanInput,
} from './edit-operation-plan-service'
import { glossaryMeaningOf } from './edit-operation-resolve-service'
import { removeField, removeRootItem, setTableValue } from './edit-operation-yaml-service'
import type { RemoveArguments } from '@/domain/models/api/config'

const UNDO_WORDS = 'Undo brings it back.'

/** A detail removed: plainly when no record holds it, else counted and asked first. */
const planRemoveField = (input: PlanInput, entity: EntityPart, field: FieldPart): EditPlan => {
  const removed = removeField(input.text, entity.name, field.name)
  if (removed === undefined) return cannotPlace(`${field.display} of ${entity.display}`)
  const changed = [{ kind: 'field' as const, name: field.display, entity: entity.display }]
  return {
    kind: 'count',
    targets: [{ table: entity.name, column: field.name }],
    then: ([count]) => {
      if (count === 0)
        return {
          kind: 'write',
          content: removed,
          changed,
          summary: `Removed ${field.display} from ${entity.display}; no ${singularDisplayOf(entity).toLowerCase()} held one. ${UNDO_WORDS}`,
        }
      // A column holding values is dropped only from a kind of thing that allows it.
      const content = setTableValue(removed, entity.name, ['allowDestructive'], true)
      if (content === undefined) return cannotPlace(`${field.display} of ${entity.display}`)
      const held = recordsWords(count, entity)
      return {
        kind: 'write',
        content,
        changed,
        summary: `Removed ${field.display} from ${entity.display}, and the value ${held} held. ${UNDO_WORDS}`,
        stakes: {
          losses: [{ what: `${field.display} of ${held}`, count }],
          summary: `Removing ${field.display} from ${entity.display} would delete the value ${held} hold. ${NOTHING_WRITTEN}`,
        },
      }
    },
  }
}

/** The details of other kinds of thing that link to `entity`. */
const linksTo = (
  input: PlanInput,
  entity: EntityPart
): ReadonlyArray<{ readonly from: EntityPart; readonly field: FieldPart }> =>
  input.parts.entities
    .filter((other) => other.name !== entity.name)
    .flatMap((from) =>
      from.fields
        .filter((field) => field.raw['relatedTable'] === entity.name)
        .map((field) => ({ from, field }))
    )

/** The automations acting on `table`. */
const automationsOn = (input: PlanInput, table: string): readonly AutomationPart[] =>
  input.parts.automations.filter((automation) => automationTableOf(automation.raw) === table)

/** The screens showing `table` and nothing else. */
const onlyShowing = (screens: readonly ScreenPart[], table: string): readonly ScreenPart[] =>
  screens.filter((screen) => screen.shows.size === 1 && screen.shows.has(table))

/** A kind of thing removed, with the pages, forms and automations only it fed. */
const planRemoveEntity = (input: PlanInput, entity: EntityPart): EditPlan => {
  const link = linksTo(input, entity)[0]
  if (link !== undefined)
    return refuse(
      'missing-prerequisite',
      `${link.from.display} link to ${entity.display} through ${link.field.display}. Remove that link first: ${callWords({ thing: link.field.display, in: link.from.display })}, then call again. Nothing was changed.`
    )
  const shared = input.parts.pages.find(
    (page) => page.shows.has(entity.name) && page.shows.size > 1
  )
  if (shared !== undefined)
    return refuse(
      'missing-prerequisite',
      `The page ${shared.display} shows ${entity.display} beside other things. Remove that page first: ${callWords({ thing: shared.path })}, then call again. Nothing was changed.`
    )
  const pages = onlyShowing(input.parts.pages, entity.name)
  const forms = onlyShowing(input.parts.forms, entity.name)
  const automations = automationsOn(input, entity.name)
  const content = [
    ...pages.map((page) => ['pages', page.name] as const),
    ...forms.map((form) => ['forms', form.name] as const),
    ...automations.map((automation) => ['automations', automation.name] as const),
  ].reduce<string | undefined>(
    (text, [key, name]) => (text === undefined ? undefined : removeRootItem(text, key, name)),
    removeRootItem(input.text, 'tables', entity.name)
  )
  if (content === undefined) return cannotPlace(entity.display)
  const fed = [
    ...pages.map((page) => `the page ${page.display}`),
    ...forms.map((form) => `the form ${form.display}`),
    ...automations.map((automation) => `the automation ${humanize(automation.name)}`),
  ]
  const alsoWords = fed.length === 0 ? '' : ` with ${listWords(fed)}, which only it fed`
  const changed = [
    { kind: 'entity' as const, name: entity.display },
    ...pages.map((page) => ({ kind: 'page' as const, name: page.display })),
    ...automations.map((automation) => ({
      kind: 'automation' as const,
      name: humanize(automation.name),
    })),
  ]
  return {
    kind: 'count',
    targets: [{ table: entity.name }],
    // A whole kind of thing goes only once the person said yes, records or not.
    then: ([count]) => {
      const held = recordsWords(count, entity)
      const none = `no ${singularDisplayOf(entity).toLowerCase()} recorded yet`
      return {
        kind: 'write',
        content,
        changed,
        summary: `Removed ${entity.display}${alsoWords}; ${count === 0 ? 'none was recorded' : `${held} with it`}. ${UNDO_WORDS}`,
        stakes: {
          always: true,
          losses: [
            { what: count === 0 ? `${entity.display}, ${none}` : `the ${held} recorded`, count },
          ],
          summary:
            count === 0
              ? `Removing ${entity.display} takes it out of the app${alsoWords}, with ${none}. ${NOTHING_WRITTEN}`
              : `Removing ${entity.display} would delete the ${held} recorded${alsoWords}. ${NOTHING_WRITTEN}`,
        },
      }
    },
  }
}

/** A page removed by its name or address: what it showed stays recorded. */
const planRemovePage = (input: PlanInput, page: ScreenPart): EditPlan => {
  const content = removeRootItem(input.text, 'pages', page.name)
  if (content === undefined) return cannotPlace(`The page ${page.display}`)
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'page', name: page.display }],
    summary: `Removed the page ${page.display} at ${page.path}; what it showed is still recorded. ${UNDO_WORDS}`,
  }
}

/** An automation removed: its name is free again. */
const planRemoveAutomation = (input: PlanInput, automation: AutomationPart): EditPlan => {
  const content = removeRootItem(input.text, 'automations', automation.name)
  const name = humanize(automation.name)
  if (content === undefined) return cannotPlace(`The automation ${name}`)
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'automation', name }],
    summary: `Removed the automation ${name}: it no longer acts, and its name is free again. ${UNDO_WORDS}`,
  }
}

/** A detail named without `in`: the one kind of thing that has it, else a refusal. */
const planRemoveDetailAnywhere = (input: PlanInput, said: string): EditPlan => {
  const holders = input.parts.entities.flatMap((entity) => {
    const field = resolveField(entity, said)
    return field === undefined ? [] : [{ entity, field }]
  })
  const [only] = holders
  if (holders.length === 1 && only !== undefined)
    return planRemoveField(input, only.entity, only.field)
  if (holders.length > 1)
    return refuse(
      'ambiguous-name',
      `${listWords(holders.map(({ entity }) => entity.display))} each have ${said}. Say which: ${callWords({ thing: said, in: holders[0]?.entity.display ?? '' })}. Nothing was changed.`,
      holders.map(({ entity }) => entity.display)
    )
  // A word of the glossary is named, never removed through: a removal is said as the app says it.
  const meant = glossaryMeaningOf(input, said)
  if (meant !== undefined)
    return refuse(
      'unknown-name',
      `"${said}" is your word for ${meant}, and nothing is removed through a word of the glossary. If ${meant} is what goes, call again with it as the app names it. Nothing was changed.`,
      [meant]
    )
  const known = [
    ...input.parts.entities.map((entity) => entity.display),
    ...input.parts.pages.map((page) => page.display),
    ...input.parts.automations.map((automation) => humanize(automation.name)),
  ]
  const near = nearestBusinessNames(said, known)
  if (near.length > 0)
    return refuse(
      'unknown-name',
      `This app has nothing called "${said}". Did you mean ${listWords(near.map((name) => `"${name}"`))}? Nothing was changed.`,
      near
    )
  // A name found nowhere may be a detail in other words: name them all.
  const details = appDetailsOf(input.parts.entities)
  return refuse(
    'unknown-name',
    `This app has nothing called "${said}". Nothing was changed. ${details.words} Call again with the one meant, and "in".`,
    details.latestFirst
  )
}

/** A page, a kind of thing or an automation named alone; a name two of them share is refused. */
const planRemovePart = (input: PlanInput, thing: string): EditPlan => {
  const page = resolvePage(input.parts, thing)
  const resolved = resolveEntity(input.parts, thing)
  const entity = 'entity' in resolved ? resolved.entity : undefined
  const automation = resolveAutomation(input.parts, thing)
  if (page !== undefined && (entity !== undefined || automation !== undefined))
    return refuse(
      'ambiguous-name',
      `"${thing}" is both a page and ${entity === undefined ? 'an automation' : 'a kind of thing'}. To remove the page alone: ${callWords({ thing: page.path })}. To remove the other, remove the page first. Nothing was changed.`,
      [page.path]
    )
  if (entity !== undefined) return planRemoveEntity(input, entity)
  if (page !== undefined) return planRemovePage(input, page)
  if (automation !== undefined) return planRemoveAutomation(input, automation)
  return planRemoveDetailAnywhere(input, thing)
}

/** `remove`: one part out of the app. */
export const planRemove = (input: PlanInput, args: RemoveArguments): EditPlan => {
  const { thing } = args
  if (args.in !== undefined) {
    const found = findDetail(input, thing, args.in)
    if (found === undefined || 'kind' in found)
      return found ?? planRemoveDetailAnywhere(input, thing)
    return planRemoveField(input, found.entity, found.field)
  }
  if (!thing.trim().startsWith('/')) return planRemovePart(input, thing)
  const page = resolvePage(input.parts, thing)
  return page === undefined
    ? refuse('unknown-name', `This app has no page at ${thing.trim()}. Nothing was changed.`)
    : planRemovePage(input, page)
}
