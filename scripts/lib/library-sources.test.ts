/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  OPERATION_SETS_TOTAL_BUDGET_BYTES,
  OPERATION_SET_BUDGET_BYTES,
  cachedState,
  compressSet,
  decompressSet,
  ensureFetchedSources,
  noAddressFailure,
  operationSetBudgetFindings,
  overridesDigest,
  pinProblems,
  pinnedFilePath,
  readPinProblems,
  readSetDigests,
  sha256,
  sourcesAvailable,
  statedLicences,
  withoutAddress,
  writeSetDigests,
  type ProviderOverrides,
  type SourceManifest,
} from './library-sources'

const overrides = (licence?: ProviderOverrides['licence']): ProviderOverrides => ({
  provider: 'acme',
  title: 'Acme',
  docsUrl: 'https://docs.example.com',
  sources: [{ url: 'https://example.com/openapi.json', file: 'openapi.json' }],
  ...(licence === undefined ? {} : { licence }),
})

describe('compression', () => {
  test('round-trips, and pins the gzip OS byte so the bytes do not name the platform', () => {
    const bytes = compressSet('{"a":1}\n')
    expect(bytes[9]).toBe(255)
    expect(decompressSet(bytes)).toBe('{"a":1}\n')
    expect(compressSet('{"a":1}\n')).toEqual(bytes)
  })
})

describe('statedLicences', () => {
  test('reads info.license and the overrides, and is empty when nobody states one', () => {
    const spec = { file: 'openapi.json', doc: { info: { license: { name: 'MIT' } } } }
    expect(statedLicences([spec], overrides())).toEqual([
      { where: 'openapi.json info.license', name: 'MIT' },
    ])
    expect(
      statedLicences(
        [{ file: 'openapi.json', doc: { info: {} } }],
        overrides({ name: 'MIT', url: 'https://example.com/LICENSE' })
      )
    ).toEqual([{ where: 'overrides.yaml', name: 'MIT', url: 'https://example.com/LICENSE' }])
    expect(statedLicences([{ file: 'openapi.json', doc: {} }], overrides())).toEqual([])
  })
})

describe('operationSetBudgetFindings', () => {
  test('flags a provider over its ceiling and a total over the total', () => {
    expect(operationSetBudgetFindings([{ provider: 'a', bytes: 10 }])).toEqual([])
    expect(
      operationSetBudgetFindings([{ provider: 'a', bytes: OPERATION_SET_BUDGET_BYTES + 1 }])
    ).toHaveLength(1)
    const many = Array.from({ length: 6 }, (_, index) => ({
      provider: `p${index}`,
      bytes: Math.ceil(OPERATION_SETS_TOTAL_BUDGET_BYTES / 6) + 1,
    }))
    expect(operationSetBudgetFindings(many)).toHaveLength(1)
  })
})

describe('sources that are not committed', () => {
  const pinnedBytes = new TextEncoder().encode('{"openapi":"3.0.0"}')
  const manifest = (retrieval?: SourceManifest['retrieval']): SourceManifest => ({
    provider: 'acme',
    fetchedOn: '2026-12-18',
    files: [
      {
        file: 'openapi.json',
        url: 'https://example.com/openapi.json',
        sha256: sha256(pinnedBytes),
        bytes: pinnedBytes.length,
      },
    ],
    licence: [],
    ...(retrieval === undefined ? {} : { retrieval }),
  })
  const fixture = (retrieval?: SourceManifest['retrieval']) => {
    const base = mkdtempSync(join(tmpdir(), 'sovrium-library-sources-'))
    const root = join(base, 'sources')
    const cache = join(base, 'cache')
    mkdirSync(join(root, 'acme'), { recursive: true })
    writeFileSync(join(root, 'acme', 'manifest.json'), JSON.stringify(manifest(retrieval)))
    return { base, root, cache }
  }

  test('a committed provider reads beside its manifest, a fetched one from the cache', () => {
    expect(pinnedFilePath('acme', 'openapi.json', manifest(), '/s', '/c')).toBe(
      join('/s', 'acme', 'openapi.json')
    )
    expect(pinnedFilePath('acme', 'openapi.json', manifest('fetched-at-build'), '/s', '/c')).toBe(
      join('/c', 'acme', 'openapi.json')
    )
  })

  test('a source no public address serves is read from the cache and never downloaded', async () => {
    const { base, root, cache } = fixture('no-pinned-address')
    const path = pinnedFilePath('acme', 'openapi.json', manifest('no-pinned-address'), root, cache)
    try {
      expect(path).toBe(join(cache, 'acme', 'openapi.json'))
      expect(withoutAddress(['acme'], root)).toEqual(['acme'])
      const misses = await ensureFetchedSources('acme', root, cache, async () => {
        throw new Error('the current document was downloaded as if it were the pinned one')
      })
      expect(misses).toEqual([])
      expect(cachedState('acme', root, cache)).toBe('absent')
      mkdirSync(join(cache, 'acme'), { recursive: true })
      writeFileSync(path, 'another document')
      expect(cachedState('acme', root, cache)).toBe('other')
      writeFileSync(path, pinnedBytes)
      expect(cachedState('acme', root, cache)).toBe('pinned')
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  test('asked for and absent, it is refused with its date, its pin and the way on', () => {
    const { base, root } = fixture('no-pinned-address')
    try {
      const { headline, guidance } = noAddressFailure(['acme'], 'nothing was fetched', root)
      expect(headline).toContain('acme; nothing was fetched')
      expect(guidance).toContain(sha256(pinnedBytes).slice(0, 16))
      expect(guidance).toContain('2026-12-18')
      expect(guidance).toContain('library:refresh')
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  test('caches a download that matches its pin', async () => {
    const { base, root, cache } = fixture('fetched-at-build')
    try {
      expect(sourcesAvailable('acme', manifest('fetched-at-build'), root, cache)).toBe(false)
      const misses = await ensureFetchedSources('acme', root, cache, async () => pinnedBytes)
      expect(misses).toEqual([])
      expect(readFileSync(join(cache, 'acme', 'openapi.json'))).toEqual(Buffer.from(pinnedBytes))
      expect(sourcesAvailable('acme', manifest('fetched-at-build'), root, cache)).toBe(true)
      // A second run with the file cached downloads nothing.
      const again = await ensureFetchedSources('acme', root, cache, async () => {
        throw new Error('downloaded again')
      })
      expect(again).toEqual([])
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  test('refuses, and caches nothing, when the published document moved', async () => {
    const { base, root, cache } = fixture('fetched-at-build')
    try {
      const moved = new TextEncoder().encode('{"openapi":"3.1.0"}')
      const misses = await ensureFetchedSources('acme', root, cache, async () => moved)
      expect(misses).toEqual([
        {
          file: 'openapi.json',
          url: 'https://example.com/openapi.json',
          pinned: sha256(pinnedBytes),
          fetched: sha256(moved),
        },
      ])
      expect(sourcesAvailable('acme', manifest('fetched-at-build'), root, cache)).toBe(false)
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })

  test('never downloads for a committed provider', async () => {
    const { base, root, cache } = fixture()
    try {
      const misses = await ensureFetchedSources('acme', root, cache, async () => {
        throw new Error('a committed provider was downloaded')
      })
      expect(misses).toEqual([])
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})

const problems = (manifest: unknown): readonly string[] =>
  pinProblems('acme', manifest, overrides().sources)

describe('pinProblems', () => {
  const file = {
    file: 'openapi.json',
    url: 'https://example.com/openapi.json',
    sha256: 'a'.repeat(64),
  }

  test('is silent on a manifest that pins what the overrides name', () => {
    expect(problems({ provider: 'acme', files: [file] })).toEqual([])
    expect(problems({ provider: 'acme', files: [file], retrieval: 'fetched-at-build' })).toEqual([])
    expect(problems({ provider: 'acme', files: [file], retrieval: 'no-pinned-address' })).toEqual(
      []
    )
  })

  test.each([
    ['no manifest at all', undefined, 'names provider'],
    ['another provider', { provider: 'other', files: [file] }, 'names provider `other`'],
    ['no pin', { provider: 'acme', files: [] }, 'does not pin `openapi.json`'],
    [
      'another URL',
      { provider: 'acme', files: [{ ...file, url: 'https://example.com/v2.json' }] },
      'does not pin `openapi.json`',
    ],
    [
      'a file nobody names',
      { provider: 'acme', files: [file, { ...file, file: 'extra.json' }] },
      'pins `extra.json`',
    ],
    [
      'a digest that is not one',
      { provider: 'acme', files: [{ ...file, sha256: 'a'.repeat(63) }] },
      'without a sha256',
    ],
    [
      'a retrieval nobody knows',
      { provider: 'acme', files: [file], retrieval: 'fetched' },
      'unknown retrieval `fetched`',
    ],
  ] as const)('reports %s', (_name, manifest, message) => {
    expect(problems(manifest).join('\n')).toContain(message)
  })

  test('on disk, a missing manifest and a missing committed file are problems', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-library-pins-'))
    try {
      mkdirSync(join(root, 'acme'))
      writeFileSync(join(root, 'acme', 'overrides.yaml'), JSON.stringify(overrides()))
      expect(readPinProblems('acme', root)).toHaveLength(1)
      const write = (retrieval: string) =>
        writeFileSync(
          join(root, 'acme', 'manifest.json'),
          JSON.stringify({ provider: 'acme', files: [file], retrieval })
        )
      write('fetched-at-build')
      expect(readPinProblems('acme', root)).toEqual([])
      write('committed')
      expect(readPinProblems('acme', root).join()).toContain('it is not there')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('the set digests', () => {
  test('a write keeps the other pinned providers and drops the ones no longer pinned', () => {
    const base = mkdtempSync(join(tmpdir(), 'sovrium-library-digests-'))
    const path = join(base, 'sets.json')
    try {
      expect(readSetDigests(path)).toEqual({})
      writeSetDigests({ acme: '1', gone: '2' }, ['acme', 'gone'], path)
      writeSetDigests({ beta: '3' }, ['acme', 'beta'], path)
      expect(readSetDigests(path)).toEqual({ acme: '1', beta: '3' })
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})

describe('overridesDigest', () => {
  test('moves with a decoded value and only with it', () => {
    expect(overridesDigest(overrides())).toBe(overridesDigest(overrides()))
    expect(overridesDigest({ ...overrides(), title: 'Other' })).not.toBe(
      overridesDigest(overrides())
    )
  })
})
