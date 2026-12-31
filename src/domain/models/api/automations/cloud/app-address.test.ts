/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  APP_ADDRESS_PATTERN,
  RESERVED_APP_ADDRESSES,
  appAddressRefusalSchema,
  appAddressRequestSchema,
  appAddressResponseSchema,
  cloudLinkSchema,
  newAppSubmissionSchema,
} from './app-address'

describe('appAddressRequestSchema', () => {
  test('takes an address and refuses a config name or one over 28 characters', () => {
    expect(decodeOrThrow(appAddressRequestSchema)({ slug: 'atelier-crm' }).slug).toBe('atelier-crm')
    expect(() => decodeOrThrow(appAddressRequestSchema)({ slug: '@atelier/crm' })).toThrow()
    expect(() =>
      decodeOrThrow(appAddressRequestSchema)({ slug: 'atelier-ceramique-lyon-bourse' })
    ).toThrow()
  })
})

describe('appAddressResponseSchema', () => {
  test('reads one of your apps with its variables by name and kind', () => {
    const answer = decodeOrThrow(appAddressResponseSchema)({
      status: 'yours',
      app: {
        slug: 'atelier-crm',
        url: 'https://atelier-crm.cloud.sovrium.com',
        state: 'live',
        placed: true,
      },
      envNames: ['ANALYTICS_SITE_ID', 'BREVO_API_KEY'],
      env: [
        { name: 'ANALYTICS_SITE_ID', kind: 'plain' },
        { name: 'BREVO_API_KEY', kind: 'secret' },
      ],
    })
    expect(answer.status).toBe('yours')
    if (answer.status === 'yours') {
      expect(answer.envNames).toEqual(['ANALYTICS_SITE_ID', 'BREVO_API_KEY'])
      expect(answer.app.id).toBeUndefined()
    }
  })

  test('reads the app id and live deployment when the cloud sends them, and a lookup with no variables', () => {
    const answer = decodeOrThrow(appAddressResponseSchema)({
      status: 'yours',
      app: {
        id: '19',
        slug: 'atelier-crm',
        url: 'https://atelier-crm.cloud.sovrium.com',
        state: null,
        placed: false,
        liveDeployment: '42',
      },
    })
    if (answer.status === 'yours') {
      expect(answer.app.id).toBe('19')
      expect(answer.app.liveDeployment).toBe('42')
      expect(answer.envNames).toBeUndefined()
    }
  })

  test('refuses a variable of an unknown kind', () => {
    expect(() =>
      decodeOrThrow(appAddressResponseSchema)({
        status: 'yours',
        app: { slug: 'atelier-crm', url: 'https://atelier-crm.cloud.sovrium.com', placed: true },
        env: [{ name: 'BREVO_API_KEY', kind: 'hidden' }],
      })
    ).toThrow()
  })

  test('reads a free address and refuses an answer of another kind', () => {
    expect(
      decodeOrThrow(appAddressResponseSchema)({ status: 'free', slug: 'atelier-crm' })
    ).toEqual({ status: 'free', slug: 'atelier-crm' })
    expect(() =>
      decodeOrThrow(appAddressResponseSchema)({ status: 'pending', slug: 'atelier-crm' })
    ).toThrow()
  })
})

describe('appAddressRefusalSchema', () => {
  test('reads the two refusals, with or without a message, and no other code', () => {
    expect(decodeOrThrow(appAddressRefusalSchema)({ error: 'address-taken' }).error).toBe(
      'address-taken'
    )
    expect(
      decodeOrThrow(appAddressRefusalSchema)({ error: 'invalid-address', message: 'Reserved.' })
        .message
    ).toBe('Reserved.')
    expect(() => decodeOrThrow(appAddressRefusalSchema)({ error: 'unknown-app' })).toThrow()
  })
})

describe('APP_ADDRESS_PATTERN and RESERVED_APP_ADDRESSES', () => {
  test('an address is 3 to 28 characters with no hyphen at either end', () => {
    expect(APP_ADDRESS_PATTERN.test('crm')).toBe(true)
    expect(APP_ADDRESS_PATTERN.test('ab')).toBe(false)
    expect(APP_ADDRESS_PATTERN.test('-crm')).toBe(false)
    expect(APP_ADDRESS_PATTERN.test('atelier-ceramique-lyon-bours')).toBe(true)
    expect(APP_ADDRESS_PATTERN.test('atelier-ceramique-lyon-bourse')).toBe(false)
  })

  test('the platform keeps its own host names', () => {
    expect(RESERVED_APP_ADDRESSES).toContain('admin')
    expect(RESERVED_APP_ADDRESSES).not.toContain('atelier-crm')
  })
})

describe('newAppSubmissionSchema', () => {
  test('carries the config name as written and an address of 3 to 28 characters', () => {
    expect(
      decodeOrThrow(newAppSubmissionSchema)({ name: '@atelier/crm', slug: 'atelier-crm' })
    ).toEqual({ name: '@atelier/crm', slug: 'atelier-crm' })
    expect(() => decodeOrThrow(newAppSubmissionSchema)({ name: '', slug: 'atelier-crm' })).toThrow()
    expect(() => decodeOrThrow(newAppSubmissionSchema)({ name: 'ab', slug: 'ab' })).toThrow()
  })
})

describe('cloudLinkSchema', () => {
  test('reads a version 1 link and refuses another version', () => {
    const link = {
      version: 1 as const,
      host: 'https://cloud.sovrium.com',
      app: 'atelier-crm',
      linkedAt: '2026-10-10T09:15:00.000Z',
    }
    expect(decodeOrThrow(cloudLinkSchema)(link)).toEqual(link)
    expect(() => decodeOrThrow(cloudLinkSchema)({ ...link, version: 2 })).toThrow()
  })
})
