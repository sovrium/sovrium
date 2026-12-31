/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { mapPrograms, programPropOf, unfixedPartOf } from './program-props-service'

const code = (source: unknown) => ({
  name: 'label',
  type: 'code',
  operator: 'runTypescript',
  props: { code: source, inputData: { code: 'a value named code' } },
})
const command = (text: string) => ({
  name: 'store',
  type: 'ssh',
  operator: 'command',
  props: { command: text, args: ['one'] },
})

const shout = (program: unknown) => String(program).toUpperCase()
const nested = (one: object) => ({
  type: 'loop',
  operator: 'each',
  props: {
    items: '{{trigger.data.rows}}',
    actions: [{ type: 'path', props: { paths: [{ name: 'a', actions: [one] }] } }],
  },
})

describe('programPropOf', () => {
  test('names the prop and what reads it, for a step that holds a program only', () => {
    expect(programPropOf('code', 'runTypescript')).toEqual({ prop: 'code', kind: 'source' })
    expect(programPropOf('ssh', 'command')).toEqual({ prop: 'command', kind: 'command' })
    expect(programPropOf('http', 'request')).toBeUndefined()
    expect(programPropOf(undefined, undefined)).toBeUndefined()
  })
})

describe('mapPrograms', () => {
  test('maps the program and leaves every other prop', () => {
    expect(mapPrograms(code('return 1'), shout)).toEqual(code('RETURN 1'))
    expect(mapPrograms(command('ls'), shout)).toEqual(command('LS'))
    const mail = { type: 'email', operator: 'send', props: { command: 'ls', code: 'x' } }
    expect(mapPrograms(mail, shout)).toEqual(mail)
  })

  test('reaches the steps of a loop and of a branch, at any depth', () => {
    expect(mapPrograms(nested(code('return 1')), shout)).toEqual(nested(code('RETURN 1')))
  })

  test('leaves a step without props, without a program, or running a named action', () => {
    const steps = [
      { type: 'code', operator: 'runTypescript' },
      { type: 'code', operator: 'runTypescript', props: { inputData: {} } },
      { name: 'go', $ref: 'label', $vars: { code: 'x' } },
      { type: 'path', props: {} },
      { type: 'loop', props: { items: [] } },
    ]
    expect(steps.map((step) => mapPrograms(step, shout))).toEqual(steps)
  })
})

describe('unfixedPartOf', () => {
  test('names what a command fixed in the config may not hold', () => {
    expect(unfixedPartOf('store {{trigger.data.x}}')).toBe('template')
    expect(unfixedPartOf('store $env.TOKEN')).toBe('environment')
    expect(unfixedPartOf('store {{$env.TOKEN}}')).toBe('environment')
    expect(unfixedPartOf('store\nls')).toBe('control character')
  })

  test('accepts the shell variables of the host', () => {
    expect(unfixedPartOf('/opt/store.sh "$HOME" ${USER}')).toBeUndefined()
  })
})
