/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { BUCKET_ACTIONS, BucketPermissionsSchema } from './permissions'

describe('BucketPermissionsSchema', () => {
  const decode = Schema.decodeUnknownSync(BucketPermissionsSchema)

  test('should accept empty object (all optional)', () => {
    expect(decode({})).toEqual({})
  })

  test('should accept "all" permission value', () => {
    const result = decode({ download: 'all' })
    expect(result.download).toBe('all')
  })

  test('should accept "authenticated" permission value', () => {
    const result = decode({ upload: 'authenticated' })
    expect(result.upload).toBe('authenticated')
  })

  test('should accept role array permission value', () => {
    const result = decode({ delete: ['admin'] })
    expect(result['delete']).toEqual(['admin'])
  })

  test('should accept full permissions config', () => {
    const result = decode({
      upload: ['admin', 'editor'],
      download: 'authenticated',
      sign: 'authenticated',
      signUpload: ['admin'],
      delete: ['admin'],
    })
    expect(result.upload).toEqual(['admin', 'editor'])
    expect(result.download).toBe('authenticated')
  })

  test('should reject non-object input', () => {
    expect(() => decode('invalid')).toThrow()
  })
})

describe('BUCKET_ACTIONS', () => {
  // The type system already forbids an OMISSION (`BUCKET_ACTION_KIND` is
  // `satisfies Record<BucketAction, …>`); this pins the runtime value the
  // startup role-name validator iterates, so a rename that keeps the arity
  // still shows up as a behavioural diff rather than only a compile one.
  test('should list every action the schema declares', () => {
    const declared = Object.keys(Schema.decodeSync(BucketPermissionsSchema)({}) as object)
    expect(declared).toEqual([]) // an empty config decodes to no keys …

    expect([...BUCKET_ACTIONS].toSorted()).toEqual([
      'delete',
      'download',
      'sign',
      'signUpload',
      'upload',
    ])
  })

  test('should cover every key a fully-populated permissions object carries', () => {
    const full = Schema.decodeSync(BucketPermissionsSchema)({
      upload: 'all',
      download: 'all',
      sign: 'all',
      signUpload: 'all',
      delete: 'all',
    })
    // Every declared key is validated, for each of the five actions.
    expect(Object.keys(full).toSorted()).toEqual([...BUCKET_ACTIONS].toSorted())
  })
})

describe('BucketPermissionsSchema fileRules', () => {
  const decode = Schema.decodeUnknownSync(BucketPermissionsSchema)
  const ownFiles = { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' } as const

  test('should accept a condition per action over the four file fields', () => {
    const result = decode({
      download: 'authenticated',
      fileRules: {
        download: { when: ownFiles, exemptRoles: ['member'] },
        delete: { when: ownFiles },
        upload: {
          when: {
            logic: 'and',
            conditions: [
              { field: 'folder', operator: 'eq', value: '$currentUser.id' },
              { field: 'mimeType', operator: 'in', value: ['application/pdf', 'image/png'] },
              { field: 'key', operator: 'neq', value: 'reports/index.pdf' },
            ],
          },
        },
      },
    })
    expect(result.fileRules?.download?.exemptRoles).toEqual(['member'])
    expect(result.fileRules?.delete?.when).toEqual(ownFiles)
  })

  test('should refuse a field a stored file does not have, naming it and the four it may read', () => {
    expect(() =>
      decode({ fileRules: { download: { when: { field: 'size', operator: 'eq', value: 10 } } } })
    ).toThrow(/"size".*uploadedBy, folder, key or mimeType/)
  })

  test('should refuse an unknown field nested in an or group', () => {
    expect(() =>
      decode({
        fileRules: {
          delete: {
            when: {
              logic: 'or',
              conditions: [ownFiles, { field: 'owner', operator: 'eq', value: '$currentUser.id' }],
            },
          },
        },
      })
    ).toThrow(/"owner"/)
  })

  test('should refuse contains, since every file field holds one value', () => {
    expect(() =>
      decode({
        fileRules: {
          download: { when: { field: 'folder', operator: 'contains', value: 'invoices' } },
        },
      })
    ).toThrow(/folder with contains/)
  })

  test('should refuse a signed-out visitor named as an exempt role', () => {
    expect(() =>
      decode({ fileRules: { download: { when: ownFiles, exemptRoles: ['all'] } } })
    ).toThrow()
  })

  test('should not count fileRules as an action', () => {
    expect(BUCKET_ACTIONS).not.toContain('fileRules' as never)
  })
})
