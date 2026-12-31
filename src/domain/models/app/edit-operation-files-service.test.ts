/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  fileNotOursWords,
  fileUnwritableWords,
  sharedPartWords,
} from './edit-operation-files-service'

const page = (name: string) => ({ name, path: `/${name}`, meta: { title: name }, components: [] })

const APP = {
  name: 'studio',
  pages: ['tasks', 'archive', 'board', 'week', 'month'].map(page),
}

const onPages = (...indexes: readonly number[]) =>
  indexes.map((index) => ['pages', index, 'components'] as const)

describe('sharedPartWords', () => {
  test('names the other page and what can still be asked for', () => {
    const words = sharedPartWords(APP, onPages(1))
    expect(words).toMatch(/archive \(\/archive\)/i)
    expect(words).toContain('Nothing was changed')
    expect(words).toContain('Ask for')
  })

  test('names a page once, the first ones only, and counts the rest', () => {
    const words = sharedPartWords(APP, onPages(0, 1, 1, 2, 3, 4))
    expect(words).toContain('and 2 more')
    expect(words).not.toContain('/week')
  })

  test('says so when what shares it is no page', () => {
    expect(sharedPartWords(APP, [['components', 0]])).toContain('other parts of the app')
  })
})

describe('the refusals of a file', () => {
  test.each([fileNotOursWords, fileUnwritableWords])(
    'name it, and send nobody to open it',
    (say) => {
      const words = say('_companies-list.yaml')
      expect(words).toContain('_companies-list.yaml')
      expect(words).toContain('can still be asked for')
      expect(words).not.toContain('by hand')
      expect(words.length).toBeLessThan(500)
    }
  )
})
