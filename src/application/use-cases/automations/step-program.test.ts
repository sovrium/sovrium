/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { mapStringsDeep } from '@/domain/kernel/config-parsing/map-strings-deep'
import { renderDocumentTemplate } from '@/infrastructure/templates/document-template-engine'
import {
  isTemplateHelper,
  renderTemplate,
  renderTemplateFor,
} from '@/infrastructure/templates/template-engine'
import {
  calledScope,
  holdPrograms,
  isHeldProgram,
  referencedScope,
  showPrograms,
  writeStepProgram,
  type ProgramScope,
} from './step-program'

const templates = {
  render: renderTemplate,
  renderFor: renderTemplateFor,
  renderDocument: renderDocumentTemplate,
  isHelper: isTemplateHelper,
}
const HOSTILE = "Oak' + 'Pine\n{{trigger.data.other}} $env.TOKEN"
const context = {
  $env: { TOKEN: 'pk-1' },
  trigger: { data: { client: HOSTILE, count: 3, other: 'other' } },
}

const code = (source: string) => ({
  type: 'code',
  operator: 'runTypescript',
  props: { code: source as unknown, inputData: { a: '{{trigger.data.client}}' } },
})
const command = (text: string) => ({
  type: 'ssh',
  operator: 'command',
  props: { command: text as unknown, args: ['$number'] },
})

const write = (step: ReturnType<typeof code> | ReturnType<typeof command>, scope?: ProgramScope) =>
  writeStepProgram(holdPrograms(step, scope), { context, templates })

describe('holdPrograms and showPrograms', () => {
  test('a program set apart is a value to the passes that rewrite texts', () => {
    const step = holdPrograms(code('return $x'), referencedScope('a', { x: '1' }))
    const rewritten = mapStringsDeep(step, () => 'rewritten') as unknown as typeof step
    expect(isHeldProgram(rewritten.props.code)).toBe(true)
    expect(rewritten.props.inputData).toEqual({ a: 'rewritten' })
  })

  test('shown, it is the text the configuration wrote, and what code passed keeps its name', () => {
    const vars = { x: 'one', y: '{{trigger.data.count}}' }
    const byStep = holdPrograms(code('$x $y $HOME'), referencedScope('a', vars))
    expect(showPrograms(byStep).props.code).toBe('one {{trigger.data.count}} $HOME')
    const byCall = holdPrograms(code('$x $y'), calledScope('a', { x: 'one' }, { y: 'secret' }))
    expect(showPrograms(byCall).props.code).toBe('one $y')
    expect(JSON.stringify(byCall)).not.toContain('secret')
  })

  test('one already set apart keeps the variables it was found with', () => {
    const inner = holdPrograms(code("return '$x'"), referencedScope('inner', { x: 'inner' }))
    const outer = holdPrograms(inner, referencedScope('outer', { x: 'outer' }))
    expect(write(outer as ReturnType<typeof code>)?.value).toBe("return 'inner'")
  })
})

describe('writeStepProgram: a source', () => {
  test('takes what the run holds as a value, never read again', () => {
    const scope = referencedScope('label', { client: '{{trigger.data.client}}' })
    const outcome = write(code("return '$client'"), scope)
    expect(outcome?.refusal).toBeUndefined()
    expect(new Function(outcome?.value ?? '')()).toBe(HOSTILE)
  })

  test('takes the words of the configuration as written, the environment included', () => {
    const scope = referencedScope('label', { sum: '1 + 2', key: "'$env.TOKEN'" })
    expect(write(code('return [$sum, $key, $other]'), scope)?.value).toBe(
      "return [1 + 2, 'pk-1', $other]"
    )
  })

  test('takes a number outside quotes, and refuses a text there', () => {
    const count = referencedScope('label', { v: '{{trigger.data.count}}' })
    expect(write(code('return $v'), count)?.value).toMatch(/^return \(?3\)?$/)
    const client = write(
      code('return $v'),
      referencedScope('label', { v: '{{trigger.data.client}}' })
    )
    expect(client?.refusal).toContain('the named action "label" did not run')
    expect(client?.refusal).toContain('between quotes')
    expect(client?.refusal).not.toContain('Pine')
    expect(client?.value).toBe('return {{trigger.data.client}}')
  })

  test('leaves braces it was written with, whoever holds the step', () => {
    expect(write(code("return '{{trigger.data.count}}'"))?.value).toBe(
      "return '{{trigger.data.count}}'"
    )
  })
})

const refusalOf = (region: string) =>
  write(command('store $region'), calledScope('store', { region }, {}))?.refusal

describe('writeStepProgram: a command', () => {
  test('takes the words of the configuration, and leaves the variables of the host', () => {
    const scope = calledScope('store', { region: 'nord' }, { number: 'INV 1' })
    expect(write(command('/opt/store.sh $region "$HOME"'), scope)).toEqual({
      key: 'command',
      value: '/opt/store.sh nord "$HOME"',
    })
  })

  test('refuses what code passed, whatever it holds, without saying it', () => {
    const scope = calledScope('store-by-region', { region: 'nord' }, { region: 'sud' })
    expect(write(command('store $region'), scope)).toEqual({
      key: 'command',
      value: 'store $region',
      refusal:
        "The action 'store-by-region' reads 'region' in its command, so code cannot pass it. Pass it in args or stdin.",
    })
  })

  test('refuses words that are not fixed', () => {
    expect(refusalOf('$env.TOKEN')).toBe(
      'An ssh command is fixed in the config, and this one holds an environment: write the word in the config, or keep the value on the host.'
    )
    expect(refusalOf('{{trigger.data.client}}')).toContain(
      'holds a template: pass what changes in args or stdin.'
    )
    expect(refusalOf('a\nb')).toContain('holds a control character')
  })
})

test('a step that holds no program has none to write', () => {
  const step = { type: 'http', operator: 'request', props: { url: 'https://example.com' } }
  expect(writeStepProgram(step, { context, templates })).toBeUndefined()
  expect(
    writeStepProgram({ ...code(''), props: { inputData: {} } }, { context, templates })
  ).toBeUndefined()
})
