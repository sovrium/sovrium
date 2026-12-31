/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The organisation `check-island-props-forwarding.ts` draws every type in.
 *
 * A block of an organisation draws nothing for a reader who works in none, and
 * a renderer that draws nothing reads as a marker with no payload. The facts are
 * the design-system specimen's, read the way a page reads them, so a block added
 * later is drawn as soon as the specimen can draw it.
 */

import { islandComponents } from '@/presentation/render/registry/island-components'
import {
  organizationFactsForPage,
  stampOrganizationBlocks,
} from '@/presentation/render/resolve/organization-blocks-stamp'
import {
  SPECIMEN_SESSION,
  specimenSampleDb,
} from '@/presentation/render/resolve/specimen-sample-db'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'

const app = { name: 'island-props', auth: { organizations: {} } } as unknown as App
const everyType = Object.keys(islandComponents).map((type) => ({ type })) as readonly Component[]
const facts = await organizationFactsForPage(
  everyType,
  app,
  SPECIMEN_SESSION,
  specimenSampleDb(app)
)

/** `component` as a page draws it for a person who works in an organisation. */
export const inOrganization = (component: Component): Component =>
  stampOrganizationBlocks(component, facts)
