/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ConfigRejectedError,
  configRefusalCarriedBy,
  formatConfigRejection,
  isConfigRejectedError,
} from './config-rejected'

describe('ConfigRejectedError', () => {
  test('carries the report verbatim as its message', () => {
    const report = ["  Unknown property 'tag' on component type 'text'", '    at pages[0]'].join(
      '\n'
    )
    expect(new ConfigRejectedError(report).message).toBe(report)
  })

  test('is a real Error, so an unhandled one still behaves like one', () => {
    const error = new ConfigRejectedError('nope')
    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe('ConfigRejectedError')
  })
})

describe('isConfigRejectedError', () => {
  test('accepts a refusal', () => {
    expect(isConfigRejectedError(new ConfigRejectedError('nope'))).toBe(true)
  })

  // The whole point of the type: a genuine crash must keep its stack, so the
  // guard has to say no to every other error shape.
  test('rejects a plain Error, a tagged-looking object and a non-error', () => {
    expect(isConfigRejectedError(new Error('boom'))).toBe(false)
    expect(isConfigRejectedError(new TypeError('boom'))).toBe(false)
    expect(isConfigRejectedError({ name: 'ConfigRejectedError', message: 'boom' })).toBe(false)
    expect(isConfigRejectedError('boom')).toBe(false)
    expect(isConfigRejectedError(undefined)).toBe(false)
  })
})

describe('formatConfigRejection', () => {
  test('states the consequence, then the report, then the side-effect-free check', () => {
    const output = formatConfigRejection(new ConfigRejectedError('  Unknown property'), 'started')
    const lines = output.split('\n')

    expect(lines[0]).toBe('Error: Sovrium refused this configuration — nothing was started.')
    expect(output).toContain('  Unknown property')
    expect(output).toContain('sovrium validate')
  })

  // The conventional CLI marker operators and log scrapers grep for: dropping
  // it would silently break anyone matching on it.
  test('keeps the `Error:` prefix', () => {
    expect(formatConfigRejection(new ConfigRejectedError('x'), 'started')).toContain('Error')
  })

  // This path carries every refusal, not just an unknown property: a config
  // that is not an object at all, an unresolvable foreign key. Naming a cause
  // the caller has not established would make the frame lie about the report.
  test('claims nothing about the cause', () => {
    const output = formatConfigRejection(
      new ConfigRejectedError('Expected App, actual "x"'),
      'built'
    )
    expect(output).not.toContain('property')
  })

  test('names the action so `build` does not claim nothing was started', () => {
    expect(formatConfigRejection(new ConfigRejectedError('x'), 'built')).toContain(
      'nothing was built'
    )
  })

  // A refusal prints no stack frame.
  test('never emits a stack frame', () => {
    const output = formatConfigRejection(new ConfigRejectedError('  Unknown property'), 'started')
    expect(output).not.toContain('    at ')
    expect(output).not.toContain('src/index.ts')
  })
})

describe('configRefusalCarriedBy', () => {
  test('finds a refusal itself or down its cause chain, and nothing else', () => {
    const refusal = new ConfigRejectedError("Table 'visits' was stored by the app")
    expect(configRefusalCarriedBy(refusal)).toBe(refusal)
    const wrapped = { _tag: 'SchemaInitializationError', cause: { cause: refusal } }
    expect(configRefusalCarriedBy(wrapped)).toBe(refusal)
    expect(configRefusalCarriedBy(new Error('disk full'))).toBeUndefined()
    expect(configRefusalCarriedBy(undefined)).toBeUndefined()
  })
})
