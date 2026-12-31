/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ifNoneMatchNames, pageEntityTag } from './page-revalidation'

describe('pageEntityTag', () => {
  test('is a weak tag that follows the bytes', () => {
    const tag = pageEntityTag('<p>12 seats left</p>')
    expect(tag).toMatch(/^W\/"[\w-]+"$/)
    expect(pageEntityTag('<p>12 seats left</p>')).toBe(tag)
    expect(pageEntityTag('<p>11 seats left</p>')).not.toBe(tag)
  })
})

describe('ifNoneMatchNames', () => {
  const tag = pageEntityTag('<p>page</p>')

  test('matches the tag itself, inside a list, and under the weak comparison', () => {
    expect(ifNoneMatchNames(tag, tag)).toBe(true)
    expect(ifNoneMatchNames(`"other", ${tag}`, tag)).toBe(true)
    expect(ifNoneMatchNames(tag.slice(2), tag)).toBe(true)
    expect(ifNoneMatchNames('*', tag)).toBe(true)
  })

  test('matches nothing when the header is absent, empty, or names another page', () => {
    expect(ifNoneMatchNames(undefined, tag)).toBe(false)
    expect(ifNoneMatchNames('  ', tag)).toBe(false)
    expect(ifNoneMatchNames(pageEntityTag('<p>other</p>'), tag)).toBe(false)
  })
})
