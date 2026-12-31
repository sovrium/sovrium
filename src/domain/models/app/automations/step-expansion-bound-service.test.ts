/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MAX_EXPANDED_STEPS,
  expandedStepCount,
  expansionBoundRefusal,
  expansionBoundRefusals,
} from './step-expansion-bound-service'

const note = { name: 'n', type: 'state', operator: 'set', props: { key: 'k', value: 'v' } }

/** A template whose action is a path running `$ref: target` `times` times. */
const fanOut = (name: string, target: string, times: number) => ({
  name,
  action: {
    name: 'fan',
    type: 'path',
    props: {
      paths: [
        { actions: Array.from({ length: times }, (_, i) => ({ name: `r${i}`, $ref: target })) },
      ],
    },
  },
})

/** Levels `l0`..`l<depth>`, each using the next ten times; the last is one step. */
const tenfold = (depth: number) => [
  ...Array.from({ length: depth }, (_, i) => fanOut(`l${i}`, `l${i + 1}`, 10)),
  { name: `l${depth}`, action: note },
]

const automationUsing = (template: string) => ({
  name: 'x',
  trigger: { type: 'manual' },
  actions: [{ name: 'go', $ref: template }],
})

const indexOf = (templates: readonly { readonly name: string }[]) => ({
  templates: new Map(templates.map((template) => [template.name, template])),
})

describe('expandedStepCount', () => {
  test('counts each use of a template, as a run inlines it', () => {
    // GIVEN: three levels of a template used ten times inside another
    const templates = tenfold(3)

    // WHEN/THEN: one path per level used, 1000 notes at the bottom
    expect(expandedStepCount([{ name: 'go', $ref: 'l0' }], indexOf(templates))).toBe(
      1 + 10 + 100 + 1000
    )
  })

  test('stops counting once past the bound', () => {
    const count = expandedStepCount([{ name: 'go', $ref: 'l0' }], indexOf(tenfold(9)))
    expect(count).toBeGreaterThan(MAX_EXPANDED_STEPS)
    expect(count).toBeLessThan(MAX_EXPANDED_STEPS * 2)
  })

  test('a template on the chain, or a missing one, is one step', () => {
    const cycle = [fanOut('a', 'b', 1), fanOut('b', 'a', 1)]
    expect(expandedStepCount([{ name: 'go', $ref: 'a' }], indexOf(cycle))).toBe(3)
    expect(expandedStepCount([{ name: 'go', $ref: 'gone' }], indexOf([]))).toBe(1)
  })

  test('counts a template of a cycle afresh from each caller', () => {
    // GIVEN: a and b use each other; the run uses both
    const cycle = [fanOut('a', 'b', 1), fanOut('b', 'a', 1)]
    const steps = [
      { name: 'one', $ref: 'b' },
      { name: 'two', $ref: 'a' },
    ]

    // THEN: each side stops at the template already on its own chain
    expect(expandedStepCount(steps, indexOf(cycle))).toBe(6)
  })

  test('follows calls only when the index names the automations', () => {
    const called = { name: 'big', actions: [note, note, note] }
    const call = { name: 'c', type: 'automation', operator: 'call', props: { name: 'big' } }
    expect(expandedStepCount([call], indexOf([]))).toBe(1)
    expect(
      expandedStepCount([call], { templates: new Map(), automations: new Map([['big', called]]) })
    ).toBe(4)
  })
})

describe('expansionBoundRefusals', () => {
  test('refuses an automation and a template expanding past the bound, naming each', () => {
    const refusals = expansionBoundRefusals({
      actions: tenfold(5),
      automations: [automationUsing('l0')],
    })
    expect(refusals[0]).toBe(
      "Automation 'x' expands to more than 10000 steps through its templates and calls. Reduce how many times a template is used inside another."
    )
    expect(refusals).toContain(expansionBoundRefusal('Action template', 'l0'))
    expect(refusals).not.toContain(expansionBoundRefusal('Action template', 'l2'))
  })

  test('accepts a config within the bound, and one without templates', () => {
    expect(
      expansionBoundRefusals({ actions: tenfold(3), automations: [automationUsing('l0')] })
    ).toEqual([])
    expect(expansionBoundRefusals({})).toEqual([])
    expect(expansionBoundRefusals(undefined)).toEqual([])
  })

  test('reads a chain of thousands of templates, each its own root, in linear time', () => {
    // GIVEN: t0 runs t1, which runs t2, … down to a single step
    const depth = 9000
    const chain = Array.from({ length: depth }, (_, i) =>
      i === depth - 1 ? { name: `t${i}`, action: note } : fanOut(`t${i}`, `t${i + 1}`, 1)
    )

    // WHEN/THEN: one path per level, within the bound, read without exhausting the call stack
    const started = performance.now()
    expect(
      expansionBoundRefusals({ actions: chain, automations: [automationUsing('t0')] })
    ).toEqual([])
    expect(performance.now() - started).toBeLessThan(2000)
  })

  test('reads a config that would expand without end in time close to the bound', () => {
    const started = performance.now()
    expect(
      expansionBoundRefusals({ actions: tenfold(30), automations: [automationUsing('l0')] })
    ).not.toEqual([])
    expect(performance.now() - started).toBeLessThan(2000)
  })
})
