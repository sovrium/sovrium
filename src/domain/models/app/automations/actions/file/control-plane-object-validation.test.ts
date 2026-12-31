/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isControlPlaneObject } from './control-plane-object-validation'

/** A key the store holds with no catalog row. */
const rowless = (key: string) => ({ key, bucket: undefined, recorded: false })

describe('isControlPlaneObject', () => {
  test('admits a key the store holds with no catalog row', () => {
    expect(isControlPlaneObject(rowless('backups/crm/golden.tar.gz'))).toBe(true)
    expect(isControlPlaneObject(rowless('deployments/crm/r7.tar.gz'))).toBe(true)
  })

  test('refuses a file the catalog records, in a bucket or in none', () => {
    expect(
      isControlPlaneObject({ key: 'exports/week.csv', bucket: undefined, recorded: true })
    ).toBe(false)
    expect(isControlPlaneObject({ key: 'a.tar.gz', bucket: 'uploads', recorded: true })).toBe(false)
  })

  test('refuses the temporary prefix in any letter case or composition', () => {
    expect(isControlPlaneObject(rowless('tmp/automations/copy.txt'))).toBe(false)
    expect(isControlPlaneObject(rowless('TMP/Automations/copy.txt'))).toBe(false)
    expect(isControlPlaneObject(rowless('tmp/automati\u006Fns/copy.txt'))).toBe(false)
  })

  test('refuses a chat attachment that lost its row', () => {
    expect(isControlPlaneObject(rowless('ai-chat/c-9/payslip.pdf'))).toBe(false)
    expect(isControlPlaneObject(rowless('AI-Chat/c-9/payslip.pdf'))).toBe(false)
  })

  test('refuses a signing file that lost its row', () => {
    expect(isControlPlaneObject(rowless('signature-evidence/requests/r-1/signed.pdf'))).toBe(false)
  })
})
