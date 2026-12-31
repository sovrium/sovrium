/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseFenceInfo, resolveDefaultCodeFrame } from './code-frame-defaults'

describe('resolveDefaultCodeFrame', () => {
  test('names a YAML block after the config file a reader pastes it into', () => {
    expect(resolveDefaultCodeFrame('yaml')).toEqual({ frame: 'file', label: 'app.yaml' })
    expect(resolveDefaultCodeFrame('yml')).toEqual({ frame: 'file', label: 'app.yaml' })
  })

  test('names TypeScript and JavaScript blocks after their entry points', () => {
    expect(resolveDefaultCodeFrame('typescript')).toEqual({ frame: 'file', label: 'app.ts' })
    expect(resolveDefaultCodeFrame('ts')).toEqual({ frame: 'file', label: 'app.ts' })
    expect(resolveDefaultCodeFrame('javascript')).toEqual({ frame: 'file', label: 'app.js' })
  })

  test('marks shell languages as a terminal session rather than a file to save', () => {
    expect(resolveDefaultCodeFrame('bash')).toEqual({ frame: 'terminal', label: 'terminal' })
    expect(resolveDefaultCodeFrame('sh')).toEqual({ frame: 'terminal', label: 'terminal' })
    expect(resolveDefaultCodeFrame('console')).toEqual({ frame: 'terminal', label: 'terminal' })
    expect(resolveDefaultCodeFrame('powershell')).toEqual({ frame: 'terminal', label: 'terminal' })
  })

  test('is case- and whitespace-insensitive on the language tag', () => {
    expect(resolveDefaultCodeFrame('  YAML ')).toEqual({ frame: 'file', label: 'app.yaml' })
    expect(resolveDefaultCodeFrame('Bash')).toEqual({ frame: 'terminal', label: 'terminal' })
  })

  test('never returns an empty label — a blank header bar reads as a rendering bug', () => {
    expect(resolveDefaultCodeFrame(undefined)).toEqual({ frame: 'file', label: 'code' })
    expect(resolveDefaultCodeFrame('')).toEqual({ frame: 'file', label: 'code' })
    expect(resolveDefaultCodeFrame('some-language-nobody-mapped')).toEqual({
      frame: 'file',
      label: 'code',
    })
  })
})

describe('parseFenceInfo', () => {
  test('takes the first word as the language and lowercases it', () => {
    expect(parseFenceInfo('TypeScript')).toEqual({ lang: 'typescript', meta: '' })
    expect(parseFenceInfo('  yaml  ')).toEqual({ lang: 'yaml', meta: '' })
  })

  test('reports an empty language for a tagless fence', () => {
    expect(parseFenceInfo('')).toEqual({ lang: '', meta: '' })
    expect(parseFenceInfo('   ')).toEqual({ lang: '', meta: '' })
  })

  test('keeps everything after the language tag as meta', () => {
    expect(parseFenceInfo('ts {1,5-7} highlight')).toEqual({
      lang: 'ts',
      meta: '{1,5-7} highlight',
    })
  })

  test('reads an explicit title, which overrides the language-derived default', () => {
    expect(parseFenceInfo('yaml title=partial.yaml').title).toBe('partial.yaml')
    expect(parseFenceInfo('yaml filename=partial.yaml').title).toBe('partial.yaml')
  })

  test('accepts a quoted title so a filename may contain spaces', () => {
    expect(parseFenceInfo('yaml title="my config.yaml"').title).toBe('my config.yaml')
    expect(parseFenceInfo("yaml title='my config.yaml'").title).toBe('my config.yaml')
  })

  test('leaves the title unset when the author wrote none, or wrote an empty one', () => {
    expect(parseFenceInfo('yaml').title).toBeUndefined()
    expect(parseFenceInfo('yaml {1,2}').title).toBeUndefined()
    expect(parseFenceInfo('yaml title=""').title).toBeUndefined()
  })
})
