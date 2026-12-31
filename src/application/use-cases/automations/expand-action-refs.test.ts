/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { expandRefActions, expansionRefusalOf, type ActionTemplateLike } from './expand-action-refs'
import { isHeldProgram } from './step-program'

const send = (to: string) => ({
  name: 'send',
  type: 'email',
  operator: 'send',
  props: { to, subject: 'hello' },
})

const templates: readonly ActionTemplateLike[] = [
  { name: 'inner', variables: { to: 'inner@default', extra: 'x' }, action: send('$to') },
  { name: 'outer', variables: { to: 'outer@default' }, action: { type: 'ref', $ref: 'inner' } },
  {
    name: 'outer-override',
    variables: { to: 'outer@default' },
    action: { type: 'ref', $ref: 'inner', $vars: { to: 'step@override' } },
  },
  {
    name: 'branching',
    variables: { to: 'branch@default' },
    action: {
      name: 'p',
      type: 'path',
      props: {
        paths: [
          { name: 'a', actions: [{ name: 'r', type: 'ref', $ref: 'inner', $vars: { to: '$to' } }] },
          { name: 'b', actions: [{ name: 'q', type: 'ref', $ref: 'inner' }] },
        ],
      },
    },
  },
  { name: 'loop-a', action: { type: 'ref', $ref: 'loop-b' } },
  { name: 'loop-b', action: { type: 'ref', $ref: 'loop-a' } },
]

const expandOne = (step: Record<string, unknown>) => expandRefActions([step], templates)[0]

describe('expandRefActions', () => {
  test("a template whose action runs another passes its variables on, over the inner template's", () => {
    const expanded = expandOne({ name: 'notify', type: 'ref', $ref: 'outer' })
    expect(expanded?.['type']).toBe('email')
    expect(expanded?.['name']).toBe('notify')
    expect((expanded?.['props'] as Record<string, unknown>)['to']).toBe('outer@default')
  })

  test("the caller's $vars win over the outer template's, as at decode", () => {
    const expanded = expandOne({ name: 'n', type: 'ref', $ref: 'outer', $vars: { to: 'caller' } })
    expect((expanded?.['props'] as Record<string, unknown>)['to']).toBe('caller')
  })

  test("the inner step's own $vars win over the variables passed on", () => {
    const expanded = expandOne({ name: 'n', type: 'ref', $ref: 'outer-override' })
    expect((expanded?.['props'] as Record<string, unknown>)['to']).toBe('step@override')
  })

  test("a template's branch running another template passes what its $vars name, and only that", () => {
    const expanded = expandOne({ name: 'n', type: 'ref', $ref: 'branching' })
    const props = expanded?.['props'] as { paths: { actions: Record<string, unknown>[] }[] }
    const [passed, own] = props.paths.map((branch) => branch.actions[0])
    expect(passed?.['type']).toBe('email')
    expect((passed?.['props'] as Record<string, unknown>)['to']).toBe('branch@default')
    expect((own?.['props'] as Record<string, unknown>)['to']).toBe('inner@default')
  })

  test('a cycle of templates ends, leaving the repeated reference unexpanded', () => {
    const expanded = expandOne({ name: 'n', type: 'ref', $ref: 'loop-a' })
    expect(expanded?.['type']).toBe('ref')
    expect(expanded?.['$ref']).toBe('loop-a')
  })

  test('a program is set apart with its variables, never filled in here', () => {
    const template = {
      name: 'label',
      variables: { client: 'nobody' },
      action: {
        name: 'write',
        type: 'code',
        operator: 'runTypescript',
        props: { code: "return '$client'", inputData: { client: '$client' } },
      },
    }
    const step = {
      name: 'n',
      type: 'ref',
      $ref: 'label',
      $vars: { client: '{{trigger.data.client}}' },
    }
    const [expanded] = expandRefActions([step], [template])
    const props = expanded?.['props'] as Record<string, unknown>
    expect(isHeldProgram(props['code'])).toBe(true)
    expect(String(props['code'])).toBe("return '{{trigger.data.client}}'")
    expect(props['inputData']).toEqual({ client: '{{trigger.data.client}}' })
  })

  test('a missing template leaves the step as written', () => {
    const step = { name: 'n', type: 'ref', $ref: 'nowhere' }
    expect(expandOne(step)).toEqual(step)
  })
})

const fan = (name: string, target: string) => ({
  name,
  action: {
    name: 'fan',
    type: 'path',
    props: {
      paths: [{ actions: Array.from({ length: 10 }, (_, i) => ({ name: `r${i}`, $ref: target })) }],
    },
  },
})
const levels = (depth: number): ActionTemplateLike[] => [
  ...Array.from({ length: depth }, (_, i) => fan(`l${i}`, `l${i + 1}`)),
  { name: `l${depth}`, action: { name: 'n', type: 'state', operator: 'set', props: {} } },
]

describe('expansionRefusalOf', () => {
  test('refuses a run expanding past 10,000 steps with the decode sentence', () => {
    expect(expansionRefusalOf('big', [{ name: 'go', $ref: 'l0' }], levels(5))).toBe(
      "Automation 'big' expands to more than 10000 steps through its templates and calls. Reduce how many times a template is used inside another."
    )
  })

  test('accepts one within the bound', () => {
    expect(expansionRefusalOf('small', [{ name: 'go', $ref: 'l0' }], levels(3))).toBeUndefined()
  })
})
