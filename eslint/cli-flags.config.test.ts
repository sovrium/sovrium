/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import { parser } from 'typescript-eslint'
import { RAW_ARGV_ALLOWANCES } from './cli-flags.config'
import noRawArgvRead from './rules/no-raw-argv-read'

const linter = new Linter({ configType: 'flat' })

const rawReadsIn = (file: string): number =>
  linter
    .verify(
      readFileSync(file, 'utf8'),
      [
        {
          files: ['**/*.ts'],
          plugins: { sovrium: { rules: { 'no-raw-argv-read': noRawArgvRead } } },
          languageOptions: { parser, ecmaVersion: 2022, sourceType: 'module' },
          rules: { 'sovrium/no-raw-argv-read': 'error' },
        },
      ] as unknown as Linter.Config[],
      file
    )
    .filter((message) => message.ruleId === 'sovrium/no-raw-argv-read').length

const filesOf = (glob: string): readonly string[] => [...new Bun.Glob(glob).scanSync('.')]

describe('sovrium/no-raw-argv-read allowances', () => {
  test('every allowance is a distinct glob with a dated reason', () => {
    const globs = RAW_ARGV_ALLOWANCES.map((allowance) => allowance.glob)
    expect(new Set(globs).size).toBe(globs.length)
    expect(
      RAW_ARGV_ALLOWANCES.filter((allowance) => !/^\d{4}-\d{2}-\d{2}: /.test(allowance.reason))
    ).toEqual([])
  })

  test('every allowance matches a file that still reads the raw vector', () => {
    const stale = RAW_ARGV_ALLOWANCES.filter((allowance) => {
      const files = filesOf(allowance.glob)
      return files.length === 0 || files.every((file) => rawReadsIn(file) === 0)
    }).map((allowance) => allowance.glob)
    expect(stale).toEqual([])
  })
})
