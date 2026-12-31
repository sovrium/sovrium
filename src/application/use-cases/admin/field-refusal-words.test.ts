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
import { phraseOwnerWithoutAccount } from './field-refusal-words'
import type { App } from '@/domain/models/app'

type AccountPort = AccountRepository['Service']

const APP: App = { name: 'studio' }

const phrased = (loadProfile: AccountPort['loadProfile'], app: App = APP) =>
  Effect.runPromise(
    phraseOwnerWithoutAccount(app, { actorUserId: 'user-1' }).pipe(
      Effect.provideService(AccountRepository, { loadProfile } as unknown as AccountPort)
    )
  )

const reading = (language: string): AccountPort['loadProfile'] =>
  (() => Effect.succeed({ language })) as unknown as AccountPort['loadProfile']

const failing: AccountPort['loadProfile'] = () =>
  Effect.fail(new AccountDatabaseError({ cause: new Error('database unavailable') }))

describe('phraseOwnerWithoutAccount', () => {
  test('says it on the owner, in the language the operator reads', async () => {
    expect(await phrased(reading('en'))).toEqual([
      { field: 'owner', message: 'This address has no account in the app' },
    ])
    expect(await phrased(reading('fr'))).toEqual([
      { field: 'owner', message: 'Cette adresse n’a pas de compte dans l’app' },
    ])
  })

  test('says it in the words of the app', async () => {
    const languages = {
      default: 'fr',
      supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français' }],
      translations: { fr: { 'sovrium.organizations.ownerWithoutAccount': 'Compte introuvable' } },
    }
    expect(await phrased(reading('fr'), { ...APP, languages })).toEqual([
      { field: 'owner', message: 'Compte introuvable' },
    ])
  })

  test('says it in English when the language cannot be read', async () => {
    expect((await phrased(failing))[0]?.message).toBe('This address has no account in the app')
  })
})
