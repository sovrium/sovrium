/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { startsWithSvgElement } from './image'

/**
 * A template with no declared type, kind or extension is read as SVG when its
 * text opens on an `<svg` element, past an XML declaration, comments and a
 * doctype — and that read stays linear in the text, whatever the text holds.
 */

describe('startsWithSvgElement', () => {
  test.each([
    ['<svg>', true],
    [' \n<SVG width="1">', true],
    ['<?xml version="1.0"?>\n<!-- c --><!DOCTYPE svg PUBLIC "x">\n<svg\n>', true],
    ['<!-- a --> <!-- b -->\t<svg xmlns="http://www.w3.org/2000/svg">', true],
    ['<!doctype svg><svg>', true],
    ['<svgx>', false],
    ['<html><svg>', false],
    ['<?xml version="1.0"', false],
    ['<!-- <svg> ', false],
    ['<!-- a --><svg', false],
    ['', false],
  ])('%j → %p', (text, expected) => {
    expect(startsWithSvgElement(text)).toBe(expected)
  })

  test('many comments ahead of a missing root are read in linear time', () => {
    const text = '<!-- --><!-- -->'.repeat(200_000) + '<p>'
    const started = performance.now()
    expect(startsWithSvgElement(text)).toBe(false)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  test('an unterminated comment or long whitespace is read in linear time', () => {
    const started = performance.now()
    expect(startsWithSvgElement('<!--' + '-'.repeat(1_000_000))).toBe(false)
    expect(startsWithSvgElement(' '.repeat(1_000_000) + '<svg>')).toBe(true)
    expect(performance.now() - started).toBeLessThan(1000)
  })
})
