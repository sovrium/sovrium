/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  deviceApiKeyResponseSchema,
  deviceCodeRequestSchema,
  deviceDecisionRequestSchema,
  deviceVerificationContextSchema,
} from '../auth'
import { deviceApprovalRequestSchema } from './device-approval'

const accepts = (schema: Schema.Codec<unknown, unknown>, value: unknown): boolean =>
  Schema.is(schema)(value)

const takesKeyName = (key_name: unknown): boolean =>
  accepts(deviceCodeRequestSchema, { client_id: 'sovrium-cli', key_name })

const lina = { id: 'org_7f2c', name: 'Lina Studio', role: 'member' }
const limits = { records: { table: 'apps', ids: ['12'] }, automations: ['push'] }

describe('a sign-in from the binary', () => {
  test('asks for limits, and may ask for none', () => {
    const request = { client_id: 'sovrium-cli' }
    expect(accepts(deviceCodeRequestSchema, request)).toBe(true)
    expect(accepts(deviceCodeRequestSchema, { ...request, key_scope: limits })).toBe(true)
    expect(accepts(deviceCodeRequestSchema, { ...request, key_scope: { automations: [] } })).toBe(
      false
    )
  })

  test('it may name its key on one line of 32 characters, and nothing else', () => {
    expect(takesKeyName('Nightly deploys')).toBe(true)
    expect(takesKeyName('n'.repeat(32))).toBe(true)
    for (const refused of ['', '   ', 'n'.repeat(33), 'Nightly\ndeploys', 7]) {
      expect(takesKeyName(refused)).toBe(false)
    }
  })

  test('shows the limits and the organisations to the person deciding', () => {
    const context = { mode: 'code', requested_at: '2026-12-23T09:00:00.000Z' }
    expect(accepts(deviceVerificationContextSchema, context)).toBe(true)
    expect(
      accepts(deviceVerificationContextSchema, { ...context, key_name: 'Nightly deploys' })
    ).toBe(true)
    const scope = { access: 'full', surfaces: ['api'], ...limits }
    expect(
      accepts(deviceVerificationContextSchema, { ...context, scope, organizations: [lina] })
    ).toBe(true)
  })

  test('is decided for one organisation', () => {
    expect(accepts(deviceApprovalRequestSchema, { userCode: 'ABCD-EFGH' })).toBe(true)
    expect(
      accepts(deviceApprovalRequestSchema, { userCode: 'ABCD-EFGH', organization: 'org_7f2c' })
    ).toBe(true)
    expect(accepts(deviceApprovalRequestSchema, { userCode: 'ABCD-EFGH', organization: '' })).toBe(
      false
    )
    const decision = { userCode: 'ABCD-EFGH', decision: 'approve', organization: 'org_7f2c' }
    expect(accepts(deviceDecisionRequestSchema, decision)).toBe(true)
  })

  test('answers the key with the organisation and the limits it carries', () => {
    const answer = { key: 'sk_live', keyId: 'k1', name: 'MacBook' }
    expect(accepts(deviceApiKeyResponseSchema, answer)).toBe(true)
    const scope = { access: 'full', surfaces: ['api'], organization: 'org_7f2c', ...limits }
    expect(accepts(deviceApiKeyResponseSchema, { ...answer, scope, organization: lina })).toBe(true)
  })
})
