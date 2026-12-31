/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { codeStub } from '@/domain/models/import/flow/code-stub-service'
import { validateStepPrograms } from './program-props-validation'

const write = (source: string, name = 'writeLabel') => ({
  name,
  type: 'code',
  operator: 'runTypescript',
  props: { code: source },
})
const inLoop = (...actions: readonly object[]) => ({
  name: 'each',
  type: 'loop',
  operator: 'each',
  props: { items: '{{trigger.data.rows}}', actions },
})
const inBranch = (...actions: readonly object[]) => ({
  name: 'choose',
  type: 'path',
  operator: 'branch',
  props: { paths: [{ name: 'a', actions }] },
})
const app = (actions: readonly object[], templates: readonly object[] = []) => ({
  name: 'crates',
  automations: [{ name: 'print-crates', actions }],
  actions: templates,
})

const store = {
  name: 'store-by-region',
  variables: { region: 'nord', number: 'none' },
  action: {
    name: 'store',
    type: 'ssh',
    operator: 'command',
    props: { command: '/opt/store.sh $region "$HOME"', args: ['$number'] },
  },
}
const archive = ($vars: Readonly<Record<string, unknown>>) =>
  validateStepPrograms({
    automations: [
      { name: 'archive-invoice', actions: [{ name: 'archive', $ref: 'store-by-region', $vars }] },
    ],
    actions: [store],
  })

describe('validateStepPrograms: a source', () => {
  test('is refused in a loop or a branch when it names a value of the run', () => {
    const refusal =
      "Step 'writeLabel' of automation 'print-crates' names {{loop.item}} in its code. Pass it in inputData, and read context.inputData in the code."
    const step = write("return '{{loop.item}}'")
    expect(validateStepPrograms(app([inLoop(step)]))).toEqual([refusal])
    expect(validateStepPrograms(app([inBranch(step)]))).toEqual([refusal])
  })

  test('is refused in a named action nothing runs', () => {
    const template = { name: 'write-crate', action: inLoop(write("return '{{loop.item}}'")) }
    expect(validateStepPrograms(app([], [template]))).toEqual([
      "Step 'writeLabel' of action 'write-crate' names {{loop.item}} in its code. Pass it in inputData, and read context.inputData in the code.",
    ])
  })

  test('is judged where the named action runs: refused in a loop, plain text at the top level', () => {
    const template = { name: 'write-crate', action: write("return '{{trigger.data.x}}'") }
    const run = { name: 'one', $ref: 'write-crate' }
    expect(validateStepPrograms(app([run], [template]))).toEqual([])
    expect(validateStepPrograms(app([inLoop(run)], [template]))).toEqual([
      "Step 'one' of automation 'print-crates' (reached through template 'write-crate') names {{trigger.data.x}} in its code. Pass it in inputData, and read context.inputData in the code.",
    ])
  })

  test('is accepted when only a variable reads the run, and without braces', () => {
    const template = {
      name: 'write-crate',
      variables: { label: '' },
      action: write("return '$label'"),
    }
    const run = { name: 'one', $ref: 'write-crate', $vars: { label: '{{loop.item}}' } }
    expect(validateStepPrograms(app([inLoop(run)], [template]))).toEqual([])
    expect(validateStepPrograms(app([inLoop(write('return { a: { b: 1 } }'))]))).toEqual([])
  })
})

/** What is said of `source` in a loop, then in a branch. */
const saidOf = (source: string) =>
  [inLoop, inBranch].map((within) => validateStepPrograms(app([within(write(source))])))
const accepted = [[], []]
const refused = (reference: string) => {
  const refusal = `Step 'writeLabel' of automation 'print-crates' names ${reference} in its code. Pass it in inputData, and read context.inputData in the code.`
  return [[refusal], [refusal]]
}

describe('validateStepPrograms: the comments of a nested source', () => {
  const stub = codeStub('rebuild the step', '{\n  "text": "{{6.value}}"\n}')

  test('are not read at the top: the stub an import writes, and the code written under it', () => {
    expect(stub).toContain('{{6.value}}')
    expect(saidOf(stub)).toEqual(accepted)
    expect(saidOf(stub.replace('return {}', 'return { text: 1 }'))).toEqual(accepted)
    expect(saidOf('\r\n \t// {{a}}\r\n\r\n// {{b}}\r\nreturn 1')).toEqual(accepted)
    expect(saidOf('// {{a}}')).toEqual(accepted)
  })

  test('do not hide what the code under them names', () => {
    expect(saidOf("// {{a}}\nreturn '{{b}}'")).toEqual(refused('{{b}}'))
    expect(saidOf(stub.replace('return {}', "return '{{b}}'"))).toEqual(refused('{{b}}'))
    expect(saidOf('// {{a}}\nreturn `{{\n  b\n}}`')).toEqual(refused('{{\n  b\n}}'))
  })

  test('are read after a line of code, where a line may stand inside a template literal', () => {
    expect(saidOf('const x = 1\n// {{a}}')).toEqual(refused('{{a}}'))
    expect(saidOf('return `\n// {{a}}\n`')).toEqual(refused('{{a}}'))
  })

  test('are read beside code, and between /* and */', () => {
    expect(saidOf('x // {{a}}')).toEqual(refused('{{a}}'))
    expect(saidOf('/* {{a}} */ return 1')).toEqual(refused('{{a}}'))
    expect(saidOf('// note\n/*\n// {{a}}\n*/ return 1')).toEqual(refused('{{a}}'))
    expect(saidOf('return 1 /* {{a}} */')).toEqual(refused('{{a}}'))
  })

  test.each(['\r', '\u2028', '\u2029'])('where a comment line ends (%j)', (end) => {
    expect(saidOf(`// note${end}return '{{a}}'`)).toEqual(refused('{{a}}'))
  })
})

const told = (filler: string, advice = 'pass the value in args or stdin') => [
  `Step 'archive' of automation 'archive-invoice' fills the variable 'region' of the action 'store-by-region' ${filler}, and its command reads $region. An ssh command is fixed in the config: ${advice}.`,
]

describe('validateStepPrograms: a command', () => {
  test('takes the words of the configuration, and any value in its arguments', () => {
    expect(archive({ region: 'sud', number: '{{trigger.data.number}}' })).toEqual([])
    expect(archive({})).toEqual([])
  })

  test('is refused when the run, or a control character, fills a variable it reads', () => {
    expect(archive({ region: '{{trigger.data.region}}' })).toEqual(told('from the run'))
    expect(archive({ region: 'sud\nls' })).toEqual(told('with a control character'))
  })

  test('is not sent to args or stdin when the environment fills it: they refuse it too', () => {
    const refusal = told(
      'from $env.ARCHIVE_TOKEN',
      'write the word in the config, or keep the value on the host'
    )
    expect(archive({ region: '$env.ARCHIVE_TOKEN' })).toEqual(refusal)
    expect(archive({ region: '{{$env.ARCHIVE_TOKEN}}' })).toEqual(refusal)
    expect(archive({ region: '{{trigger.data.region}}-$env.ARCHIVE_TOKEN' })).toEqual(refusal)
  })
})

test('a config that holds no step is accepted', () => {
  expect(validateStepPrograms(undefined)).toEqual([])
  expect(validateStepPrograms({ name: 'empty' })).toEqual([])
})
