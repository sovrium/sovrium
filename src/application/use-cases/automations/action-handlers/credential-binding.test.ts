/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { boundTarget } from './credential-binding'
import type { InjectedHeaders } from './auth-headers'
import type { App } from '@/domain/models/app'

const merged: InjectedHeaders = { headers: {} }

const app = {
  name: 'crm',
  env: [{ key: 'CRM_BASE_URL' }],
  connections: [{ name: 'crm', baseUrl: '$env.CRM_BASE_URL' }],
} as unknown as App

const bind = (url: string, env: Readonly<Record<string, string | undefined>>) =>
  Effect.runPromise(
    boundTarget(app, 'crm', url, merged).pipe(Effect.provideService(ProcessEnv, env))
  )

describe('boundTarget', () => {
  test('reads the connection origin from the environment the port provides', async () => {
    const env = { CRM_BASE_URL: 'https://crm.example.com' }
    expect(await bind('https://crm.example.com/api/leads', env)).toEqual({
      url: 'https://crm.example.com/api/leads',
      merged,
    })
  })

  test('refuses another origin than the one the provided environment names', async () => {
    const env = { CRM_BASE_URL: 'https://other.example.com' }
    const outcome = await bind('https://crm.example.com/api/leads', env)
    expect(outcome).toMatchObject({ status: 'failure' })
    expect((outcome as { readonly error: string }).error).toContain('https://other.example.com')
  })

  test('a step naming no connection is never refused and reads no environment', async () => {
    const outcome = await Effect.runPromise(
      boundTarget(app, undefined, 'https://anywhere.example/x', merged)
    )
    expect(outcome).toEqual({ url: 'https://anywhere.example/x', merged })
  })
})
