/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  isOrganizationReference,
  ORGANIZATION_ROLE_REFERENCES,
  servesOrganizations,
} from './auth/organizations-service'
import type { App } from './app'

/**
 * `organization:owner` and `organization:member` name a role inside the active
 * organisation. They stand beside app roles wherever a role list says who may
 * do something: a table and its fields, a view, a file bucket, a page, a
 * component, a form, an automation, an agent. Two rules, over all of them:
 * they mean something only in an app declaring `auth.organizations`, and there
 * are exactly two of them. At the app root because the lists live in every
 * property.
 */

/** One role list entry naming an organisation role, and where it stands. */
interface PlacedReference {
  readonly at: string
  readonly entry: string
}

/** Every organisation entry of one block, at any depth. */
const referencesIn = (value: unknown, at: string): readonly PlacedReference[] => {
  if (typeof value === 'string') return isOrganizationReference(value) ? [{ at, entry: value }] : []
  if (Array.isArray(value)) return value.flatMap((item) => referencesIn(item, at))
  return isRecord(value) ? Object.values(value).flatMap((item) => referencesIn(item, at)) : []
}

/** Every `visibility.roles` list of a component tree. */
const visibilityReferencesIn = (value: unknown, at: string): readonly PlacedReference[] => {
  if (Array.isArray(value)) return value.flatMap((item) => visibilityReferencesIn(item, at))
  if (!isRecord(value)) return []
  const { visibility } = value
  const own = isRecord(visibility) ? referencesIn(visibility['roles'], at) : []
  return [...own, ...Object.values(value).flatMap((item) => visibilityReferencesIn(item, at))]
}

const named = (value: { readonly name?: unknown }): string => JSON.stringify(String(value.name))

/** The entries of tables, their views and the file buckets. */
const dataReferences = (app: App): readonly PlacedReference[] => [
  ...(app.tables ?? []).flatMap((table) => [
    ...referencesIn(table.permissions, `table ${named(table)}`),
    ...(table.views ?? []).flatMap((view) =>
      referencesIn(view.permissions, `view ${named(view)} of table ${named(table)}`)
    ),
  ]),
  ...(app.buckets ?? []).flatMap((bucket) =>
    referencesIn(bucket.permissions, `bucket ${named(bucket)}`)
  ),
]

/** The entries of pages, their components, forms, automations and agents. */
const surfaceReferences = (app: App): readonly PlacedReference[] => [
  ...(app.pages ?? []).flatMap((page) => [
    ...referencesIn(page.access, `page ${named(page)}`),
    ...visibilityReferencesIn(page.components, `a component of page ${named(page)}`),
  ]),
  ...visibilityReferencesIn(app.components, 'a shared component'),
  ...(app.forms ?? []).flatMap((form) => referencesIn(form.access, `form ${named(form)}`)),
  ...(app.automations ?? []).flatMap((automation) => {
    const at = `automation ${named(automation)}`
    return [
      ...referencesIn(automation.permissions, at),
      ...automation.triggers.flatMap((trigger) => [
        ...('requiredRole' in trigger ? referencesIn(trigger.requiredRole, at) : []),
        ...('auth' in trigger ? referencesIn(trigger.auth, at) : []),
      ]),
    ]
  }),
  ...(app.agents ?? []).flatMap((agent) =>
    referencesIn(agent.permissions, `agent ${named(agent)}`)
  ),
]

const refusalOf = (app: App, { at, entry }: PlacedReference): readonly string[] => {
  if (!servesOrganizations(app)) {
    return [
      `${at} names ${JSON.stringify(entry)}, a role inside an organisation, but the app declares no auth.organizations. Declare it (organizations: {} is enough), or name an app role.`,
    ]
  }
  return ORGANIZATION_ROLE_REFERENCES.includes(entry)
    ? []
    : [
        `${at} names ${JSON.stringify(entry)}, which is no role inside an organisation. Write organization:owner, or organization:member for anyone of the organisation.`,
      ]
}

/** The refusals of every organisation entry in the app's role lists. */
export const validateOrganizationReferences = (app: App): readonly string[] =>
  [...dataReferences(app), ...surfaceReferences(app)].flatMap((placed) => refusalOf(app, placed))
