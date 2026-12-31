/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { goalPieces } from './browser-goal-service'

describe('goalPieces', () => {
  test('a goal with no expression is its words', () => {
    expect(goalPieces('Read the September total')).toEqual([
      { kind: 'words', text: 'Read the September total' },
    ])
  })

  test('each expression is a value apart from the words around it', () => {
    expect(goalPieces('Read the total for {{trigger.data.period}} and {{steps.a.b}}.')).toEqual([
      { kind: 'words', text: 'Read the total for ' },
      { kind: 'value', expression: '{{trigger.data.period}}' },
      { kind: 'words', text: ' and ' },
      { kind: 'value', expression: '{{steps.a.b}}' },
      { kind: 'words', text: '.' },
    ])
  })

  test('a block is one value, nested blocks included', () => {
    const block = '{{#each items}}{{#if this}}{{this}}{{/if}}{{/each}}'
    expect(goalPieces(`File ${block} now`)).toEqual([
      { kind: 'words', text: 'File ' },
      { kind: 'value', expression: block },
      { kind: 'words', text: ' now' },
    ])
  })

  test('an unclosed block runs to the end of the goal', () => {
    expect(goalPieces('Go {{#if x}}there')).toEqual([
      { kind: 'words', text: 'Go ' },
      { kind: 'value', expression: '{{#if x}}' },
      { kind: 'words', text: 'there' },
    ])
  })
})
