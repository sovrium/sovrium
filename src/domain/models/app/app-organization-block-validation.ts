/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { servesOrganizations } from './auth/organizations-service'
import { collectComponents } from './pages/components/component-field-references'
import type { App } from './app'

/**
 * The four blocks drawing a customer organisation mean something only in an app
 * that serves several, and the block of keys only where accounts may hold one.
 * Placed anywhere else they would draw nothing for anybody, so the config is
 * refused with the key to add. At the app root because a block stands on a page
 * or in a shared component, and the keys it needs are the app's.
 */

/** Every block that draws the organisation its reader works in. */
const ORGANIZATION_BLOCKS: ReadonlySet<unknown> = new Set([
  'organization-switcher',
  'organization-people',
  'organization-settings',
  'organization-api-keys',
])

const refusalOf = (app: App, at: string, block: string): readonly string[] => {
  if (!servesOrganizations(app)) {
    return [
      `${at} places ${block}, which draws a customer organisation, but the app declares no auth.organizations. Declare it (organizations: {} is enough), or remove the block.`,
    ]
  }
  return block === 'organization-api-keys' && app.auth?.apiKeys !== true
    ? [
        `${at} places ${block}, but the app declares no auth.apiKeys, so nobody can hold a key. Set auth.apiKeys: true, or remove the block.`,
      ]
    : []
}

const blocksIn = (value: unknown, at: string) =>
  collectComponents(value)
    .filter(({ type }) => ORGANIZATION_BLOCKS.has(type))
    .map(({ type }) => ({ at, block: String(type) }))

/** The refusals of every organisation block the app places where it draws nothing. */
export const validateOrganizationBlocks = (app: App): readonly string[] =>
  [
    ...(app.pages ?? []).flatMap((page) =>
      blocksIn(page, `page ${JSON.stringify(String(page.name))}`)
    ),
    ...blocksIn(app.components, 'a shared component'),
  ].flatMap(({ at, block }) => refusalOf(app, at, block))
