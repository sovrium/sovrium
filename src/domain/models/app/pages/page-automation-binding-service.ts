/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  outputPathsNamedIn,
  type OutputPath,
} from '@/domain/models/app/pages/answer-reference-service'
import { ownFieldsOf } from '@/domain/models/app/pages/component-places-service'
import {
  placedTemplatesOf,
  renderedNodesWhere,
  someRenderedNode,
} from '@/domain/models/app/pages/component-tree-has-type'
import { drawnForReader, type PageReader } from '@/domain/models/app/pages/drawn-page-service'
import {
  CONTROL_ID_KEY,
  FIELD_CONTROL_PREFIX,
  stampControlIds,
} from '@/domain/models/app/pages/record-control-service'
import type { App } from '@/domain/models/app'

type Page = NonNullable<App['pages']>[number]
type Automation = NonNullable<App['automations']>[number]

/**
 * An automation with a `manual` trigger — the only kind a page press reaches.
 * The press starts its manual entry, under that entry's own role rule.
 */
export type ManualAutomation = Automation

const isManual = (automation: Automation): automation is ManualAutomation =>
  automation.triggers.some((trigger) => trigger.type === 'manual')

/**
 * Every `{ type: 'automation', name }` action `value` holds — a component's own
 * fields, or anything nested in them. Searched through every key rather than a
 * fixed list of places (`action`, `props.action`, a menu item's action), so a
 * component that grows a new place to hold an action is not silently missed.
 * The components a node keeps are not its own ({@link ownFieldsOf}): each is
 * asked where it is drawn.
 */
const automationActionsIn = (value: unknown): readonly Readonly<Record<string, unknown>>[] => {
  if (value === null || typeof value !== 'object') return []
  if (Array.isArray(value)) return value.flatMap(automationActionsIn)
  const record = value as Readonly<Record<string, unknown>>
  const own = record['type'] === 'automation' && typeof record['name'] === 'string' ? [record] : []
  return [...own, ...Object.values(record).flatMap(automationActionsIn)]
}

/** The name of every automation `value` starts ({@link automationActionsIn}). */
const automationsStartedBy = (value: unknown): readonly string[] =>
  automationActionsIn(value).map((action) => String(action['name']))

const carriesAutomationAction = (value: unknown, name: string): boolean =>
  automationsStartedBy(value).includes(name)

/**
 * {@link carriesAutomationAction}, less the actions the server judges on a
 * record: the `action` of a holder carrying a control id (`_controlId`, a row
 * action or a record-bound button {@link stampControlIds} gave one), whose
 * press names its record. A record sheet's footer actions never count, stamped
 * or not: one the walk stamps is judged on its record; one it cannot (a sheet
 * bound to a system read, which has no row of the app's, or one inside a
 * placed component template) runs only where a plain button elsewhere binds
 * the same automation, so a press naming no record is never its road. Classified per action holder — a row action item,
 * not the table node around it — and keyed on the stamp, which survives the
 * caller-view rebuild where object identity does not.
 */
const carriesUnjudgedAutomationAction = (value: unknown, name: string): boolean => {
  if (value === null || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.some((item) => carriesUnjudgedAutomationAction(item, name))
  const record = value as Readonly<Record<string, unknown>>
  if (record['type'] === 'automation' && record['name'] === name) return true
  const judged = typeof record[CONTROL_ID_KEY] === 'string'
  return Object.entries(record).some(
    ([key, nested]) =>
      !(judged && key === 'action') &&
      !(record['type'] === 'sheet' && key === 'actions') &&
      carriesUnjudgedAutomationAction(nested, name)
  )
}

/** A question asked of a component's own fields. */
type Binds = (own: Readonly<Record<string, unknown>>) => boolean

/** Whether `reader` is served, on one of `pages`, a node `binds` admits ({@link drawnForReader}). */
const drawsBinding = (
  app: App,
  pages: readonly Page[],
  binds: Binds,
  reader: PageReader
): boolean =>
  pages.some((page) =>
    someRenderedNode(drawnForReader(page, app, reader), [], (node) => binds(ownFieldsOf(node)))
  )

/** The places in `app.pages` of the pages binding each automation, by its name. */
type BindingPages = ReadonlyMap<string, ReadonlySet<number>>

/**
 * Per-`App` memo of {@link BindingPages}: which pages hold a button of an
 * automation is fixed by the config, so every page is walked once, and a press
 * draws those alone. A config reload builds a new `App` and misses here.
 */
const bindingPagesByApp = new WeakMap<App, BindingPages>()

const bindingPagesOf = (app: App): BindingPages => {
  const cached = bindingPagesByApp.get(app)
  if (cached !== undefined) return cached
  const templates = app.components ?? []
  const started = (app.pages ?? []).flatMap((page, index) => {
    const items = page.components ?? []
    return renderedNodesWhere(items, placedTemplatesOf(items, templates), () => true)
      .flatMap((node) => automationsStartedBy(ownFieldsOf(node)))
      .map((name) => ({ name, index }))
  })
  const pages = new Map(
    [...Map.groupBy(started, ({ name }) => name)].map(([name, held]) => [
      name,
      new Set(held.map(({ index }) => index)),
    ])
  )
  // eslint-disable-next-line functional/no-expression-statements -- memoization of a pure function over an immutable input is referentially transparent
  bindingPagesByApp.set(app, pages)
  return pages
}

/** Those of `pages` (`app.pages`, or the same pages stamped) that bind `name` as authored. */
const pagesStarting = (app: App, pages: readonly Page[], name: string): readonly Page[] => {
  const held = bindingPagesOf(app).get(name)
  return held === undefined ? [] : pages.filter((_, index) => held.has(index))
}

/**
 * Per-`App` memo of its pages with their control ids stamped: which bindings
 * are judged is fixed by the config, so it is read once per page, the first
 * time a press asks; a config reload builds a new `App` and misses here.
 */
const stampedPagesByApp = new WeakMap<App, readonly Page[]>()

const stampedPagesOf = (app: App): readonly Page[] => {
  const cached = stampedPagesByApp.get(app)
  if (cached !== undefined) return cached
  const stamped = (app.pages ?? []).map((page, index) => stampControlIds(page, index))
  // eslint-disable-next-line functional/no-expression-statements -- memoization of a pure function over an immutable input is referentially transparent
  stampedPagesByApp.set(app, stamped)
  return stamped
}

/**
 * The pages that place a component — a button, an alert-dialog confirm, a data
 * form, at any depth and inside any placed component template — whose action
 * runs the automation `name`. Read from the config as authored: nothing is
 * declared on the automation for this.
 */
export const pagesBindingAutomation = (app: App, name: string): readonly Page[] =>
  pagesStarting(app, app.pages ?? [], name)

/**
 * The automation `name` when a page press may run it for `reader`, otherwise
 * `undefined`: it is a `manual` automation, and some page binds it through a
 * node that page serves her.
 *
 * The page is read as it is served ({@link drawnForReader}): a page she is not
 * served holds nothing for her, and a node she is not shown is gone with all it
 * holds, wherever a component keeps it. The `record`, `query`, `declares` and
 * `runtime` gates are not judged at press time: there is no bound row or URL
 * state at a press, and URL state is the caller's own to set, so they never
 * were access controls.
 *
 * Every other trigger type has its own road that checks its own condition (a
 * webhook's signature, a schedule, a record event, a form submission), so a
 * page never reaches one — even when a page button names it. A `requiredRole`
 * the manual trigger declares is the caller's to check beside this: it needs
 * the caller's stored role.
 *
 * WHICH automation a node names is read off the config as authored: a press
 * whose automation name only a template's `vars` supply is refused rather than
 * admitted. The walk fails closed.
 */
export const pressablePageAutomation = (
  app: App,
  name: string,
  reader: PageReader
): ManualAutomation | undefined => {
  const automation = app.automations?.find((candidate) => candidate.name === name)
  if (automation === undefined || !isManual(automation)) return undefined
  const binds: Binds = (own) => carriesAutomationAction(own, name)
  return drawsBinding(app, pagesStarting(app, app.pages ?? [], name), binds, reader)
    ? automation
    : undefined
}

/**
 * Whether `reader` can reach an UNJUDGED binding of the automation `name`: a
 * node starting it that the server gives no control id — a plain button, a
 * data form, an alert-dialog confirm, anything inside a placed template — on a
 * page as it is served to her (the view {@link pressablePageAutomation} reads).
 *
 * A press that names no record runs only when this holds. Without it, a
 * request that drops the record reference from the press of a judged control
 * (a row action, a record-bound button) would run what its `disabledWhen`
 * refuses. The judged bindings are read off the stamped pages, once per app.
 */
export const reachesUnjudgedBinding = (app: App, name: string, reader: PageReader): boolean =>
  drawsBinding(
    app,
    pagesStarting(app, stampedPagesOf(app), name),
    (own) => carriesUnjudgedAutomationAction(own, name),
    reader
  )

/**
 * The values of a run of the automation `name` that the controls starting it
 * name in their `onSuccess` or `onError`, on the pages as they are served to
 * `reader` (the view {@link pressablePageAutomation} reads): a control she is
 * not shown names nothing for her.
 */
export const outputPathsNamedFor = (
  app: App,
  name: string,
  reader: PageReader
): readonly OutputPath[] =>
  pagesStarting(app, app.pages ?? [], name)
    .flatMap((page) => renderedNodesWhere(drawnForReader(page, app, reader), [], () => true))
    .flatMap((node) => automationActionsIn(ownFieldsOf(node)))
    .filter((action) => action['name'] === name)
    .flatMap(({ onSuccess, onError }) => outputPathsNamedIn([onSuccess, onError], app.languages))

/** Whether `value` holds, at any depth, the control the server stamped `id`. */
const holdsControl = (value: unknown, id: string): boolean => {
  if (value === null || typeof value !== 'object') return false
  if (Array.isArray(value)) return value.some((item) => holdsControl(item, id))
  const record = value as Readonly<Record<string, unknown>>
  return (
    record[CONTROL_ID_KEY] === id || Object.values(record).some((held) => holdsControl(held, id))
  )
}

/**
 * Whether `reader` can reach the control `id` a press of the automation `name`
 * names. A row action, a sheet's footer action or a record-bound button is
 * drawn by one page, so it counts only where that page, as served to her, draws
 * it: another page of hers starting the same automation does not lend it. A
 * button FIELD (`field:<name>`) belongs to its table, wherever its records are
 * shown, and is judged on the record alone (`judge-press.ts`).
 */
export const reachesControl = (
  app: App,
  press: { readonly name: string; readonly control: string },
  reader: PageReader
): boolean =>
  press.control.startsWith(FIELD_CONTROL_PREFIX) ||
  pagesStarting(app, stampedPagesOf(app), press.name)
    .filter((page) => holdsControl(page.components, press.control))
    .some((page) => holdsControl(drawnForReader(page, app, reader), press.control))

/**
 * Whether a page serves `reader` a component whose own fields `binds` admits,
 * at any depth and inside any placed component template: the reading a page
 * press is judged by, for a page action of another kind
 * (`page-email-export-service.ts`). `pages` narrows it to the pages a caller
 * already knows hold such a component; it fails closed as above. A page whose
 * config binds nothing is not drawn at all.
 */
export const readerReachesPageBinding = (
  app: App,
  binds: Binds,
  reader: PageReader,
  pages: readonly Page[] = app.pages ?? []
): boolean => {
  const templates = app.components ?? []
  const holding = pages.filter((page) => {
    const items = page.components ?? []
    return someRenderedNode(items, placedTemplatesOf(items, templates), (node) =>
      binds(ownFieldsOf(node))
    )
  })
  return drawsBinding(app, holding, binds, reader)
}
