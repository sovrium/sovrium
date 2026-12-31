/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  CONFIG_PATH,
  GITLEAKS_VERSION,
  parseArgs,
  plantedFiles,
  plantingFaults,
  printed,
  readReport,
} from './check-secret-scan'

const ROOT = join(import.meta.dir, '..', '..')

interface Allowlist {
  readonly description?: string
  readonly targetRules?: readonly string[]
  readonly condition?: string
  readonly paths?: readonly string[]
  readonly regexes?: readonly string[]
}

const config = Bun.TOML.parse(readFileSync(join(ROOT, CONFIG_PATH), 'utf8')) as {
  readonly extend: { readonly useDefault?: boolean; readonly disabledRules?: readonly string[] }
  readonly allowlists: readonly Allowlist[]
}

/** A path row is one file, written out: anchored, with only its dots escaped. */
const asFile = (pattern: string): string | undefined =>
  /^\^[\w./\\-]+\$$/.test(pattern) && !/(?<!\\)\./.test(pattern)
    ? pattern.slice(1, -1).replaceAll('\\.', '.')
    : undefined

describe('the configuration', () => {
  test('keeps every default rule', () => {
    expect(config.extend.useDefault).toBe(true)
    expect(config.extend.disabledRules).toBeUndefined()
  })

  test('gives each exception a reason, its rules and anchored values', () => {
    config.allowlists.forEach((entry) => {
      expect(entry.description ?? '').not.toBe('')
      expect(entry.targetRules ?? []).not.toEqual([])
      expect(entry.regexes ?? []).not.toEqual([])
      entry.regexes?.forEach((regex) => expect(regex).toEndWith('$'))
    })
  })

  test('accepts a value everywhere for generic-api-key only', () => {
    config.allowlists
      .filter((entry) => entry.paths === undefined)
      .forEach((entry) => {
        expect(entry.targetRules).toEqual(['generic-api-key'])
        entry.regexes?.forEach((regex) => expect(regex).toStartWith('^'))
      })
  })

  test('names files that exist, never a folder, and asks for the value too', () => {
    const rows = config.allowlists.filter((entry) => entry.paths !== undefined)
    expect(rows.length).toBeGreaterThan(5)
    rows.forEach((entry) => {
      expect(entry.condition).toBe('AND')
      entry.paths?.forEach((pattern) => {
        const file = asFile(pattern)
        expect({ pattern, exists: file !== undefined && existsSync(join(ROOT, file)) }).toEqual({
          pattern,
          exists: true,
        })
      })
    })
  })

  test('accepts no issued key by its shape', () => {
    const shapes = config.allowlists
      .filter((entry) => entry.paths === undefined)
      .flatMap((entry) => (entry.regexes ?? []).map((regex) => new RegExp(regex)))
    const accepted = Array.from({ length: 4000 }, (_, index) => {
      const hash = createHash('sha512').update(`shape ${index}`)
      const hex = hash.copy().digest('hex')
      const mixed = hash.digest('base64').replace(/[^0-9A-Za-z]/g, '')
      return [hex.slice(0, 32), hex.slice(0, 64), mixed.slice(0, 24), mixed.slice(0, 40)]
    })
      .flat()
      .flatMap((key) => [key, `acme_live_${key}`, `sk-${key}`])
      .filter((key) => shapes.some((shape) => shape.test(key)))
    expect(accepted).toEqual([])
  })

  test('is read by the version CI installs', () => {
    const workflow = readFileSync(join(ROOT, '.github/workflows/guards.yml'), 'utf8')
    expect(workflow).toContain(`VERSION: ${GITLEAKS_VERSION}\n`)
  })
})

describe('the planted keys', () => {
  const planted = plantedFiles()
  const found = planted.flatMap(({ file, rules }) =>
    rules.map((rule, index) => ({ file, line: index + 1, rule, commit: '' }))
  )

  test('sit in a file the configuration accepts values in', () => {
    const paths = config.allowlists.flatMap((entry) => entry.paths ?? []).map(asFile)
    expect(paths).toContain(planted[0]?.file)
  })

  test('prove the scanner when each is reported and the accepted values are not', () => {
    expect(plantingFaults(planted, found)).toEqual([])
  })

  test('refuse a scanner that misses one', () => {
    expect(plantingFaults(planted, found.slice(1))).toEqual([
      'the key planted in specs/tables/permissions/write-only-fields.spec.ts was not reported by generic-api-key',
    ])
    expect(plantingFaults(planted, [])).toHaveLength(found.length)
  })

  test('refuse a configuration that lost an accepted shape', () => {
    const extra = { file: 'specs/accepted.spec.ts', line: 1, rule: 'generic-api-key', commit: '' }
    expect(plantingFaults(planted, [...found, extra])).toEqual([
      'generic-api-key reported a value of specs/accepted.spec.ts the configuration accepts',
    ])
  })
})

describe('the report', () => {
  test('is read without its values, in file order', () => {
    const row = { StartLine: 3, RuleID: 'jwt', Match: 'the value', Secret: 'the value' }
    const findings = readReport(
      JSON.stringify([
        { ...row, File: 'b.ts', Commit: '' },
        { ...row, File: 'a.ts', Commit: '0123456789abcdef' },
      ])
    )
    expect(findings.map(printed)).toEqual(['a.ts:3 — jwt (commit 0123456789)', 'b.ts:3 — jwt'])
    expect(JSON.stringify(findings)).not.toContain('the value')
  })
})

describe('the arguments', () => {
  test('default to the tracked files of this repository', () => {
    expect(parseArgs([], '/here')).toEqual({ root: '/here' })
  })

  test('take another checkout and a range', () => {
    expect(parseArgs(['--root', '/there', '--commits', 'a..b'], '/here')).toEqual({
      root: '/there',
      commits: 'a..b',
    })
  })

  test('refuse anything else', () => {
    expect(() => parseArgs(['--commit', 'a..b'])).toThrow('usage')
    expect(() => parseArgs(['--commits'])).toThrow('usage')
    expect(() => parseArgs(['--commits', ''])).toThrow('usage')
  })
})
