/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  OPTIONAL_RESOURCES,
  SKILL_DESTINATIONS,
  closestResourceId,
  editDistance,
  findResource,
} from './add-catalogue'

describe('the optional-resource catalogue', () => {
  test('every id is unique, kebab-case, and every reason one sentence of 21 to 160 characters', () => {
    const ids = OPTIONAL_RESOURCES.map((resource) => resource.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const resource of OPTIONAL_RESOURCES) {
      expect(resource.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      expect(resource.reason.length).toBeGreaterThan(20)
      expect(resource.reason.length).toBeLessThanOrEqual(160)
      expect(resource.homepage).toMatch(/^https:\/\//)
    }
  })

  test('an mcp row pins an exact version: never @latest, never a range', () => {
    for (const resource of OPTIONAL_RESOURCES) {
      if (resource.kind !== 'mcp') continue
      const spelled = resource.install.server.args.join(' ')
      expect(spelled).toMatch(/@\d+\.\d+\.\d+(?![\w.])/)
      expect(spelled).not.toContain('@latest')
      expect(spelled).not.toMatch(/@[\^~]/)
    }
  })

  test('a skill row names an https archive, a 64-hex sha256, and a source for both folders', () => {
    for (const resource of OPTIONAL_RESOURCES) {
      if (resource.kind !== 'skill') continue
      expect(resource.install.url).toMatch(/^https:\/\//)
      expect(resource.install.sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(resource.install.folder).toMatch(/^[a-z0-9-]+$/)
      for (const destination of SKILL_DESTINATIONS)
        expect(resource.install.sources[destination].length).toBeGreaterThan(0)
    }
  })
})

describe('finding a resource by name', () => {
  test('finds a row by its id and nothing by another word', () => {
    expect(findResource('playwright')?.kind).toBe('mcp')
    expect(findResource('Playwright')).toBeUndefined()
  })

  test('counts single edits', () => {
    expect(editDistance('playwrite', 'playwright')).toBe(3)
    expect(editDistance('', 'abc')).toBe(3)
    expect(editDistance('same', 'same')).toBe(0)
  })

  test('offers the closest id for a typo, and none for an unrelated word', () => {
    expect(closestResourceId('playwrite')).toBe('playwright')
    expect(closestResourceId('humaniser')).toBe('humanizer')
    expect(closestResourceId('chrome-devtool')).toBe('chrome-devtools')
    expect(closestResourceId('brevo')).toBeUndefined()
  })
})
