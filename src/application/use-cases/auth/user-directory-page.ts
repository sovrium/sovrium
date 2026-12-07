/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One page of the people directory (`GET /api/users/directory`), read once the
 * route has decided the reader may ask for it and how far she sees.
 */

import { Effect } from 'effect'
import {
  UserDirectoryRepository,
  type UserDirectoryQuery,
} from '@/application/ports/repositories/auth/user-directory-repository'
import { OnlinePeople } from '@/application/ports/services/online-people'

/**
 * The directory page `term` and `limit` select, narrowed in the query itself
 * to who shares a scope record with the reader (`scope`), to the candidate
 * roles of a `user` field (`roles`), and to who is (`online: true`) or is not
 * (`online: false`) connected to the app `appName`: one page in the
 * directory's order, however far into it those people sort.
 */
export const listDirectoryPage = Effect.fn('auth.list-directory-page')(function* (input: {
  readonly appName: string
  readonly term: string | undefined
  readonly limit: number
  readonly scope: UserDirectoryQuery['scope']
  readonly roles: readonly string[] | undefined
  readonly online: boolean | undefined
}) {
  const repository = yield* UserDirectoryRepository
  const people = yield* OnlinePeople
  return yield* repository.listPickableUsers({
    term: input.term,
    limit: input.limit,
    scope: input.scope,
    roles: input.roles,
    ids:
      input.online === undefined
        ? undefined
        : { within: input.online, ids: people.onlineOf(input.appName) },
  })
})
