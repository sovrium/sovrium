/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  describeThrough,
  inlineStepsOf,
  stepReferenceOf,
  stepWalkerOf,
  substituteVars,
  substituteVarsInString,
  type ReachedStep,
} from './reachable-steps-service'

const command = (name: string, args: readonly string[]) => ({
  name,
  type: 'ssh',
  operator: 'command',
  props: { connection: 'host', command: '/bin/archive', args },
})

const call = (target: string) => ({
  name: 'handOver',
  type: 'automation',
  operator: 'call',
  props: { name: target },
})

/** The names, args and route of every ssh step a walk reached. */
const commandsOf = (reached: readonly ReachedStep[]) =>
  reached
    .filter(({ step }) => step['type'] === 'ssh')
    .map(({ step, through }) => ({
      name: step['name'],
      args: (step['props'] as { args: unknown }).args,
      through: through.map((owner) => `${owner.kind}:${owner.name}`),
    }))

describe('substituteVarsInString', () => {
  test('replaces known names, keeps unknown ones, empties null and undefined', () => {
    const vars = { number: 'A-42', none: null }
    expect(substituteVarsInString('$number/$unknown/$none/$5', vars)).toBe('A-42/$unknown//$5')
  })

  test('substitutes every string at any depth, keys untouched', () => {
    expect(
      substituteVars({ $number: ['$number', { deep: '$number' }], n: 3 }, { number: 'x' })
    ).toEqual({ $number: ['x', { deep: 'x' }], n: 3 })
  })
})

describe('inlineStepsOf and stepReferenceOf', () => {
  test('reads branches and loop bodies, references not followed', () => {
    const tree = [
      {
        name: 'route',
        type: 'path',
        props: { paths: [{ name: 'a', actions: [command('inBranch', [])] }] },
      },
      { name: 'each', type: 'loop', props: { actions: [{ name: 'r', $ref: 't' }] } },
    ]
    expect(inlineStepsOf(tree).map((step) => step['name'])).toEqual([
      'route',
      'a',
      'inBranch',
      'each',
      'r',
    ])
  })

  test('names the template, the automation, or every automation for a templated name', () => {
    expect(stepReferenceOf({ $ref: 't' })).toEqual({ kind: 'template', name: 't' })
    expect(stepReferenceOf(call('other'))).toEqual({ kind: 'automation', name: 'other' })
    expect(stepReferenceOf(call('{{trigger.data.target}}'))).toEqual({ kind: 'every-automation' })
    expect(stepReferenceOf(command('c', []))).toBeUndefined()
  })
})

describe('stepWalkerOf', () => {
  const archive = {
    name: 'archive',
    variables: { number: '' },
    action: command('run', ['$number']),
  }

  test('substitutes a template with its defaults overridden by the step, keeping the step name', () => {
    const automation = {
      name: 'root',
      actions: [{ name: 'archiveIt', $ref: 'archive', $vars: { number: '{{trigger.data.n}}' } }],
    }
    expect(commandsOf(stepWalkerOf({ actions: [archive] }).fromAutomation(automation))).toEqual([
      { name: 'archiveIt', args: ['{{trigger.data.n}}'], through: ['template:archive'] },
    ])
  })

  test('follows a template inside a template, the variables carrying on', () => {
    const relay = { name: 'relay', action: { $ref: 'archive' } }
    const automation = {
      name: 'root',
      actions: [{ name: 'go', $ref: 'relay', $vars: { number: 'n-1' } }],
    }
    const app = { actions: [archive, relay] }
    expect(commandsOf(stepWalkerOf(app).fromAutomation(automation))).toEqual([
      { name: 'go', args: ['n-1'], through: ['template:relay', 'template:archive'] },
    ])
  })

  test("passes a template's variables to one in its branch only through that step's $vars, as a run does", () => {
    const branching = {
      name: 'branching',
      variables: { number: 'outer' },
      action: {
        name: 'p',
        type: 'path',
        operator: 'branch',
        props: {
          paths: [
            {
              name: 'a',
              actions: [{ name: 'passed', $ref: 'archive', $vars: { number: '$number' } }],
            },
            { name: 'b', actions: [{ name: 'own', $ref: 'archive' }] },
          ],
        },
      },
    }
    const automation = { name: 'root', actions: [{ name: 'go', $ref: 'branching' }] }
    const app = { actions: [archive, branching] }
    expect(
      commandsOf(stepWalkerOf(app).fromAutomation(automation)).map((reached) => reached.args)
    ).toEqual([['outer'], [String(archive.variables.number)]])
  })

  test('follows a called automation, and every automation for a templated name', () => {
    const target = { name: 'target', actions: [command('remote', ['x'])] }
    const other = { name: 'other', actions: [command('elsewhere', ['y'])] }
    const app = { automations: [target, other] }
    const direct = stepWalkerOf(app).fromAutomation({ name: 'root', actions: [call('target')] })
    expect(commandsOf(direct)).toEqual([
      { name: 'remote', args: ['x'], through: ['automation:target'] },
    ])
    const any = stepWalkerOf(app).fromAutomation({
      name: 'root',
      actions: [call('{{trigger.data.which}}')],
    })
    expect(commandsOf(any).map((step) => step.name)).toEqual(['remote', 'elsewhere'])
  })

  test('ends a cycle of templates and of calls', () => {
    const first = { name: 'a', actions: [call('b'), command('inA', [])] }
    const app = {
      actions: [
        { name: 'ping', action: { name: 'p', $ref: 'pong' } },
        { name: 'pong', action: { name: 'q', $ref: 'ping' } },
      ],
      automations: [first, { name: 'b', actions: [call('a')] }],
    }
    const walker = stepWalkerOf(app)
    expect(walker.fromAutomation({ name: 'r', actions: [{ $ref: 'ping' }] })).toEqual([])
    expect(commandsOf(walker.fromAutomation(first)).map((s) => s.name)).toEqual(['inA'])
  })

  test('skips a name the app does not declare', () => {
    const walker = stepWalkerOf({})
    expect(
      walker.fromAutomation({ name: 'r', actions: [{ $ref: 'missing' }, call('missing')] })
    ).toHaveLength(1)
  })

  test('walks a template as a root, with its defaults or the variables given', () => {
    const walker = stepWalkerOf({ actions: [archive] })
    expect(commandsOf(walker.fromTemplate(archive))).toEqual([
      { name: 'run', args: [''], through: [] },
    ])
    expect(commandsOf(walker.fromTemplate(archive, { number: '{{number}}' }))[0]?.args).toEqual([
      '{{number}}',
    ])
  })

  test('enters a template once per set of variables', () => {
    const automation = {
      name: 'root',
      actions: [
        { name: 'one', $ref: 'archive', $vars: { number: 'fixed' } },
        { name: 'two', $ref: 'archive', $vars: { number: '{{trigger.data.n}}' } },
        { name: 'three', $ref: 'archive', $vars: { number: 'fixed' } },
      ],
    }
    const reached = stepWalkerOf({ actions: [archive] }).fromAutomation(automation)
    expect(commandsOf(reached).map((step) => step.args)).toEqual([
      ['fixed'],
      ['{{trigger.data.n}}'],
    ])
  })

  test('says whether a loop or a branch runs a step, through the template that holds it', () => {
    const plain = { name: 'plain', type: 'state', operator: 'set', props: {} }
    const loop = { name: 'loop', type: 'loop', props: { actions: [plain, { $ref: 'archive' }] } }
    const app = { actions: [archive], automations: [{ name: 'called', actions: [plain] }] }
    const reached = stepWalkerOf(app).fromAutomation({
      name: 'root',
      actions: [
        { $ref: 'archive' },
        { ...loop, props: { actions: [...loop.props.actions, call('called')] } },
      ],
    })
    expect(reached.map(({ step, nested, scope }) => [step['type'], nested, scope?.action])).toEqual(
      [
        ['ssh', false, 'archive'],
        ['loop', false, undefined],
        ['state', true, undefined],
        ['ssh', true, 'archive'],
        ['automation', true, undefined],
        ['state', false, undefined],
      ]
    )
  })

  test('gives a program as written, with the variables it may read beside it', () => {
    const template = {
      name: 'store',
      variables: { region: 'nord' },
      action: {
        type: 'ssh',
        operator: 'command',
        props: { command: 'store $region', args: ['$region'] },
      },
    }
    const [reached] = stepWalkerOf({ actions: [template] }).fromAutomation({
      name: 'root',
      actions: [{ name: 'go', $ref: 'store', $vars: { region: 'sud' } }],
    })
    expect(reached?.step['props']).toEqual({ command: 'store $region', args: ['sud'] })
    expect(reached?.scope).toEqual({ action: 'store', vars: { region: 'sud' } })
  })
})

describe('describeThrough', () => {
  test('is empty for a root step, and names each owner in order otherwise', () => {
    expect(describeThrough([])).toBe('')
    expect(
      describeThrough([
        { kind: 'automation', name: 'b' },
        { kind: 'template', name: 't' },
      ])
    ).toBe(" (reached through automation 'b', then template 't')")
  })
})
