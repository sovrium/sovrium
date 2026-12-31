/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderDocumentTemplate } from '@/infrastructure/templates/document-template-engine'
import {
  isTemplateHelper,
  renderTemplate,
  renderTemplateFor,
} from '@/infrastructure/templates/template-engine'
import { fillNamedAction } from './named-action'
import type { RuntimeActionTemplate } from './run/types'

const envLookup = { TOKEN: 'pk-1', QUOTED: "it's" }

/** The production engine: a call is filled in by the template pass a run uses. */
const templates = {
  render: renderTemplate,
  renderFor: renderTemplateFor,
  renderDocument: renderDocumentTemplate,
  isHelper: isTemplateHelper,
}

const call = (
  template: RuntimeActionTemplate,
  passed: Readonly<Record<string, unknown>>,
  kept: readonly string[] = []
) => fillNamedAction(template, { envLookup, passed, context: {}, templates, kept })

/** The source of a named code action once filled in, or why it does not run. */
const sourceOf = (
  code: string,
  passed: Readonly<Record<string, unknown>>,
  variables: Readonly<Record<string, unknown>> = {}
) => {
  const action = { type: 'code', operator: 'runTypescript', props: { code } }
  const { rendered } = call({ name: 'make-label', variables, action }, passed)
  return rendered.refusal ?? rendered.props['code']
}

describe('a named code action filled in', () => {
  test('writes a default as the piece of code it is', () => {
    const variables = { op: '+', body: 'a => a * 2', quote: "'" }
    expect(sourceOf('return 1 $op 2', {}, variables)).toBe('return 1 + 2')
    expect(sourceOf('return [1].map($body)', {}, variables)).toBe('return [1].map(a => a * 2)')
    expect(sourceOf("f(1 $op 2, '$label')", { label: 'Oak' }, variables)).toBe(
      "f(1 + 2, '\\x4fak')"
    )
  })

  test('but the same text passed by the caller is a value', () => {
    expect(sourceOf('f(1 $op 2)', { op: '+' }, { op: '+' })).toContain('between quotes')
  })

  test('writes $env.NAME as the configuration has it, in the source and in a default', () => {
    expect(sourceOf("f('$env.TOKEN', '$key')", {}, { key: '$env.TOKEN' })).toBe("f('pk-1', 'pk-1')")
    expect(sourceOf("f('$label')", { label: '$env.TOKEN' })).toBe("f('\\x24env\\x2eTOKEN')")
  })

  test('reads where a variable stands once the configuration is written in the source', () => {
    // The default closes the quotes the variable seemed to stand in.
    expect(sourceOf("f('$open$label')", { label: 'x' }, { open: "', " })).toContain('did not run')
    expect(sourceOf("f('$env.QUOTED $label')", { label: 'x' })).toContain('did not run')
  })

  test('writes only the names its source holds', () => {
    expect(sourceOf('f($other, $5)', { label: 'x', f: 'y', '5': 'z', __proto__: 'w' })).toBe(
      'f($other, $5)'
    )
    expect(sourceOf('f($toString)', {})).toBe('f($toString)')
  })

  test('refuses a text outside quotes, naming the action and the variable alone', () => {
    const refusal = sourceOf('const secretPlan = $copies + 1', { copies: 'spare' })
    expect(refusal).toContain('"make-label"')
    expect(refusal).toContain('$copies')
    expect(refusal).toContain('between quotes')
    expect(refusal).toContain('inputData')
    expect(refusal).not.toContain('secretPlan')
    expect(refusal).not.toContain('spare')
  })

  test('fills its inputData with any value, or leaves it to its handler', () => {
    const action = {
      type: 'code',
      operator: 'runTypescript',
      props: { code: 'return context.inputData', inputData: { label: '$label' } },
    }
    const passed = { label: "{{x}} Oak' + 'Pine" }
    const template = { name: 'make-label', action }
    expect(call(template, passed).rendered).toEqual({
      props: { code: 'return context.inputData', inputData: { label: "{{x}} Oak' + 'Pine" } },
    })
    const kept = call(template, passed, ['inputData'])
    expect(kept.rendered.props['inputData']).toEqual({ label: '{{$vars.label}}' })
    expect(kept.vars).toEqual(passed)
  })

  test('refuses what a caller passes for a variable a command reads, whatever it holds', () => {
    const template = {
      name: 'store-by-region',
      variables: { region: 'nord', number: 'none' },
      action: {
        type: 'ssh',
        operator: 'command',
        props: { command: '/opt/store.sh $region $HOME/index', args: ['$number'] },
      },
    }
    expect(call(template, { number: 'INV 12' }).rendered).toEqual({
      props: { command: '/opt/store.sh nord $HOME/index', args: ['INV 12'] },
    })
    expect(call(template, { region: 'sud' }).rendered.refusal).toBe(
      "The action 'store-by-region' reads 'region' in its command, so code cannot pass it. Pass it in args or stdin."
    )
  })

  test("tells the configuration's own words from what the caller passed", () => {
    const template = {
      name: 'store',
      variables: { mode: '-q', number: 'none' },
      action: {
        type: 'ssh',
        operator: 'command',
        props: { command: 'store', args: ['$mode', '$number'] },
      },
    }
    const { action } = call(template, { number: '--all' })
    expect(action['$configuredProps']).toMatchObject({ args: ['-q', '{{$vars.number}}'] })
    expect(action['props']).toMatchObject({ args: ['-q', '--all'] })
  })
})
