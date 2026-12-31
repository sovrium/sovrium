/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { REPO_ROOT } from '../lib/drift/walk'
import {
  CANARIES,
  CATALOGUE_MODULE,
  LICENCES_FILE,
  catalogueFindings,
  runOptionalResourceCatalogue,
} from './check-optional-resource-catalogue'

const roots: string[] = []

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

/** A throwaway tree holding only the two files the check reads, under the ignored `.cache/`. */
const tree = (rows: ReadonlyArray<unknown>, licences: ReadonlyArray<string>): string => {
  mkdirSync(join(REPO_ROOT, '.cache'), { recursive: true })
  const root = mkdtempSync(join(REPO_ROOT, '.cache', 'optional-resource-catalogue-'))
  roots.push(root)
  const files = {
    [CATALOGUE_MODULE]: `export const OPTIONAL_RESOURCES = ${JSON.stringify(rows)}\n`,
    [LICENCES_FILE]: JSON.stringify({ licences: licences.map((id) => ({ id })) }),
  }
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

const mcp = (id: string, licence: string, args: ReadonlyArray<string>) => ({
  id,
  kind: 'mcp',
  licence,
  install: { server: { command: 'npx', args } },
})

const skill = (id: string, licence: string, url: string, sha256: string) => ({
  id,
  kind: 'skill',
  licence,
  install: { url, sha256 },
})

describe('Optional Resource Catalogue', () => {
  test('the real catalogue passes', async () => {
    const outcome = await runOptionalResourceCatalogue()
    expect(outcome.report).toBe('')
    expect(outcome.ok).toBe(true)
  })

  test('a canary tree with one bad row per rule fails, naming each', async () => {
    const root = tree(
      [
        mcp('good-mcp', 'MIT', ['-y', 'server@1.0.0']),
        mcp('latest', 'MIT', ['@scope/server@latest']),
        mcp('bare', 'MIT', ['server']),
        skill('no-sha', 'MIT', 'https://example.test/v1.0.0.zip', ''),
        skill('branch', 'MIT', 'https://example.test/archive/refs/heads/main.zip', 'b'.repeat(64)),
        skill('http', 'MIT', 'http://example.test/v1.0.0.zip', 'c'.repeat(64)),
        skill('gpl', 'GPL-3.0-only', 'https://example.test/v1.0.0.zip', 'd'.repeat(64)),
      ],
      ['MIT']
    )
    const outcome = await runOptionalResourceCatalogue({ root })
    expect(outcome.ok).toBe(false)
    const flagged = outcome.report.split('\n').map((line) => line.trim().split(':')[0])
    expect(new Set(flagged)).toEqual(new Set(['latest', 'bare', 'no-sha', 'branch', 'http', 'gpl']))
  })

  test('the licence list is read from its file, not from the check', async () => {
    const row = skill('isc', 'ISC', 'https://example.test/v1.0.0.zip', 'e'.repeat(64))
    expect((await runOptionalResourceCatalogue({ root: tree([row], ['MIT']) })).ok).toBe(false)
    expect((await runOptionalResourceCatalogue({ root: tree([row], ['MIT', 'ISC']) })).ok).toBe(
      true
    )
  })

  test('an empty catalogue throws rather than passing', async () => {
    await expect(runOptionalResourceCatalogue({ root: tree([], ['MIT']) })).rejects.toThrow(
      /below the floor/u
    )
  })

  test('an unknown kind is a finding, never skipped', () => {
    expect(
      catalogueFindings([{ id: 'x', kind: 'plugin', licence: 'MIT' }], new Set(['MIT']))
    ).toHaveLength(1)
  })

  test('the canaries hold in both directions', () => {
    expect(CANARIES.some((canary) => canary.expect === 'silent')).toBe(true)
    expect(CANARIES.filter((canary) => canary.expect === 'flag').length).toBeGreaterThanOrEqual(4)
  })
})
