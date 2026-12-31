/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema, type App } from '@/domain/models/app'
import { planConfigApply } from '@/domain/models/app/automations/trigger/config-applied-service'
import { configApplyDigestsOf } from './config-apply-capture'

const decode = (raw: unknown): App => Schema.decodeUnknownSync(AppSchema)(raw)

/** A club site: a members table, and a members page behind a password. */
const clubConfig = (options: {
  readonly readPassword?: string
  readonly pagePassword?: string
}): App =>
  decode({
    name: 'rowing-club',
    env: [
      { key: 'MEMBERS_PASSWORD', description: 'Password of the members area', required: true },
      { key: 'COACHES_PASSWORD', description: 'Password of the coaches area', required: true },
    ],
    tables: [
      {
        id: 1,
        name: 'members',
        fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
        permissions: {
          create: ['admin'],
          ...(options.readPassword === undefined ? {} : { readPassword: options.readPassword }),
        },
      },
    ],
    pages: [
      {
        name: 'members',
        path: '/members',
        ...(options.pagePassword === undefined
          ? {}
          : { access: { require: 'all', password: options.pagePassword } }),
        components: [{ type: 'text', element: 'h1', content: 'Members' }],
      },
    ],
  })

const at = { source: 'reload' as const, appliedAt: new Date('2026-11-12T10:00:00Z') }

const recorded = (app: App) => ({
  ...configApplyDigestsOf(app),
  fileHashes: undefined,
  previousVersion: '',
  generation: 1,
})

describe('configApplyDigestsOf', () => {
  test('a table gaining a readPassword is a new configuration', () => {
    const before = clubConfig({ pagePassword: '$env.MEMBERS_PASSWORD' })
    const after = clubConfig({
      pagePassword: '$env.MEMBERS_PASSWORD',
      readPassword: '$env.MEMBERS_PASSWORD',
    })
    const current = { ...configApplyDigestsOf(after), fileHashes: undefined }

    expect(current.version).not.toBe(configApplyDigestsOf(before).version)
    expect(planConfigApply(recorded(before), current, at)).toMatchObject({
      generation: 2,
    })
  })

  test('a password naming another variable is a new configuration', () => {
    const members = clubConfig({
      pagePassword: '$env.MEMBERS_PASSWORD',
      readPassword: '$env.MEMBERS_PASSWORD',
    })
    const coaches = clubConfig({
      pagePassword: '$env.COACHES_PASSWORD',
      readPassword: '$env.COACHES_PASSWORD',
    })

    expect(configApplyDigestsOf(coaches).version).not.toBe(configApplyDigestsOf(members).version)
  })

  test("a page's access.password reference changes the version and that page's digest", () => {
    const open = configApplyDigestsOf(clubConfig({}))
    const locked = configApplyDigestsOf(clubConfig({ pagePassword: '$env.MEMBERS_PASSWORD' }))

    expect(locked.version).not.toBe(open.version)
    expect(locked.pageHashes['/members']).not.toBe(open.pageHashes['/members'])
  })

  test('the version is the full sha256 of the configuration as written, the same at every start', () => {
    const app = clubConfig({
      pagePassword: '$env.MEMBERS_PASSWORD',
      readPassword: '$env.MEMBERS_PASSWORD',
    })
    const digests = configApplyDigestsOf(app)

    expect(digests.version).toMatch(/^[0-9a-f]{64}$/)
    expect(
      configApplyDigestsOf(
        clubConfig({
          pagePassword: '$env.MEMBERS_PASSWORD',
          readPassword: '$env.MEMBERS_PASSWORD',
        })
      )
    ).toEqual(digests)
    expect(
      planConfigApply(recorded(app), { ...digests, fileHashes: undefined }, at)
    ).toBeUndefined()
  })
})
