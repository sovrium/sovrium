/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  AccountDatabaseError,
  AccountRepository,
} from '@/application/ports/repositories/auth/account-repository'
import { resolveOperatorLanguageOrEnglish } from './operator-language'

type AccountPort = AccountRepository['Service']

/** An account port whose profile read answers `loadProfile`; nothing else is read. */
const accountsWith = (loadProfile: AccountPort['loadProfile']): AccountPort =>
  ({ loadProfile }) as unknown as AccountPort

const run = (accounts: AccountPort, preferredLanguage?: string) =>
  Effect.runPromise(
    resolveOperatorLanguageOrEnglish({ actorUserId: 'user-1', preferredLanguage }).pipe(
      Effect.provideService(AccountRepository, accounts)
    )
  )

describe('resolveOperatorLanguageOrEnglish', () => {
  test('reads the account language first', async () => {
    const accounts = accountsWith(() =>
      Effect.succeed({ language: 'fr-FR' } as Awaited<
        Effect.Success<ReturnType<AccountPort['loadProfile']>>
      >)
    )
    expect(await run(accounts, 'en')).toBe('fr')
  })

  test('falls back to English when the profile read fails, never failing the read', async () => {
    const accounts = accountsWith(() =>
      Effect.fail(new AccountDatabaseError({ cause: new Error('database unavailable') }))
    )
    expect(await run(accounts, 'fr')).toBe('en')
  })
})
