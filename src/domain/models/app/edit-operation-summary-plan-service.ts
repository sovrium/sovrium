/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `add_summary`: one figure, or one chart, over the records of one kind of
 * thing, on a page.
 *
 * A figure is a `kpi` card (a count, a total or an average, written in the
 * app's currency for a money detail); `by` makes it a bar chart, one bar per
 * option of a choice or per month of a date. `if` is the page's own filter
 * grammar, "today" its relative date. The server computes every figure as the
 * person reading the page, like every read. The page is one the app has, named
 * by its name or its address; by default a Dashboard for signed-in people, made
 * at its first use and reused after. In an app nobody signs in to there is no
 * default, since a Dashboard would show the figures to every visitor: the
 * refusal hands over the call that names a page the app has. A page shows the
 * same figure or chart once, whatever its title. Pure.
 */

import { canonicalJson } from '@/domain/kernel/format/canonical-json'
import { nearestBusinessNames } from '@/domain/kernel/matching/business-name-match'
import { addressOf, atAddress, shownAt } from './edit-operation-address-service'
import {
  isChoiceKind,
  kindOfType,
  resolveEntity,
  resolveField,
  resolvePage,
  type AppParts,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import { pageFilterOf, type ResolvedCondition } from './edit-operation-condition-filter-service'
import {
  conditionWords,
  resolveConditions,
  unknownDetail,
} from './edit-operation-condition-service'
import { withNewPage, withPartOnPage } from './edit-operation-new-page-service'
import { shownInside } from './edit-operation-page-frame-service'
import {
  alreadySo,
  cannotPlace,
  listWords,
  NOBODY_SIGNS_IN,
  refuse,
  unknownEntity,
  type EditPlan,
  type PlanInput,
} from './edit-operation-plan-service'
import type { ScreenPart } from './edit-operation-screen-parts-service'
import type { AddSummaryArguments } from '@/domain/models/api/config'

type Node = Readonly<Record<string, unknown>>

const isPlan = (value: unknown): value is EditPlan =>
  typeof value === 'object' && value !== null && 'kind' in value && 'result' in value

const NOTHING = 'Nothing was changed.'

const FUNCTIONS = { count: 'count', total: 'sum', average: 'avg' } as const

const NUMERIC_KINDS: ReadonlySet<string> = new Set(['number', 'money', 'percent'])

/** The records the summary reads: the table, and the filter `if` makes. */
const dataSourceOf = (
  entity: EntityPart,
  conditions: readonly ResolvedCondition[]
): Node | EditPlan => {
  if (conditions.length === 0) return { table: entity.name }
  return { table: entity.name, filter: pageFilterOf(conditions) }
}

/** The detail a total or an average reads, or the refusal naming the ones that can be read. */
const measuredField = (
  entity: EntityPart,
  args: AddSummaryArguments
): FieldPart | undefined | EditPlan => {
  if (args.show === 'count') return undefined
  const numeric = entity.fields.filter((field) => NUMERIC_KINDS.has(kindOfType(field.type) ?? ''))
  const can =
    numeric.length > 0
      ? `Details that can be: ${listWords(numeric.map((field) => field.display))}.`
      : `${entity.display} have no number or money detail.`
  if (args.of === undefined)
    return refuse(
      'invalid-arguments',
      `A ${args.show} needs "of", the detail to read. ${can} ${NOTHING}`
    )
  const field = resolveField(entity, args.of)
  if (field === undefined) return unknownDetail(entity, args.of, ' to read')
  if (NUMERIC_KINDS.has(kindOfType(field.type) ?? '')) return field
  return refuse(
    'invalid-arguments',
    `${field.display} is not a number or money detail, so it has no ${args.show}. ${can} ${NOTHING}`,
    numeric.map((each) => each.display)
  )
}

/** The detail a chart groups by: a choice (a bar per option) or a date (a bar per month). */
const groupField = (entity: EntityPart, by: string): FieldPart | EditPlan => {
  const field = resolveField(entity, by)
  if (field === undefined) return unknownDetail(entity, by, ' to group by')
  const kind = kindOfType(field.type) ?? ''
  if (['choice', 'status', 'date', 'date-and-time'].includes(kind)) return field
  const usable = entity.fields.filter((each) =>
    ['choice', 'status', 'date', 'date-and-time'].includes(kindOfType(each.type) ?? '')
  )
  return refuse(
    'invalid-arguments',
    `"by" takes a choice or a date detail, and ${field.display} is neither. ${usable.length > 0 ? `${entity.display} can be grouped by ${listWords(usable.map((each) => each.display))}.` : `${entity.display} have none.`} ${NOTHING}`,
    usable.map((each) => each.display)
  )
}

/** What the figure is called when the person gave no title: "Total amount". */
const defaultTitle = (
  entity: EntityPart,
  show: AddSummaryArguments['show'],
  measured?: FieldPart
): string =>
  measured === undefined
    ? `Number of ${entity.display.toLowerCase()}`
    : `${show === 'total' ? 'Total' : 'Average'} ${measured.display.toLowerCase()}`

/** A figure card. */
const kpiOf = (
  title: string,
  source: Node,
  show: AddSummaryArguments['show'],
  measured?: FieldPart
): Node => {
  const currency =
    typeof measured?.raw['currency'] === 'string' ? measured.raw['currency'] : undefined
  return {
    type: 'kpi',
    label: title,
    dataSource: source,
    kpiAggregate: {
      function: FUNCTIONS[show],
      ...(measured === undefined ? {} : { field: measured.name }),
    },
    ...(currency === undefined ? {} : { kpiFormat: { type: 'currency', options: { currency } } }),
  }
}

/** What a figure or a chart is made of: its title, its records, what it computes. */
interface Measure {
  readonly title: string
  readonly source: Node
  readonly show: AddSummaryArguments['show']
  readonly measured: FieldPart | undefined
}

/** A bar chart: one bar per option of a choice, or per month of a date. */
const chartOf = ({ title, source, show, measured }: Measure, group: FieldPart): Node => {
  const dated = !isChoiceKind(kindOfType(group.type))
  return {
    type: 'chart',
    chartType: 'bar',
    dataSource: source,
    chartAggregate: {
      function: FUNCTIONS[show],
      ...(measured === undefined ? {} : { field: measured.name }),
      groupBy: group.name,
      ...(dated ? { interval: 'month' } : {}),
    },
    xAxis: {
      field: group.name,
      label: dated ? 'Month' : group.written,
      ...(dated ? { format: 'date' } : {}),
    },
    ...(measured === undefined ? {} : { series: [{ field: measured.name, label: title }] }),
  }
}

/** The records a figure reads: its conditions, and the data source they filter. */
const sourceOf = (
  entity: EntityPart,
  args: AddSummaryArguments
): { readonly conditions: readonly ResolvedCondition[]; readonly source: Node } | EditPlan => {
  const conditions = resolveConditions(entity, args.if ?? [])
  if (isPlan(conditions)) return conditions
  const source = dataSourceOf(entity, conditions)
  return isPlan(source) ? source : { conditions, source }
}

/** A figure or a chart to place: how it is written, and how it is said under a title. */
interface BuiltSummary {
  readonly component: Node
  readonly title: string
  /** What it is called when nobody gave it a title. */
  readonly untitled: string
  readonly wordsFor: (title: string) => string
}

/** The figure or chart the call describes, with its words, or why it cannot be one. */
const buildComponent = (entity: EntityPart, args: AddSummaryArguments): BuiltSummary | EditPlan => {
  const measured = measuredField(entity, args)
  if (isPlan(measured)) return measured
  const group = args.by === undefined ? undefined : groupField(entity, args.by)
  if (isPlan(group)) return group
  const read = sourceOf(entity, args)
  if (isPlan(read)) return read
  const { conditions, source } = read
  const untitled = defaultTitle(entity, args.show, measured)
  const title = args.title ?? untitled
  const which = conditions.length === 0 ? '' : ` where ${conditionWords(conditions)}`
  if (group === undefined)
    return {
      component: kpiOf(title, source, args.show, measured),
      title,
      untitled,
      wordsFor: (said) => `the figure ${said}${which}`,
    }
  const per = isChoiceKind(kindOfType(group.type)) ? group.display : 'month'
  return {
    component: chartOf({ title, source, show: args.show, measured }, group),
    title,
    untitled,
    wordsFor: (said) => `a chart of ${said} per ${per}${which}`,
  }
}

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * What a figure or a chart computes, over which records and split how: two
 * components spelled the same here are the same figure, whatever their title.
 */
const computes = (component: Node): string =>
  canonicalJson({
    type: component['type'],
    chartType: component['chartType'],
    dataSource: component['dataSource'],
    kpiAggregate: component['kpiAggregate'],
    chartAggregate: component['chartAggregate'],
  })

/** The title a figure or a chart shows, when it has one: a count chart has none. */
const titleOf = (component: Node): string | undefined => {
  const { series } = component
  const first: unknown = Array.isArray(series) ? series[0] : undefined
  const title = component['type'] === 'kpi' ? component['label'] : isNode(first) && first['label']
  return typeof title === 'string' ? title : undefined
}

/** The page a person named, or the refusal naming the pages there are. */
const namedPage = (parts: AppParts, said: string): ScreenPart | EditPlan => {
  const page = resolvePage(parts, said)
  if (page !== undefined) return page
  const known = parts.pages.map((candidate) => candidate.display)
  const near = nearestBusinessNames(said, known)
  return refuse(
    'unknown-name',
    `This app has no page "${said}". ${known.length > 0 ? `Its pages: ${listWords(known.slice(0, 5))}.` : 'It has no page yet: add one with add_page first.'} ${NOTHING}`,
    near.length > 0 ? near : known
  )
}

/** The refusal of a summary with no page in an app nobody signs in to, with the call that names one. */
const nobodyForDashboard = (
  parts: AppParts,
  entity: EntityPart,
  args: AddSummaryArguments
): EditPlan => {
  const page = parts.pages.find((candidate) => candidate.shows.has(entity.name)) ?? parts.pages[0]
  const next =
    page === undefined
      ? 'A page for visitors comes first, with add_page, once who may see it is decided.'
      : `To show it on a page the app has, call add_summary as in ${JSON.stringify({ ...args, page: page.display })}.`
  return refuse(
    'missing-prerequisite',
    `${NOBODY_SIGNS_IN}, so a Dashboard would show the figure to every visitor. ${NOTHING} ${next}`
  )
}

const DASHBOARD = 'Dashboard'

/** The page the summary lands on: named, the app's Dashboard, or a Dashboard to make. */
const targetPage = (
  input: PlanInput,
  entity: EntityPart,
  args: AddSummaryArguments
): { readonly page: ScreenPart } | { readonly make: true } | EditPlan => {
  if (args.page !== undefined) {
    const page = namedPage(input.parts, args.page)
    return isPlan(page) ? page : { page }
  }
  if (!input.signIn) return nobodyForDashboard(input.parts, entity, args)
  const dashboard = resolvePage(input.parts, DASHBOARD)
  return dashboard === undefined ? { make: true } : { page: dashboard }
}

/** `add_summary`: a figure or a chart of one kind of thing's records, on a page. */
export const planAddSummary = (input: PlanInput, args: AddSummaryArguments): EditPlan => {
  const resolved = resolveEntity(input.parts, args.entity)
  if (!('entity' in resolved)) return unknownEntity(input.parts, args.entity, resolved.suggestions)
  const { entity } = resolved
  const built = buildComponent(entity, args)
  if (isPlan(built)) return built
  const target = targetPage(input, entity, args)
  if (isPlan(target)) return target
  const words = built.wordsFor(built.title)
  if ('make' in target) {
    const added = withNewPage(input, input.text, {
      slug: 'dashboard',
      title: DASHBOARD,
      table: entity.name,
      forAnyone: false,
      shows: { component: built.component },
    })
    if (added === undefined) return cannotPlace('The pages of this app')
    return {
      kind: 'write',
      content: added.text,
      changed: [{ kind: 'page', name: DASHBOARD, showMe: '/dashboard' }],
      summary: `Added ${words} on a new Dashboard at /dashboard, for signed-in people.${added.menu}${added.words}`,
      showMe: '/dashboard',
    }
  }
  const { page } = target
  const same = computes(built.component)
  const shown = shownInside(page.components)
    .filter(isNode)
    .find((component) => computes(component) === same)
  if (shown !== undefined) {
    const has = built.wordsFor(titleOf(shown) ?? built.untitled)
    return alreadySo(`The page ${page.display} already shows ${has}.`, addressOf(input.parts, page))
  }
  const content = withPartOnPage(input.text, page.name, built.component)
  if (content === undefined) return cannotPlace(`The page ${page.display}`)
  return {
    kind: 'write',
    content,
    changed: [{ kind: 'page', name: page.display, ...shownAt(input.parts, page) }],
    summary: `Added ${words} to the page ${page.display}${atAddress(page)}.`,
    ...shownAt(input.parts, page),
  }
}
