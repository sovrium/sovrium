/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { plannedText } from './mcp-config-write-plan'

const ROOT = { path: 'app.yaml', expectedSha: 'AB', content: 'name: a\n' }
const PART = { path: 'config/a.yaml', expectedSha: 'cd', content: 'id: 1\n' }

describe('plannedText', () => {
  test('is the same whatever the order the files are written in, or the case of a digest', () => {
    const lower = { ...ROOT, expectedSha: 'ab' }
    expect(plannedText([ROOT, PART])).toBe(plannedText([PART, lower]))
  })

  test('changes with any file, what it held or what it would hold', () => {
    const plan = plannedText([ROOT, PART])
    expect(plannedText([ROOT])).not.toBe(plan)
    expect(plannedText([ROOT, { ...PART, expectedSha: 'ce' }])).not.toBe(plan)
    expect(plannedText([ROOT, { ...PART, content: 'id: 2\n' }])).not.toBe(plan)
    expect(plannedText([ROOT, { ...PART, path: 'config/b.yaml' }])).not.toBe(plan)
  })
})
