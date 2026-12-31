/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { surfaceBriefFrontMatterSchema, surfaceModeSchema } from './adapter-design-md-surface-brief'

/** The front matter a brief is written with, as the format's own writer emits it. */
const BRIEF_SAMPLE = {
  version: 1,
  slug: 'config-pages-dashboard-yaml',
  primary_target: 'config/pages/dashboard.yaml',
  related_targets: ['config/pages/settings.yaml'],
}

const decode = decodeSafe(surfaceBriefFrontMatterSchema)

describe('surfaceBriefFrontMatterSchema', () => {
  test('decodes a brief with and without related targets', () => {
    expect(decode(BRIEF_SAMPLE).success).toBe(true)
    expect(decode({ ...BRIEF_SAMPLE, related_targets: [] }).success).toBe(true)
  })

  test('refuses a slug that is not lowercase and hyphenated', () => {
    expect(decode({ ...BRIEF_SAMPLE, slug: 'config/pages/dashboard.yaml' }).success).toBe(false)
    expect(decode({ ...BRIEF_SAMPLE, slug: 'Config-Pages' }).success).toBe(false)
  })

  test('refuses another version, an empty target and an unknown key', () => {
    expect(decode({ ...BRIEF_SAMPLE, version: 2 }).success).toBe(false)
    expect(decode({ ...BRIEF_SAMPLE, primary_target: '' }).success).toBe(false)
    expect(decode({ ...BRIEF_SAMPLE, mode: 'Operate' }).success).toBe(false)
  })
})

describe('surfaceModeSchema', () => {
  test('accepts the four modes and nothing else', () => {
    for (const mode of ['Operate', 'Read', 'Persuade', 'Experience']) {
      expect(decodeSafe(surfaceModeSchema)(mode).success).toBe(true)
    }
    expect(decodeSafe(surfaceModeSchema)('operate').success).toBe(false)
    expect(decodeSafe(surfaceModeSchema)('not inferred').success).toBe(false)
  })
})
