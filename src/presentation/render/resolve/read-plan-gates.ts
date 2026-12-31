/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The read gates a server-drawn data-bound component answers before any mode
 * resolves it: the refusal its read plan answers
 * (`component-read-plan-service.ts`), and the plan applied to a record a form
 * inherited from its page. The mode resolvers that
 * read rows under that plan are `data-source-modes.ts`.
 */

import {
  stripRestrictedColumns,
  type ReadAccessPlan,
} from '@/domain/models/app/tables/read-access-plan-service'
import { componentField, keyOf, rewriteComponent, type RenderProps } from './component-rewrite'
import { withDataSourceError } from './data-source-contracts'
import { emptyDataBoundComponent } from './withheld-component'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'

/**
 * The columns a `form` must not render an input for: every declared field this
 * visitor may not read, from the composed plan. An input with no value still
 * renders and is submitted, so an unreadable field would be saved as blank over
 * its real value — and a field restricting only `read` inherits its write from
 * the table's `update`, so the records API cannot be relied on to refuse it.
 */
export function withheldFieldsProps(
  component: Component,
  plan: ReadAccessPlan | undefined
): Record<string, unknown> {
  if (component.type !== 'form' || plan === undefined || plan.restrictedColumns.size === 0)
    return {}
  return { _unreadableFields: [...plan.restrictedColumns] }
}

/** Validates prerequisites: table existence and read permissions. */
export function validateDataSourcePrereqs(
  component: Component,
  ctx: {
    readonly matchedTable: ReturnType<NonNullable<App['tables']>['find']>
    readonly tableName: string
    readonly plan: ReadAccessPlan | undefined
  }
): Component | undefined {
  if (!ctx.matchedTable) {
    return withDataSourceError(component, `Error: table "${ctx.tableName}" not found`)
  }
  return denyWhenUnreadable(component, ctx.plan)
}

/** The render-time-only key a sharing sheet's offered groups are stamped under. */
export const SHARE_GROUPS_KEY = '_shareGroups'

/**
 * Stamp the app's declared group names on a `sheet` declaring `share: true`,
 * for its Share dialog to offer: only the names travel. Any other component
 * comes back unchanged.
 */
export function withShareGroups(component: Component, app: App): Component {
  if (component.type !== 'sheet' || (component as { share?: unknown }).share !== true) {
    return component
  }
  const groups = (app.auth?.groups ?? []).map((group) => group.name)
  return {
    ...component,
    props: { ...(component.props ?? {}), [SHARE_GROUPS_KEY]: groups },
  } as Component
}

/**
 * The read-plan gate every data-bound component answers, wherever it sits:
 * the denied shape when the composed plan refuses the caller, `undefined`
 * otherwise. `plan === undefined` is an undeclared table under no `auth`.
 */
export function denyWhenUnreadable(
  component: Component,
  plan: ReadAccessPlan | undefined
): Component | undefined {
  if (plan === undefined || plan.allowed) return undefined
  return emptyDataBoundComponent(component)
}

/**
 * True when a `form` holds a record its PAGE handed down rather than one it
 * resolved itself: it carries `_record` and declares no `mode`. That is the
 * shape `inheritsPageRecord` (`page-collection-resolver.ts`) produces.
 */
export function holdsInheritedRecord(component: Component): boolean {
  if (component.type !== 'form') return false
  const binding = componentField(component, 'dataSource')
  if (binding === undefined || keyOf(binding, 'mode') !== undefined) return false
  return keyOf(component.props, '_record') !== undefined
}

/**
 * The caller's read plan, applied to a record a form inherited from its page.
 *
 * The page resolved that record whole, before any per-caller plan existed —
 * the page binding holds no session — and a form serialises its `_record` into
 * its island props whole. So this pass keeps a prefilled form to the columns
 * the records API gives the same caller. A caller the plan refuses gets the
 * form with no record at all; any other gets the record less the plan's
 * restricted columns, through the records API's own projection ({@link
 * stripRestrictedColumns}). `plan === undefined` is an undeclared table under
 * no `auth` and changes nothing.
 */
export function gateInheritedRecord(
  component: Component,
  plan: ReadAccessPlan | undefined
): Component {
  if (plan === undefined) return component
  const denied = denyWhenUnreadable(component, plan)
  if (denied !== undefined) return denied
  const props: RenderProps = component.props ?? {}
  const record = props['_record'] as Readonly<Record<string, unknown>>
  return rewriteComponent(component, {
    props: {
      ...props,
      ...withheldFieldsProps(component, plan),
      _record: stripRestrictedColumns(plan, record),
    },
  })
}
