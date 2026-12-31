/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectSignUpExposurePhases } from './sign-up-exposure-phases'
import type { App } from '@/domain/models/app'

const appWith = (
  buckets: App['buckets'],
  auth: App['auth'] = { allowSignUp: true, strategies: [] } as never
): App => ({ name: 'agency-documents', auth, buckets }) as App

const warning = (app: App): string | undefined => collectSignUpExposurePhases(app)[0]?.label

describe('collectSignUpExposurePhases — buckets', () => {
  test('names a bucket declaring no permissions, with upload and download', () => {
    expect(warning(appWith([{ name: 'contracts' }] as never))).toContain(
      "account as 'member' and reach contracts (upload, download)"
    )
  })

  test('leaves out a bucket reserved to roles a new account does not receive', () => {
    const app = appWith([
      { name: 'contracts' },
      {
        name: 'payroll-exports',
        permissions: { upload: ['admin'], download: ['admin'], delete: ['admin'] },
      },
    ] as never)
    expect(warning(app)).toContain('contracts (upload, download)')
    expect(warning(app)).not.toContain('payroll-exports')
  })

  test("drops a public bucket's reads and an action open to everyone", () => {
    expect(warning(appWith([{ name: 'gallery', public: true }] as never))).toContain(
      'gallery (upload)'
    )
    expect(
      warning(
        appWith([{ name: 'drop-box', permissions: { upload: 'all', download: 'all' } }] as never)
      )
    ).toBeUndefined()
  })

  test('names a bucket whose declared roles include the new-account role', () => {
    const app = appWith([
      { name: 'shared', permissions: { upload: ['admin'], download: ['member', 'admin'] } },
    ] as never)
    expect(warning(app)).toContain('shared (download)')
  })

  test('is silent when sign-up is closed', () => {
    const closed = appWith(
      [{ name: 'contracts' }] as never,
      {
        strategies: [],
        allowSignUp: false,
      } as never
    )
    expect(collectSignUpExposurePhases(closed)).toEqual([])
  })

  test('is silent when allowSignUp is omitted, since sign-up is then closed', () => {
    const omitted = appWith([{ name: 'contracts' }] as never, { strategies: [] } as never)
    expect(collectSignUpExposurePhases(omitted)).toEqual([])
  })
})
