/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { NO_GRANT_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { resolveUserPrincipal } from './chat-read-scope'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/** A chat request signed in as `user-1`. */
const signedIn = { var: { session: { userId: 'user-1' } } } as unknown as Context

/** The role a chat turn signed in as an account stored as `editor` reads as. */
const chatRole = (app: App): Promise<string> =>
  Effect.runPromise(
    resolveUserPrincipal(signedIn, app).pipe(
      Effect.map((principal) => principal.reader.role),
      Effect.provideService(AuthRepository, {
        getUserRole: () => Effect.succeed('editor'),
        getUserGroups: () => Effect.succeed([]),
      } as unknown as AuthRepository['Service']),
      Effect.provideService(DataSourceRepository, {
        fetchUserAccessRoles: () => Effect.succeed([]),
      } as unknown as DataSourceRepository['Service']),
      withinReach(NEUTRAL_REACH)
    )
  )

describe('resolveUserPrincipal', () => {
  test('keeps a stored role the app declares', async () => {
    const app = { auth: { roles: [{ name: 'editor' }] } } as unknown as App
    expect(await chatRole(app)).toBe('editor')
  })

  test('grants nothing on a stored role the app no longer declares', async () => {
    const app = { auth: { roles: [] } } as unknown as App
    expect(await chatRole(app)).toBe(NO_GRANT_ROLE)
  })
})
