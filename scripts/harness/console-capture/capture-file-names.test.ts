/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The capture file-name shape, and the orphan sweep built on it.
 *
 * The sweep authorises a DELETE, so the tests that matter here are the ones
 * that pin what it must NOT touch: the other scheme's files, and anything whose
 * name is not a shape this pipeline authors.
 */

import { describe, expect, test } from 'bun:test'
import { fileNameFor, kebabSegment, orphanedCaptureFiles, schemePngsIn } from './capture-file-names'

describe('kebabSegment', () => {
  test('folds case, accents and punctuation into single dashes', () => {
    expect(kebabSegment('Welcome Tiles')).toBe('welcome-tiles')
    expect(kebabSegment('/blog/:slug')).toBe('blog-slug')
    expect(kebabSegment('Écran — vide')).toBe('ecran-vide')
    expect(kebabSegment('--a__b--')).toBe('a-b')
  })

  test('answers empty when nothing is left to keep', () => {
    expect(kebabSegment('/')).toBe('')
    expect(kebabSegment('***')).toBe('')
  })
})

describe('fileNameFor', () => {
  test('names the whole page and the parts', () => {
    expect(fileNameFor('light')).toBe('light.png')
    expect(fileNameFor('dark', 3)).toBe('dark.part3.png')
  })
})

describe('schemePngsIn', () => {
  test('claims both shapes, and only its own scheme', () => {
    expect(
      schemePngsIn(['light.png', 'light.part2.png', 'dark.png', 'capture.json'], 'light')
    ).toEqual(['light.png', 'light.part2.png'])
  })

  test('refuses a name this pipeline could not have authored', () => {
    // Load-bearing rather than fussy: this answer authorises a delete, and the
    // blast radius of a loose pattern is somebody else's file.
    expect(schemePngsIn(['light.partA.png', 'light.part1.jpg', 'light-1.png'], 'light')).toEqual([])
  })
})

describe('orphanedCaptureFiles', () => {
  test('a shrinking part count leaves the tail behind', () => {
    // Three parts becoming two: `part3` is the orphan.
    expect(
      orphanedCaptureFiles(
        ['light.part1.png', 'light.part2.png', 'light.part3.png', 'capture.json'],
        'light',
        ['light.part1.png', 'light.part2.png']
      )
    ).toEqual(['light.part3.png'])
  })

  test('a page that starts splitting orphans its old single image', () => {
    expect(
      orphanedCaptureFiles(['light.png', 'light.part1.png', 'light.part2.png'], 'light', [
        'light.part1.png',
        'light.part2.png',
      ])
    ).toEqual(['light.png'])
  })

  test('a page that stops splitting orphans every part', () => {
    expect(
      orphanedCaptureFiles(['light.png', 'light.part1.png', 'light.part2.png'], 'light', [
        'light.png',
      ])
    ).toEqual(['light.part1.png', 'light.part2.png'])
  })

  test('NEVER the other scheme, however the counts differ', () => {
    // The safety property. A run may legitimately capture one scheme
    // (`--scheme light`), so a sweep scoped to the folder rather than to the
    // scheme would delete a perfectly good dark capture every single time.
    expect(
      orphanedCaptureFiles(
        ['light.part1.png', 'light.part2.png', 'dark.png', 'dark.part9.png'],
        'light',
        ['light.part1.png', 'light.part2.png']
      )
    ).toEqual([])
  })

  test('and never a file that is not a capture at all', () => {
    expect(
      orphanedCaptureFiles(['capture.json', 'README.md', 'light.png'], 'light', ['light.png'])
    ).toEqual([])
  })

  test('a steady capture orphans nothing', () => {
    expect(orphanedCaptureFiles(['light.png'], 'light', ['light.png'])).toEqual([])
  })
})
