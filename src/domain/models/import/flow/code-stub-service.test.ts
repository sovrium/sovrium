/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { codeStub } from './code-stub-service'

describe('codeStub', () => {
  test('comments every original line and declares execute', () => {
    const code = codeStub('rewrite it', 'a\nb')
    expect(code).toContain('// a\n// b')
    expect(code).toContain('async function execute(context: CodeContext)')
  })

  test('writes the header and the original as comment lines, whatever ends a line', () => {
    const text = 'a\nb\rc\r\nd\u2028e\u2029f $env.CRM_KEY'
    expect(codeStub(text, text).split('\n')).toEqual([
      '// TODO: a',
      '// b',
      '// c',
      '// d',
      '// e',
      '// f $env .CRM_KEY',
      '// The original is kept below as comments; it is never run. Rewrite it in TypeScript,',
      '// then switch the automation on.',
      '//',
      '// a',
      '// b',
      '// c',
      '// d',
      '// e',
      '// f $env .CRM_KEY',
      'async function execute(context: CodeContext) {',
      '  return {}',
      '}',
    ])
  })
})
