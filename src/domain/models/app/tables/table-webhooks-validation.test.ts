/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateWebhooks } from './table-webhooks-validation'

const fieldNames = new Set(['title', 'status'])

describe('validateWebhooks', () => {
  test('accepts a table without webhooks', () => {
    expect(validateWebhooks(undefined, fieldNames)).toBeUndefined()
    expect(validateWebhooks([], fieldNames)).toBeUndefined()
  })

  test('accepts payload selectors naming declared fields and the implicit id', () => {
    expect(
      validateWebhooks(
        [
          { name: 'crm', payload: { includeFields: ['id', 'title'] } },
          { name: 'audit', payload: { excludeFields: ['status'] } },
        ],
        fieldNames
      )
    ).toBeUndefined()
  })

  test('refuses a duplicate webhook name', () => {
    expect(validateWebhooks([{ name: 'crm' }, { name: 'crm' }], fieldNames)).toEqual({
      message: "Duplicate webhook name 'crm': webhook names must be unique within a table",
      path: ['webhooks'],
    })
  })

  test('names the webhook and the unknown payload field', () => {
    expect(
      validateWebhooks([{ name: 'crm', payload: { excludeFields: ['priority'] } }], fieldNames)
    ).toEqual({
      message:
        "Webhook 'crm' payload references field 'priority' which does not exist on the table",
      path: ['webhooks'],
    })
  })
})
