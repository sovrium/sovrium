/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { USAGE, parseEvalArgs, unknownArgument, wantsHelp } from './eval-args'
import { DEFAULT_DESIGN_TARGET } from './eval-providers'
import { TOOLS_MODES } from './eval-tools'

describe('parseEvalArgs', () => {
  test('defaults: the design target, every scenario, no spend, cache on', () => {
    expect(parseEvalArgs([], {})).toEqual({
      models: [DEFAULT_DESIGN_TARGET],
      scenarios: [],
      maxUsd: 0,
      price: undefined,
      useCache: true,
      updateBaseline: false,
      context: 'core-skill',
      tools: 'all',
      settings: { numCtx: 16_384, think: false, temperature: 0.1 },
      limits: { requestTimeoutMs: 180_000, maxActions: undefined },
      repeat: 1,
      remind: undefined,
      loadThreshold: 28,
    })
  })

  test('reads the model settings, the limits and the repeat count', () => {
    const args = parseEvalArgs(
      [
        '--num-ctx',
        '32768',
        '--think=on',
        '--temperature',
        '0',
        '--request-timeout',
        '600',
        '--max-actions=6',
        '--repeat',
        '3',
      ],
      {}
    )
    expect(
      'error' in args ? args : { settings: args.settings, limits: args.limits, repeat: args.repeat }
    ).toEqual({
      settings: { numCtx: 32_768, think: true, temperature: 0 },
      limits: { requestTimeoutMs: 600_000, maxActions: 6 },
      repeat: 3,
    })
  })

  test('refuses to run in CI, whatever the flags', () => {
    expect(parseEvalArgs(['--models', 'fake'], { CI: 'true' })).toEqual({
      error: expect.stringContaining('never runs in CI'),
    })
    expect('error' in parseEvalArgs([], { CI: 'false' })).toBe(false)
  })

  test('reads lists, a ceiling and a price, in both flag spellings', () => {
    const args = parseEvalArgs(
      [
        '--models=fake,ollama:qwen2.5:7b',
        '--scenarios',
        'add-field',
        '--max-usd',
        '2.5',
        '--price=0.1,0.4',
        '--no-cache',
        '--update-baseline',
        '--context',
        'minimal',
        '--tools=operations',
      ],
      {}
    )
    expect(args).toEqual({
      models: ['fake', 'ollama:qwen2.5:7b'],
      scenarios: ['add-field'],
      maxUsd: 2.5,
      price: [0.1, 0.4],
      useCache: false,
      updateBaseline: true,
      context: 'minimal',
      tools: 'operations',
      settings: { numCtx: 16_384, think: false, temperature: 0.1 },
      limits: { requestTimeoutMs: 180_000, maxActions: undefined },
      repeat: 1,
      remind: undefined,
      loadThreshold: 28,
    })
  })

  test.each([
    [['--max-usd', '-1'], '--max-usd'],
    [['--max-usd', 'lots'], '--max-usd'],
    [['--price', '0.1'], '--price'],
    [['--context', 'everything'], '--context'],
    [['--tools', 'some'], '--tools'],
    [['--num-ctx', '1000'], '--num-ctx'],
    [['--num-ctx', '16k'], '--num-ctx'],
    [['--think', 'yes'], '--think'],
    [['--temperature', '3'], '--temperature'],
    [['--request-timeout', '0'], '--request-timeout'],
    [['--max-actions', '2.5'], '--max-actions'],
    [['--repeat', '0'], '--repeat'],
    [['--repeat', '21'], '--repeat'],
  ])('refuses %p', (argv, flag) => {
    const parsed = parseEvalArgs(argv, {})
    expect('error' in parsed ? parsed.error : '').toContain(flag)
  })
})

describe('the command line refuses what it does not know', () => {
  test('--help and -h ask for the usage, which names every tools mode', () => {
    expect(wantsHelp(['--models', 'fake', '--help'])).toBe(true)
    expect(wantsHelp(['-h'])).toBe(true)
    expect(wantsHelp(['--models', 'fake'])).toBe(false)
    for (const mode of TOOLS_MODES) expect(USAGE).toContain(mode)
  })

  test('an unknown word is refused, never run under the defaults', () => {
    expect(
      unknownArgument(['--models', 'fake', '--tools=operations', '--no-cache'])
    ).toBeUndefined()
    expect(unknownArgument(['--tools', 'operations', '--modles', 'fake'])).toBe('--modles')
    expect(unknownArgument(['fake'])).toBe('fake')
    expect(parseEvalArgs(['--verbose'], {})).toEqual({ error: '"--verbose" is not an option' })
  })

  test('every tools mode is accepted, and the several-apps modes by their explicit names', () => {
    for (const mode of TOOLS_MODES)
      expect(parseEvalArgs(['--tools', mode], {})).toMatchObject({ tools: mode })
    expect(TOOLS_MODES).toContain('several-apps-one')
    expect(TOOLS_MODES).toContain('several-apps-two')
  })
})
