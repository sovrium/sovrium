/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Effect } from 'effect'
import { McpInternalsRepository } from '@/application/ports/repositories/mcp/mcp-internals-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import {
  NEUTRAL_REACH,
  reachOfNobody,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { filterToolsForCaller } from './tool-visibility'
import type { AutomationStanding } from './automation-call'
import type { App } from '@/domain/models/app'
import type { InternalTableEntry } from '@/domain/models/app/tables/internal-tables'
import type { RequestContext } from '@/infrastructure/logging/request-effect'
import type { McpCaller } from '@/presentation/api/mcp/auth'
import type { CompiledTool } from '@/presentation/api/mcp/tool-compiler'

const app = { name: 'shop', auth: { organizations: {} } } as unknown as App
const admin = { role: 'admin', userId: 'user-1', accountRole: 'admin' } as unknown as McpCaller
const standing = { pausedNames: new Set(), held: [] } as unknown as AutomationStanding

const OF_THE_WHOLE_APP = [
  'shop_admin_users_list',
  'shop_admin_audit_log_list',
  'shop_auth_user_list',
  'shop_auth_user_read',
]
const OF_ONE_ORGANIZATION = ['shop_admin_overview_read', 'shop_system_form_submissions_list']

const offeredWithin = async (reach: OrganizationReach): Promise<readonly string[]> => {
  const internals = {
    carriesOrganization: ({ name }: InternalTableEntry) =>
      Effect.succeed(name === 'form_submissions'),
  } as unknown as typeof McpInternalsRepository.Service
  const domainContext = Context.make(McpInternalsRepository, internals).pipe(
    Context.add(OrganizationBoundary, reach)
  ) as unknown as RequestContext
  const tools = [...OF_THE_WHOLE_APP, ...OF_ONE_ORGANIZATION].map(
    (name) => ({ name }) as unknown as CompiledTool
  )
  const offered = await filterToolsForCaller({ tools, app, domainContext }, admin, standing)
  return offered.map(({ name }) => name)
}

describe('the console tools offered to an administrator', () => {
  test('are those of its reach for a key naming one organisation', async () => {
    expect(await offeredWithin(reachOfOrganization(app, { id: 'org-b' }))).toEqual(
      OF_ONE_ORGANIZATION
    )
    expect(await offeredWithin(reachOfNobody(app))).toEqual(OF_ONE_ORGANIZATION)
  })

  test('are every one for staff, and in an app without organisations', async () => {
    const every = [...OF_THE_WHOLE_APP, ...OF_ONE_ORGANIZATION]
    expect(await offeredWithin(reachOfStaff(app))).toEqual(every)
    expect(await offeredWithin(NEUTRAL_REACH)).toEqual(every)
  })
})
