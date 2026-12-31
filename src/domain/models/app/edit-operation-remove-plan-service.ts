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
 * and answered `needs-consent` with how many would lose them, blank text aside. A kind of thing
 * goes once nothing is recorded in it, and is always asked first: taking it out
 * also takes out the pages, forms and automations that only it fed.
 */

import { nearestBusinessNames } from '@/domain/kernel/matching/business-name-match'
import { atAddress } from './edit-operation-address-service'
import {
  automationTableOf,
  entitiesNamed,
  resolveAutomation,
  resolveField,
  saysPage,
  screensNamed,
  singularDisplayOf,
  type AutomationPart,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import { humanize } from './edit-operation-app-words-service'
import { findDetail } from './edit-operation-change-plan-service'
import { NOTHING_WRITTEN } from './edit-operation-consent-words-service'
import { leavingWords, refuseNeeded, removeField } from './edit-operation-detail-removal-service'
import {
  callWords,
  heldBackWords,
  recordsWords,
  refusedByRecords,
  TRASH_MANUAL,
  valuesHeld,
  type HeldBack,
} from './edit-operation-detail-words-service'
import { inBoth } from './edit-operation-loss-words-service'
import { appDetailsOf } from './edit-operation-next-call-service'
import { withoutLinesTo } from './edit-operation-page-links-service'
import {
  cannotPlace,
  listWords,
  refuse,
  type EditPlan,
  type PlanInput,
} from './edit-operation-plan-service'
import { glossaryMeaningOf } from './edit-operation-resolve-service'
import { severalKinds } from './edit-operation-several-kinds-service'
import { removeRootItem, setTableValue } from './edit-operation-yaml-service'
import type { ScreenPart } from './edit-operation-screen-parts-service'
import type { RemoveArguments } from '@/domain/models/api/config'

/**
 * A detail removed, from its kind of thing and from what only lists or fills
 * it: plainly when no record holds it, else counted and asked first. One that
 * something else is worked out or decided from is refused before any question.
 */
const planRemoveField = (input: PlanInput, entity: EntityPart, field: FieldPart): EditPlan => {
  const detail = { input, entity, field }
  const needed = refuseNeeded(detail)
  if (needed !== undefined) return needed
  const removed = removeField(input.text, entity.name, field.name)
  if (removed === undefined) return cannotPlace(`${field.display} of ${entity.display}`)
  const changed = [{ kind: 'field' as const, name: field.display, entity: entity.display }]
  const leaving = leavingWords(detail)
  return {
    kind: 'count',
    targets: [
      { table: entity.name, column: field.name, written: true, trashed: true },
      { table: entity.name, column: field.name, trashed: true },
    ],
    then: ([count, filled]) => {
      const none = `Removed ${field.display} from ${entity.display}; no ${singularDisplayOf(entity).toLowerCase()} held one.${leaving}`
      if (filled === 0) return { kind: 'write', content: removed, changed, summary: none }
      // A column holding anything, blank text too, is dropped only from a kind of thing that allows it.
      const content = setTableValue(removed, entity.name, ['allowDestructive'], true)
      if (content === undefined) return cannotPlace(`${field.display} of ${entity.display}`)
      const held = recordsWords(count, entity)
      return {
        kind: 'write',
        content,
        changed,
        summary:
          count === 0
            ? none
            : `Removed ${field.display} from ${entity.display}, and the value ${held} held.${leaving}`,
        stakes: {
          losses: [{ ...valuesHeld(field, count, entity), count }],
          summary: `Removing ${field.display} from ${entity.display} would delete the value ${held} hold.${leaving} ${NOTHING_WRITTEN}`,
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

/** Why a kind of thing that holds records stays: the trash keeps what is deleted, so for good. */
const stillHolds = (entity: EntityPart, held: HeldBack): string =>
  `${entity.display} cannot go while the app holds ${heldBackWords(held, entity)}. Delete ${held.count === 1 ? 'it' : 'them'} for good first${TRASH_MANUAL}. Or keep ${entity.display} and remove its page alone, then call again.`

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
  const removed = [
    ...pages.map((page) => ['pages', page.name] as const),
    ...forms.map((form) => ['forms', form.name] as const),
    ...automations.map((automation) => ['automations', automation.name] as const),
  ].reduce<string | undefined>(
    (text, [key, name]) => (text === undefined ? undefined : removeRootItem(text, key, name)),
    removeRootItem(input.text, 'tables', entity.name)
  )
  const left = withoutScreens(input, removed, [...pages, ...forms])
  if (left === undefined) return cannotPlace(entity.display)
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
  const targets = [{ table: entity.name, trashed: true as const }]
  return {
    kind: 'count',
    targets,
    // A whole kind of thing goes only once the person said yes, and once it is empty:
    // an app never starts by deleting the records of a kind of thing it lost.
    then: ([count]) => {
      const held = recordsWords(count, entity)
      const kinds = entity.display.toLowerCase()
      if (count !== undefined && count > 0)
        return refusedByRecords({ count, targets }, (kept) => stillHolds(entity, kept))
      const none = `no ${singularDisplayOf(entity).toLowerCase()} recorded yet`
      return {
        kind: 'write',
        content: left.text,
        changed,
        summary: `Removed ${entity.display}${alsoWords}; ${count === 0 ? 'none was recorded' : `${held} with it`}.${left.words}`,
        stakes: {
          always: true,
          losses: [
            count === 0
              ? {
                  ...inBoth(
                    `${entity.display}, ${none}`,
                    `${entity.display}, où rien n’est encore enregistré`
                  ),
                  count,
                }
              : { ...inBoth(`${held} recorded`, `un nombre inconnu de ${kinds}`), count },
          ],
          summary:
            count === 0
              ? `Removing ${entity.display} takes it out of the app${alsoWords}, with ${none}. ${NOTHING_WRITTEN}`
              : `Removing ${entity.display} would delete ${held} recorded${alsoWords}. ${NOTHING_WRITTEN}`,
        },
      }
    },
  }
}

/** `text`, the pages or forms `gone` out of it, with nothing in its menus leading to one. */
const withoutScreens = (
  input: PlanInput,
  text: string | undefined,
  gone: readonly ScreenPart[]
): ReturnType<typeof withoutLinesTo> =>
  text === undefined ? undefined : withoutLinesTo(text, gone, input.parts)

/** A page removed by its name or address: what it showed stays recorded. */
const planRemovePage = (input: PlanInput, page: ScreenPart): EditPlan => {
  const left = withoutScreens(input, removeRootItem(input.text, 'pages', page.name), [page])
  if (left === undefined) return cannotPlace(`The page ${page.display}`)
  return {
    kind: 'write',
    content: left.text,
    changed: [{ kind: 'page', name: page.display }],
    summary: `Removed the page ${page.display}${atAddress(page)}; what it showed is still recorded.${left.words}`,
  }
}

/** Whether `node`, or a component inside it, shows the form `name`. */
const showsForm = (node: unknown, name: string): boolean =>
  typeof node === 'object' &&
  node !== null &&
  Object.entries(node).some(
    ([key, value]) => (key === 'formRef' && value === name) || showsForm(value, name)
  )

/** A form removed by its address: what it collected stays recorded. */
const planRemoveForm = (input: PlanInput, form: ScreenPart): EditPlan => {
  const showing = input.parts.pages.filter((page) => showsForm(page.components, form.name))
  if (showing[0] !== undefined)
    return refuse(
      'missing-prerequisite',
      `The form ${form.display} is also on the ${showing.length === 1 ? 'page' : 'pages'} ${listWords(showing.map((page) => page.display))}, so it cannot go alone. To remove a page: ${callWords({ thing: showing[0].path })}. Nothing was changed.`
    )
  const left = withoutScreens(input, removeRootItem(input.text, 'forms', form.name), [form])
  if (left === undefined) return cannotPlace(`The form ${form.display}`)
  return {
    kind: 'write',
    content: left.text,
    changed: [{ kind: 'page', name: form.display }],
    summary: `Removed the form ${form.display}${atAddress(form)}; what it collected is still recorded.${left.words}`,
  }
}

/** The page or the form at an address. */
const planRemoveAddress = (input: PlanInput, path: string): EditPlan => {
  const [page] = screensNamed(input.parts.pages, path)
  if (page !== undefined) return planRemovePage(input, page)
  const [form] = screensNamed(input.parts.forms, path)
  return form === undefined
    ? refuse('unknown-name', `This app has no page or form at ${path}. Nothing was changed.`)
    : planRemoveForm(input, form)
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
    summary: `Removed the automation ${name}: it no longer acts, and its name is free again.`,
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

/** The refusal of a name two pages show, by the address of each. */
const refuseTwoPages = (thing: string, pages: readonly ScreenPart[]): EditPlan => {
  const paths = pages.map(({ path }) => path)
  return refuse(
    'ambiguous-name',
    `"${thing}" is the name of the pages at ${listWords(paths)}. Say which by its address: ${callWords({ thing: paths[0] })}. Nothing was changed.`,
    paths
  )
}

/** A page named alone, or the refusal of a name `shared` with a part of another kind. */
const planRemoveNamedPage = (
  input: PlanInput,
  thing: string,
  pages: readonly [ScreenPart, ...(readonly ScreenPart[])],
  shared: 'a kind of thing' | 'an automation' | undefined
): EditPlan => {
  const [page] = pages
  if (shared !== undefined)
    return refuse(
      'ambiguous-name',
      `"${thing}" is both a page and ${shared}. To remove the page alone: ${callWords({ thing: page.path })}. To remove the other, remove the page first. Nothing was changed.`,
      [page.path]
    )
  return pages.length > 1 ? refuseTwoPages(thing, pages) : planRemovePage(input, page)
}

/** What a name shares with a page, when it does. */
const sharedWith = (
  entity: EntityPart | undefined,
  automation: AutomationPart | undefined
): 'a kind of thing' | 'an automation' | undefined => {
  if (entity !== undefined) return 'a kind of thing'
  return automation === undefined ? undefined : 'an automation'
}

/** A page, a kind of thing or an automation named alone; a name two of them share is refused. */
const planRemovePart = (input: PlanInput, thing: string): EditPlan => {
  const [page, ...others] = screensNamed(input.parts.pages, thing)
  const isPageSaid = page !== undefined && saysPage(input.parts, thing)
  const several = isPageSaid ? undefined : severalKinds(input.parts, thing)
  if (several !== undefined) return several
  const [entity] = isPageSaid ? [] : entitiesNamed(input.parts, thing)
  const automation = resolveAutomation(input.parts, thing)
  if (page !== undefined)
    return planRemoveNamedPage(input, thing, [page, ...others], sharedWith(entity, automation))
  if (entity !== undefined) return planRemoveEntity(input, entity)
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
  return thing.trim().startsWith('/')
    ? planRemoveAddress(input, thing.trim())
    : planRemovePart(input, thing)
}
