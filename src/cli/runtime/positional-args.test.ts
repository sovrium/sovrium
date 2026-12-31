/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { extractNonFlagArgs, isConfigFile, optionalValueAt } from './positional-args'

describe('extractNonFlagArgs', () => {
  test('leaves out each flag and the value after it', () => {
    expect(extractNonFlagArgs(['seed', '--mode', 'upsert', 'app.yaml', '--json'])).toEqual([
      'seed',
      'app.yaml',
    ])
  })

  test('leaves out an optional value, before the config or after it', () => {
    for (const argv of [
      ['design-system', '--prototype', 'app', 'app.yaml'],
      ['design-system', 'app.yaml', '--prototype', 'app'],
      ['design-system', 'app.yaml', '--prototype', 'board'],
      ['--prototype', 'app', 'design-system', 'app.yaml'],
    ]) {
      expect(extractNonFlagArgs(argv), argv.join(' ')).toEqual(['design-system', 'app.yaml'])
    }
  })

  test('keeps the config, or the command, that follows a flag given no value', () => {
    for (const argv of [
      ['design-system', '--prototype', 'app.yaml'],
      ['--prototype', 'design-system', 'app.yaml'],
      ['design-system', '--prototype=app', 'app.yaml'],
    ]) {
      expect(extractNonFlagArgs(argv), argv.join(' ')).toEqual(['design-system', 'app.yaml'])
    }
  })
})

describe('optionalValueAt', () => {
  test('reads a word that is no value too, so the verb can refuse it', () => {
    expect(optionalValueAt(['design-system', '--prototype', 'board'], 1)).toBe('board')
  })

  test('reads nothing from another flag, a path, the end of the line, or for a switch', () => {
    expect(optionalValueAt(['design-system', '--prototype', '--pages'], 1)).toBeUndefined()
    expect(optionalValueAt(['design-system', '--prototype', './shop/app'], 1)).toBeUndefined()
    expect(optionalValueAt(['design-system', '--prototype'], 1)).toBeUndefined()
    expect(optionalValueAt(['design-system', '--pages', 'app'], 1)).toBeUndefined()
  })
})

describe('isConfigFile', () => {
  test('knows a config by its extension, or any path', () => {
    expect(['app.yaml', 'app.TS', './shop/app'].every(isConfigFile)).toBe(true)
    expect(isConfigFile('app')).toBe(false)
    expect(isConfigFile(undefined)).toBe(false)
  })
})
