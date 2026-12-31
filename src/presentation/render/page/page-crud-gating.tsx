/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The CRUD half of the page render gate: who is offered a create action or a
 * form placed with `formRef`, who sees an update form they may submit, and who
 * is offered a delete button. Who is offered a step that writes given fields is
 * `page-step-gating.ts`.
 *
 * Its auth sibling is `page-access-gating.tsx`. The two halves are separate
 * files because they answer separate questions from separate declarations: this
 * one reads a table's `permissions.create` / `permissions.update` ladder, the
 * other reads the app's `auth` block.
 *
 * `hideComponent` lives here rather than next door because the write ladder is
 * its heaviest caller; the auth half imports it for the two strip passes.
 */

import {
  placesBesideChildrenOf,
  rewritePlaces,
} from '@/domain/models/app/pages/component-places-service'
import { pruneNodes } from '@/domain/models/app/pages/component-prune-service'
import { readEmbeddedFormRef } from '@/domain/models/app/pages/embedded-form-ref'
import { isFormRefOffered } from '@/domain/models/app/pages/form-placement-service'
import {
  componentField,
  componentFields,
  entryAsComponent,
  keyOf,
  rewriteComponent,
} from '@/presentation/render/resolve/component-rewrite'
import {
  rewriteComponentSlots,
  type ComponentListEntry,
} from '@/presentation/render/resolve/component-slot-walk'
import { holdsWriteGrant } from './page-step-gating'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'

/**
 * Hides a component section by injecting `display: none` into its style prop.
 */
export function hideComponent(component: Component): Component {
  const style = (component.props?.['style'] as Record<string, unknown> | undefined) ?? {}
  return rewriteComponent(component, {
    props: { ...(component.props ?? {}), style: { ...style, display: 'none' } },
  })
}

/** Who a step is offered to, of which app. */
type StepReader = Parameters<typeof holdsWriteGrant>[2]

/** The action fields the write ladder judges, read by name: `undefined` for each one absent. */
const crudActionOf = (component: Component) => {
  const action = componentField(component, 'action')
  const table = keyOf(action, 'table')
  const tableName = typeof table === 'string' ? table : undefined
  return { type: keyOf(action, 'type'), operation: keyOf(action, 'operation'), table: tableName }
}

/**
 * Hides, at any depth, every `crud` delete button whose table's
 * `permissions.delete` does not admit this caller — absent rather than
 * disabled, as the create and update gates hide theirs: a stranger is not told
 * the action exists, and the API refuses the delete anyway.
 */
export function applyCrudDeletePermissions(
  components: Page['components'],
  reader: StepReader
): Page['components'] {
  if (!components) return components
  const filterChildren = (children: Page['components']) =>
    applyCrudDeletePermissions(children, reader)
  return components.map((item) => {
    if (typeof item !== 'object' || item === null || 'component' in item || '$ref' in item) {
      return item
    }
    const component = withFilteredChildren(entryAsComponent(item), filterChildren)
    const action = crudActionOf(component)
    if (action.type !== 'crud' || action.operation !== 'delete') return component
    return holdsWriteGrant('delete', action.table, reader) ? component : hideComponent(component)
  })
}

/**
 * Applies CRUD create permission filtering to page components.
 *
 * For each component that has a `crud` create action (a button, a calendar's
 * date click — never a page `form`, which does not create), checks if the table has
 * restricted create permissions (`permissions.create`). If the current session role is
 * not in the allowed roles (or the user is unauthenticated), the component is hidden via
 * `display: none` style injection — matching the `applyVisibilityToSection` pattern — so
 * it is present in the DOM but not visible.
 */
export function applyCrudCreatePermissions(
  components: Page['components'],
  reader: StepReader
): Page['components'] {
  if (!components) return components

  return components.map((item) => {
    if ('component' in item || '$ref' in item) return item

    const component = entryAsComponent(item)
    const action = crudActionOf(component)

    if (action.type !== 'crud' || action.operation !== 'create') return component
    if (holdsWriteGrant('create', action.table, reader)) return component

    return hideComponent(component)
  })
}

/**
 * Remove, at any depth, every `formRef` embedding (a `form` or a `dialog`)
 * whose form {@link isFormRefOffered} does not offer this caller. Removed
 * rather than hidden: a hidden embed would still ship its fields in the markup.
 */
export function withholdUnofferedFormRefs(
  components: Page['components'],
  app: App,
  session: SessionInfo | undefined
): Page['components'] {
  if (!components) return components
  const filterChildren = (children: Page['components']) =>
    withholdUnofferedFormRefs(children, app, session)
  return components.flatMap<NonNullable<Page['components']>[number]>((item) => {
    if (typeof item !== 'object' || item === null || 'component' in item || '$ref' in item) {
      return [item]
    }
    const formRef = readEmbeddedFormRef(item)
    if (formRef !== undefined && !isFormRefOffered(formRef, app, session)) return []
    return [withFilteredChildren(entryAsComponent(item), filterChildren)]
  })
}

/**
 * The component with its `children`, each slot its type declares and each
 * breakpoint's `children` passed through `filterChildren`: a delete button in a
 * card's footer, or a form embedded in a dialog's footer, is judged exactly as
 * the same node among the children.
 */
function withFilteredChildren(
  component: Component,
  filterChildren: (children: Page['components']) => Page['components']
): Component {
  const { children } = componentFields(component)
  const own = Array.isArray(children)
    ? rewriteComponent(component, { children: filterChildren(children as Page['components']) })
    : component
  return rewriteComponentSlots(
    own,
    (entries) => filterChildren(entries as Page['components']) as readonly ComponentListEntry[]
  )
}

/**
 * Marks a component as read-only by injecting `_readOnly: true` into its
 * `props`. Used for synthesized CRUD update forms (a `form` with
 * `dataSource: { mode: 'single' }`) when the current session role is not
 * permitted to update the bound table. `renderCrudUpdateForm` reads the flag
 * and propagates `disabled: true` to every field skeleton + omits the Save
 * button.
 *
 * Distinct from `hideComponent` (which uses `display: none`) because the spec
 * requires the form to remain visible with
 * disabled inputs — preventing edits while still showing the record values.
 */
function markComponentReadOnly(component: Component): Component {
  return rewriteComponent(component, { props: { ...(component.props ?? {}), _readOnly: true } })
}

/**
 * Detects the synthesized CRUD update case: a `form` component with
 * `dataSource: { mode: 'single', table: <string> }` and no
 * explicit `action`. The runtime synthesizes a `{ type: 'crud',
 * operation: 'update' }` action at `renderForm` time (see
 * `maybeSynthesizeCrudUpdateAction` in interactive-renderers.tsx), so the
 * page-level permission filter needs to reach into the dataSource to know
 * which table to check.
 */
function getSynthesizedUpdateTable(component: Component): string | undefined {
  if (component.type !== 'form') return undefined
  if (keyOf(componentField(component, 'action'), 'type') !== undefined) return undefined
  const dataSource = componentField(component, 'dataSource')
  const table = keyOf(dataSource, 'table')
  if (keyOf(dataSource, 'mode') !== 'single' || typeof table !== 'string') return undefined
  return table
}

/**
 * Applies CRUD update permission filtering to page components.
 *
 * For each component that has a `crud` update action, checks if the table has
 * restricted update permissions (`permissions.update`). If the current session
 * role is not in the allowed roles (or the user is unauthenticated), the component
 * is hidden via `display: none` style injection — matching the `applyVisibilityToSection`
 * pattern — so it is present in the DOM but not visible.
 *
 * Also handles the `form` + `dataSource: { mode: 'single' }` case where the
 * CRUD update action is synthesized at render time. For those components,
 * denial does NOT hide the component — the form remains visible with
 * `_readOnly: true` so all fields render as disabled and the Save button is
 * suppressed.
 */
export function applyCrudUpdatePermissions(
  components: Page['components'],
  reader: StepReader
): Page['components'] {
  if (!components) return components

  return components.map((item) => {
    if ('component' in item || '$ref' in item) return item

    const component = entryAsComponent(item)
    const action = crudActionOf(component)

    if (action.type === 'crud' && action.operation === 'update') {
      if (holdsWriteGrant('update', action.table, reader)) return component
      return hideComponent(component)
    }

    const synthesizedTable = getSynthesizedUpdateTable(component)
    if (synthesizedTable !== undefined && !holdsWriteGrant('update', synthesizedTable, reader)) {
      return markComponentReadOnly(component)
    }

    return component
  })
}

/**
 * The create and update gates of the page's own components, applied to what
 * every record drawer holds, at any depth of it: a New button, an edit button
 * or an edit form in a drawer is offered to whoever it is offered to at the top
 * of the page.
 */
export function applyDrawerWritePermissions(
  components: Page['components'],
  reader: StepReader
): Page['components'] {
  if (!components) return components
  const gated = (node: object): object => {
    const created = applyCrudCreatePermissions([node as Component], reader)
    return applyCrudUpdatePermissions(created, reader)?.[0] ?? node
  }
  const gateAll = (entries: readonly unknown[]) =>
    pruneNodes(entries, { keep: () => true, reshape: gated })
  return pruneNodes(components, {
    keep: () => true,
    reshape: (node) =>
      keyOf(node, 'type') !== 'sheet' || keyOf(node, 'dataSource') === undefined
        ? node
        : rewritePlaces(node, [['children'], ...placesBesideChildrenOf({ ...node })], gateAll),
  }) as Page['components']
}
