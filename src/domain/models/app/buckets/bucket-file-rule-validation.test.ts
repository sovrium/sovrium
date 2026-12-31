/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateBucketFileRuleReferences } from './bucket-file-rule-validation'
import type { BucketFileRules } from './permissions'

const appWith = (fileRules: BucketFileRules, attributes: readonly string[] = []) => ({
  auth: { roles: [{ name: 'accountant' }], attributes: attributes.map((name) => ({ name })) },
  buckets: [{ name: 'receipts', permissions: { fileRules } }],
})

const ownFiles = { field: 'uploadedBy', operator: 'eq', value: '$currentUser.id' } as const

/** The receipts app, its claims table declared, comparing a folder with its assignments by `operator`. */
const withClaims = (operator: string) => ({
  ...appWith({
    download: {
      when: { field: 'folder', operator, value: '$currentUser.assignments.claims' },
    },
  } as BucketFileRules),
  tables: [{ name: 'claims' }],
})

/** An app with no auth whose drop box compares the type with `value`. */
const noAuth = (value: unknown) => ({
  buckets: [
    {
      name: 'drop-box',
      permissions: {
        fileRules: { upload: { when: { field: 'mimeType', operator: 'eq', value } } },
      } as { readonly fileRules: BucketFileRules },
    },
  ],
})

describe('validateBucketFileRuleReferences', () => {
  test('accepts declared roles and attributes', () => {
    expect(
      validateBucketFileRuleReferences(
        appWith(
          {
            download: { when: ownFiles, exemptRoles: ['accountant', 'member'] },
            upload: {
              when: {
                field: 'folder',
                operator: 'eq',
                value: '$currentUser.attributes.department',
              },
            },
          } as BucketFileRules,
          ['department']
        )
      )
    ).toBeUndefined()
  })

  test('refuses an exempt role the app does not declare', () => {
    expect(
      validateBucketFileRuleReferences(
        appWith({ download: { when: ownFiles, exemptRoles: ['auditor'] } } as BucketFileRules)
      )
    ).toContain('fileRules.download.exemptRoles names "auditor"')
  })

  test('refuses an attribute auth.attributes does not declare', () => {
    expect(
      validateBucketFileRuleReferences(
        appWith({
          delete: {
            when: { field: 'folder', operator: 'eq', value: '$currentUser.attributes.team' },
          },
        } as BucketFileRules)
      )
    ).toContain('reads $currentUser.attributes.team')
  })

  test('refuses the active scope', () => {
    expect(
      validateBucketFileRuleReferences(
        appWith({
          download: {
            when: { field: 'folder', operator: 'eq', value: '$currentUser.activeAssignment' },
          },
        } as BucketFileRules)
      )
    ).toContain('fileRules.download names $currentUser.activeAssignment')
  })

  test('refuses the assignments of a table the app does not declare', () => {
    expect(
      validateBucketFileRuleReferences(
        appWith({
          download: {
            when: { field: 'folder', operator: 'in', value: '$currentUser.assignments.projects' },
          },
        } as BucketFileRules)
      )
    ).toContain('reads $currentUser.assignments.projects, but the app declares no table "projects"')
  })

  test('refuses eq against a list of assignments, and admits in', () => {
    expect(validateBucketFileRuleReferences(withClaims('eq'))).toContain(
      'compares folder with eq against $currentUser.assignments.claims, which holds a list'
    )
    expect(validateBucketFileRuleReferences(withClaims('in'))).toBeUndefined()
  })

  test('refuses any $currentUser value on an app with no auth, and admits a literal', () => {
    expect(validateBucketFileRuleReferences(noAuth('$currentUser.id'))).toContain(
      'fileRules.upload names $currentUser, but the app has no auth block'
    )
    expect(validateBucketFileRuleReferences(noAuth('application/pdf'))).toBeUndefined()
  })

  test('an app with no file conditions passes', () => {
    expect(validateBucketFileRuleReferences({ buckets: [{ name: 'scratch' }] })).toBeUndefined()
  })
})
