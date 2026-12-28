/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { adminGroup } from '../admin/openapi'
import { activeScopeGroup } from '../admin/openapi-active-scope'
import { agentCollectionGroup, agentGroupSpec } from '../agents/openapi'
import { aiChatGroup } from '../agents/openapi-chat'
import { aiConversationGroup } from '../agents/openapi-conversations'
import { aiFactsGroup } from '../agents/openapi-facts'
import { ragGroup } from '../agents/openapi-rag'
import { aiChatAttachmentGroup } from '../ai/openapi-attachments'
import { analyticsGroup } from '../analytics/openapi'
import { authGroup } from '../auth/openapi'
import { accountGroup } from '../auth/openapi-account'
import { organizationsGroup } from '../auth/openapi-organizations'
import { scimGroup } from '../auth/openapi-scim'
import { automationCollectionGroup, automationGroupSpec } from '../automations/openapi'
import { bucketGroupSpec } from '../buckets/openapi'
import { connectionGroupSpec } from '../connections/openapi'
import { formGroupSpec } from '../forms/openapi'
import { mcpGroup } from '../mcp/openapi'
import { healthGroup } from '../server/openapi'
import { tableCollectionGroup, tableGroupSpec } from '../tables/openapi'
import { activityGroup } from '../tables/openapi-activity'
import { batchGroupSpec } from '../tables/openapi-batch'
import { batchReadsGroup } from '../tables/openapi-batch-reads'
import { databaseFunctionGroup } from '../tables/openapi-database-functions'
import { readModelsGroup } from '../tables/openapi-read-models'
import { recordsGroupSpec } from '../tables/openapi-record'
import { viewGroupSpec } from '../tables/openapi-view'
import { viewStateGroup } from '../tables/openapi-view-state'
import type { ResourceGroupSpec, StaticGroupSpec } from './route-spec'
import type { App } from '@/domain/models/app'

/**
 * Single registry of every route group, consumed by both `createOpenApiApp`
 * (to register routes) and `buildTags` (to generate the top-level tag list).
 * Adding a route group is a one-line change here plus its spec file.
 */

/** OpenAPI tag descriptor. */
type TagSpec = { readonly name: string; readonly description: string }

/**
 * Resource-scoped route groups: each expands into concrete per-resource paths
 * via `expandRoutesPerResource`. Multiple groups may share a `tagPrefix`
 * (table/record/batch/view all use `Table`).
 */
export const RESOURCE_GROUPS: readonly ResourceGroupSpec[] = [
  tableGroupSpec,
  recordsGroupSpec,
  batchGroupSpec,
  viewGroupSpec,
  automationGroupSpec,
  formGroupSpec,
  connectionGroupSpec,
  bucketGroupSpec,
  agentGroupSpec,
]

/** Static (non-resource-scoped) route groups, registered via `registerStaticRoutes`. */
export const STATIC_GROUPS: readonly StaticGroupSpec[] = [
  healthGroup,
  tableCollectionGroup,
  viewStateGroup,
  batchReadsGroup,
  readModelsGroup,
  activityGroup,
  databaseFunctionGroup,
  analyticsGroup,
  authGroup,
  accountGroup,
  organizationsGroup,
  scimGroup,
  aiChatGroup,
  aiChatAttachmentGroup,
  aiConversationGroup,
  ragGroup,
  automationCollectionGroup,
  adminGroup,
  agentCollectionGroup,
  aiFactsGroup,
  mcpGroup,
  activeScopeGroup,
]

/**
 * Build the top-level OpenAPI `tags` array for the given app config.
 *
 * Resource groups contribute one tag per configured resource
 * (`Table: contacts`) when a config is present, or their single generic tag
 * in the app-absent fallback. Tags are deduplicated by name, since several
 * groups intentionally share a tag.
 */
export const buildTags = (app?: App): readonly TagSpec[] => {
  const resourceTags = RESOURCE_GROUPS.flatMap((group): readonly TagSpec[] => {
    const resources = app === undefined ? [] : group.collection(app)
    return resources.length === 0
      ? [{ name: group.genericTag, description: group.genericTagDescription }]
      : resources.map((resource) => ({
          name: `${group.tagPrefix}: ${resource.name}`,
          description: `Endpoints for the '${resource.name}' ${group.tagPrefix.toLowerCase()}`,
        }))
  })
  const staticTags = STATIC_GROUPS.map((group): TagSpec => ({
    name: group.tag,
    description: group.tagDescription,
  }))
  const byName = new Map([...staticTags, ...resourceTags].map((tag) => [tag.name, tag]))
  return [...byName.values()]
}
