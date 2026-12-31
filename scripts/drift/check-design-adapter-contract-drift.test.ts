/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for Design Adapter Contract Drift, proven on a FIXTURE tree
 * written to a temporary root, plus one run against the real tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import {
  CONTRACTS_DIR,
  REQUIRED_PROVIDERS,
  collectContractsInput,
  evaluateDesignAdapterContractDrift,
  licenceProblem,
  parseContractManifest,
  sha256,
} from './check-design-adapter-contract-drift'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const SAMPLE = '{"a":{"$value":"#ffffff","$type":"color"}}\n'

const manifestFor = (files: Readonly<Record<string, string>>): Record<string, unknown> => ({
  provider: 'Example',
  version: '1.0.0',
  retrieved: '2026-10-17',
  pins: 'A sample.',
  sources: [{ url: 'https://example.com/spec', what: 'the spec' }],
  files: Object.entries(files).map(([path, body]) => ({
    path,
    origin: 'upstream-verbatim',
    licence: 'MIT',
    licenceNotice: 'the header of the file',
    bytes: Buffer.byteLength(body),
    sha256: sha256(body),
  })),
})

interface FixtureOptions {
  readonly providers?: readonly string[]
  readonly tamper?: boolean
  readonly unlisted?: boolean
  readonly noManifest?: boolean
  readonly stray?: boolean
}

const fixture = (options: FixtureOptions = {}): string => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-design-adapter-contracts-'))
  roots.push(root)
  const base = join(root, CONTRACTS_DIR)
  mkdirSync(base, { recursive: true })
  writeFileSync(join(base, 'README.md'), '# contracts\n')
  for (const provider of options.providers ?? REQUIRED_PROVIDERS) {
    const dir = join(base, provider, '1.0.0', 'nested')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'sample.json'), SAMPLE)
    if (options.noManifest !== true) {
      writeFileSync(
        join(base, provider, '1.0.0', 'manifest.json'),
        JSON.stringify(manifestFor({ 'nested/sample.json': SAMPLE }))
      )
    }
  }
  const first = join(base, REQUIRED_PROVIDERS[0] ?? '', '1.0.0')
  if (options.tamper === true) writeFileSync(join(first, 'nested', 'sample.json'), `${SAMPLE} `)
  if (options.unlisted === true) writeFileSync(join(first, 'extra.json'), '{}')
  if (options.stray === true) writeFileSync(join(base, 'loose.json'), '{}')
  return root
}

const run = (root: string) => evaluateDesignAdapterContractDrift(collectContractsInput(root))

describe('Design Adapter Contract Drift', () => {
  test('a tree that agrees with its manifests passes', () => {
    const outcome = run(fixture())
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain(`${REQUIRED_PROVIDERS.length} folder(s)`)
  })

  test('a missing root fails closed', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-design-adapter-contracts-'))
    roots.push(root)
    expect(run(root).ok).toBe(false)
  })

  test('the page adapter contracts are required, not only the token ones', () => {
    const pageProviders = [
      'claude-design-canvas',
      'penpot',
      'figma-plugin',
      'webflow',
      'retool',
      'notion',
      'airtable-interfaces',
    ]
    for (const provider of pageProviders) {
      expect(REQUIRED_PROVIDERS).toContain(provider)
    }
  })

  test('a missing provider folder is a finding', () => {
    const outcome = run(fixture({ providers: REQUIRED_PROVIDERS.slice(1) }))
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('(1) PROVIDERS')
  })

  test('a copied file needs a licence and its notice; our own files need neither', () => {
    const listed = new Set(['a.md', 'reference/LICENSE.txt'])
    const row = (extra: Readonly<Record<string, string>>) =>
      licenceProblem({ path: 'a.md', origin: 'upstream-verbatim', ...extra }, listed)
    expect(row({})).toContain('states no `licence`')
    expect(row({ licence: ' ' })).toContain('states no `licence`')
    expect(row({ licence: 'MIT' })).toContain('no `licenceNotice`')
    expect(row({ licence: 'MIT', licenceNotice: 'reference/NOTICE.txt' })).toContain('not pinned')
    expect(row({ licence: 'MIT', licenceNotice: 'reference/LICENSE.txt' })).toBeUndefined()
    expect(row({ origin: 'transcribed' })).toBeDefined()
    expect(row({ origin: 'derived' })).toBeDefined()
    expect(row({ origin: 'authored' })).toBeUndefined()
    expect(
      licenceProblem(
        { path: 'reference/LICENSE.txt', origin: 'upstream-verbatim', licence: 'MIT' },
        listed
      )
    ).toBeUndefined()
  })

  test('an edited sample fails on its bytes', () => {
    const outcome = run(fixture({ tamper: true }))
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('(3) BYTES')
  })

  test('an unlisted file fails', () => {
    const outcome = run(fixture({ unlisted: true }))
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('(4) LISTED')
  })

  test('a folder without a manifest fails', () => {
    const outcome = run(fixture({ noManifest: true }))
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('(2) MANIFEST')
  })

  test('a file outside a version folder fails', () => {
    const outcome = run(fixture({ stray: true }))
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('(5) PLACED')
  })

  test('a manifest with an unknown origin or no source is refused', () => {
    const good = manifestFor({ 'a.json': SAMPLE })
    expect(() => parseContractManifest({ ...good, sources: [] })).toThrow('sources')
    expect(() =>
      parseContractManifest({
        ...good,
        files: [{ ...(good['files'] as object[])[0], origin: 'guessed' }],
      })
    ).toThrow('origin')
    expect(() => parseContractManifest({ ...good, retrieved: 'last week' })).toThrow('retrieved')
  })

  test('the committed tree agrees with its manifests', () => {
    const outcome = run(resolve(import.meta.dir, '..', '..'))
    expect(outcome.report).toContain('agree')
    expect(outcome.ok).toBe(true)
  })
})
