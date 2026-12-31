/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { describeOpenForms } from './forms-audience-validation'

describe('describeOpenForms', () => {
  test('lists every form everyone may answer, and no gated one', () => {
    const listed = describeOpenForms([
      { name: 'members', access: { require: 'authenticated' } },
      { name: 'staff', access: { require: ['admin'] } },
      { name: 'open-by-default' },
      { name: 'open-to-all', access: { require: 'all' } },
    ]).join(' ')
    expect(listed).toContain('"open-by-default"')
    expect(listed).toContain('"open-to-all"')
    expect(listed).not.toContain('"members"')
    expect(listed).not.toContain('"staff"')
  })

  test('an embeddable open form names the embedding as its second reason', () => {
    expect(describeOpenForms([{ name: 'news', embed: { enabled: true } }])[0]).toContain(
      'embed.enabled'
    )
  })

  test('no forms, nothing listed', () => {
    expect(describeOpenForms(undefined)).toEqual([])
  })
})
