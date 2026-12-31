/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  acceptedQualityFlags,
  renderQualityUsage,
  unknownQualityFlags,
  wantsQualityHelp,
} from './quality-cli'

const accepted = acceptedQualityFlags(['--skip-knip'], ['--skip-layout'])

describe('wantsQualityHelp', () => {
  test('recognises both spellings anywhere on the line', () => {
    expect(wantsQualityHelp(['--help'])).toBe(true)
    expect(wantsQualityHelp(['--skip-knip', '-h'])).toBe(true)
    expect(wantsQualityHelp(['--skip-knip'])).toBe(false)
  })
})

describe('unknownQualityFlags', () => {
  test('accepts step, drift and general flags', () => {
    expect(
      unknownQualityFlags(
        ['--skip-knip', '--skip-layout', '--wait', '--no-cache', '--skip-e2e', '--skip-coverage'],
        accepted
      )
    ).toEqual([])
  })

  test('rejects a misspelt skip flag instead of silently running the gate', () => {
    expect(unknownQualityFlags(['--skip-kinp', '--bogus'], accepted)).toEqual([
      '--skip-kinp',
      '--bogus',
    ])
  })

  test('treats a positional file argument and a bare -- separator as non-flags', () => {
    expect(unknownQualityFlags(['src/index.ts', '--', '--skip-knip'], accepted)).toEqual([])
  })

  test('rejects an unknown single-dash flag', () => {
    expect(unknownQualityFlags(['-x'], accepted)).toEqual(['-x'])
  })
})

describe('renderQualityUsage', () => {
  const usage = renderQualityUsage(
    [
      { name: 'Format', skipFlag: '--skip-format' },
      { name: 'ESLint' },
      { name: 'Knip', skipFlag: '--skip-knip' },
    ],
    ['--skip-layout', '--skip-path-references']
  )

  test('lists every step skip flag with its step, and omits unskippable steps', () => {
    expect(usage).toContain('--skip-format')
    expect(usage).toContain('Skip Format')
    expect(usage).toContain('Skip Knip')
    expect(usage).not.toContain('Skip ESLint')
  })

  test('lists every drift skip flag and the general flags', () => {
    for (const flag of ['--skip-layout', '--skip-path-references', '--wait', '--help, -h']) {
      expect(usage).toContain(flag)
    }
  })
})
