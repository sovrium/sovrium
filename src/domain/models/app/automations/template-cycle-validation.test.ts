/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectTemplateCycleRefusals } from './template-cycle-validation'

const note = { name: 'n', type: 'state', operator: 'set', props: { key: 'k', value: 'v' } }

/** A template whose action is `$ref`s to `targets`, in a path when there are several. */
const template = (name: string, targets: readonly string[]) => ({
  name,
  action:
    targets.length === 1
      ? { name: 'go', $ref: targets[0] }
      : {
          name: 'branch',
          type: 'path',
          props: { paths: targets.map((target) => ({ actions: [{ name: 'go', $ref: target }] })) },
        },
})

const messages = (actions: readonly unknown[]) => collectTemplateCycleRefusals({ actions })

describe('collectTemplateCycleRefusals', () => {
  test('names the templates of a cycle once, from the first declared, and the step to remove', () => {
    const warnings = messages([template('a', ['b']), template('b', ['c']), template('c', ['a'])])
    expect(warnings).toEqual([
      "Action templates 'a' -> 'b' -> 'c' -> 'a' reach each other through $ref, so the repeated step would fail when it ran. Remove one of these $ref steps.",
    ])
  })

  test('a template naming itself, inside a branch', () => {
    const warnings = messages([template('self', ['self', 'leaf']), { name: 'leaf', action: note }])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("'self' -> 'self'")
  })

  test('one refusal per separate cycle, along the shortest way back', () => {
    const warnings = messages([
      template('a', ['b', 'c']),
      template('b', ['a']),
      template('c', ['b']),
      template('x', ['y']),
      template('y', ['x']),
    ])
    expect(warnings).toHaveLength(2)
    expect(warnings[0]).toContain("'a' -> 'b' -> 'a'")
    expect(warnings[1]).toContain("'x' -> 'y' -> 'x'")
  })

  test('nothing for a chain, a missing template, or a config without templates', () => {
    expect(messages([template('a', ['b']), template('b', ['c']), template('c', ['gone'])])).toEqual(
      []
    )
    expect(collectTemplateCycleRefusals({})).toEqual([])
    expect(collectTemplateCycleRefusals(undefined)).toEqual([])
  })

  test('a long ring is read in time close to its length', () => {
    const size = 3000
    const ring = Array.from({ length: size }, (_, i) => template(`t${i}`, [`t${(i + 1) % size}`]))
    const started = performance.now()
    expect(messages(ring)).toHaveLength(1)
    expect(performance.now() - started).toBeLessThan(2000)
  })
})
