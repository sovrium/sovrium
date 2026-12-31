/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  canReportEveryDecodeMistake,
  componentNestingDepth,
  FULL_REPORT_MAX_DEPTH,
} from './component-nesting-depth-service'

/** A chain of `depth` containers, each beside a text, the innermost holding a text. */
const chain = (depth: number): Record<string, unknown> =>
  depth === 1
    ? { type: 'container', children: [{ type: 'text', content: 'leaf' }] }
    : { type: 'container', children: [chain(depth - 1), { type: 'text', content: 'beside' }] }

const appWith = (component: unknown) => ({
  name: 'nested',
  pages: [{ name: 'home', path: '/', components: [component] }],
})

describe('componentNestingDepth', () => {
  test('a value holding no component has depth 0', () => {
    expect(componentNestingDepth({ name: 'app', pages: [] })).toBe(0)
    expect(componentNestingDepth('container')).toBe(0)
    expect(componentNestingDepth(null)).toBe(0)
  })

  test('counts the component levels of the deepest path, not the widest', () => {
    // three containers then the innermost text: four levels
    expect(componentNestingDepth(appWith(chain(3)))).toBe(4)
  })

  test('a reference, by `component` or by `$ref`, opens a level like a component', () => {
    const ref = { component: 'shell', children: [{ $ref: 'card', vars: {} }] }
    expect(componentNestingDepth(appWith(ref))).toBe(2)
  })

  test('arrays and plain objects add no level of their own', () => {
    const wrapped = { type: 'container', props: { nested: [[{ deeper: {} }]] } }
    expect(componentNestingDepth(wrapped)).toBe(1)
  })
})

describe('canReportEveryDecodeMistake', () => {
  test('a config at the bound reports every mistake', () => {
    expect(canReportEveryDecodeMistake(appWith(chain(FULL_REPORT_MAX_DEPTH - 1)))).toBe(true)
  })

  test('a config deeper than the bound stops at the first mistake', () => {
    expect(canReportEveryDecodeMistake(appWith(chain(FULL_REPORT_MAX_DEPTH)))).toBe(false)
  })
})
