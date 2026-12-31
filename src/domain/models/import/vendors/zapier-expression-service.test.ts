/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */
import { describe, expect, test } from 'bun:test'
import { ZAPIER_REFERENCE_FORMS, tokeniseZapierValue } from './zapier-expression-service'

const tokens = (value: string) =>
  (
    tokeniseZapierValue(value, {
      trigger: '1',
      alias: (alias) => (alias === 'crm-lookup' ? '4' : undefined),
    }) as { tokens: readonly unknown[] }
  ).tokens

describe('tokeniseZapierValue', () => {
  test('reads the step-id form, nested keys included', () => {
    expect(tokens('Hi {{1__email}}, {{2__channel__name}}')).toEqual([
      { kind: 'text', value: 'Hi ' },
      { kind: 'ref', root: 'trigger', path: ['email'] },
      { kind: 'text', value: ', ' },
      { kind: 'ref', root: 'step', step: '2', path: ['channel', 'name'] },
    ])
  })

  test('reads the alias form through the step an alias names', () => {
    expect(tokens('{{crm-lookup.full_name}}')).toEqual([
      { kind: 'ref', root: 'step', step: '4', path: ['full_name'] },
    ])
  })

  test('keeps a curly no row reads verbatim', () => {
    expect(tokens('{{full_name}}')).toEqual([{ kind: 'unsupported', source: '{{full_name}}' }])
    expect(tokens('{{unknown-alias.x}}')).toEqual([
      { kind: 'unsupported', source: '{{unknown-alias.x}}' },
    ])
  })

  test('every form says how far it is verified', () => {
    for (const form of ZAPIER_REFERENCE_FORMS) expect(form.evidence.length).toBeGreaterThan(20)
  })
})
