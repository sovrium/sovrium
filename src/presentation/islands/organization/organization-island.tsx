/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lazy } from 'react'
import type { ComponentType, ReactElement } from 'react'

/**
 * The blocks of a customer organisation, each on a chunk of its own. They share
 * ONE entry of the island registry, which every page with an island downloads:
 * a block added here costs those pages nothing.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each block reads the props its own server draw wrote
const BLOCKS: Readonly<Record<string, ComponentType<any>>> = {
  switcher: lazy(() => import('../navigation/organization-switcher-island')),
  people: lazy(() => import('./organization-people-island')),
  settings: lazy(() => import('./organization-settings-island')),
  'api-keys': lazy(() => import('./organization-api-keys-island')),
}

/** `organization`: the block its host names. What the server drew stays until it arrives. */
export default function OrganizationIsland({
  block,
  ...props
}: {
  readonly block: string
}): ReactElement | null {
  const Block = BLOCKS[block]
  return Block === undefined ? null : <Block {...props} />
}
