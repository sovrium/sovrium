/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  buildSnapshot,
  cargoManifestFromCargoLock,
  npmManifestFromBunLock,
  npmPurl,
  readManifests,
  resolveBunKey,
  SNAPSHOT_CORRELATOR,
  SNAPSHOT_SOURCES,
  type BunLock,
} from './build-dependency-snapshot'

const PROJECT_ROOT = join(import.meta.dir, '..', '..')

const LOCK: BunLock = {
  lockfileVersion: 1,
  workspaces: {
    '': {
      dependencies: { react: '^19.0.0' },
      devDependencies: { vite: '8.3.5', '@scope/tool': '1.0.0' },
    },
  },
  packages: {
    react: ['react@19.3.1', '', { dependencies: { 'loose-envify': '^1.0.0' } }, 'sha512-x'],
    'loose-envify': ['loose-envify@1.4.0', '', {}, 'sha512-x'],
    vite: [
      'vite@8.3.5',
      '',
      { dependencies: { postcss: '^8.0.0', 'loose-envify': '^1' } },
      'sha512-x',
    ],
    postcss: ['postcss@8.5.31', '', {}, 'sha512-x'],
    '@scope/tool': ['@scope/tool@1.0.0', '', { dependencies: { postcss: '^7.0.0' } }, 'sha512-x'],
    '@scope/tool/postcss': ['postcss@7.0.39', '', {}, 'sha512-x'],
  },
}

describe('npmManifestFromBunLock', () => {
  const manifest = npmManifestFromBunLock('desktop/package.json', LOCK)

  test('is keyed by the manifest path the static graph uses, so it supersedes it', () => {
    expect(manifest.name).toBe('desktop/package.json')
    expect(manifest.file.source_location).toBe('desktop/package.json')
  })

  test('carries the exact locked version of a direct development dependency', () => {
    expect(manifest.resolved['vite@8.3.5']).toEqual({
      package_url: 'pkg:npm/vite@8.3.5',
      relationship: 'direct',
      scope: 'development',
      dependencies: ['loose-envify@1.4.0', 'postcss@8.5.31'],
    })
  })

  test('a package reachable from a runtime dependency is runtime, the rest development', () => {
    expect(manifest.resolved['loose-envify@1.4.0']?.scope).toBe('runtime')
    expect(manifest.resolved['loose-envify@1.4.0']?.relationship).toBe('indirect')
    expect(manifest.resolved['postcss@8.5.31']?.scope).toBe('development')
  })

  test('a nested (non-hoisted) copy resolves to its own version', () => {
    expect(manifest.resolved['@scope/tool@1.0.0']?.dependencies).toEqual(['postcss@7.0.39'])
    expect(manifest.resolved['postcss@7.0.39']?.package_url).toBe('pkg:npm/postcss@7.0.39')
  })

  test('fails closed on a direct dependency the lockfile does not resolve', () => {
    const stale: BunLock = { ...LOCK, workspaces: { '': { dependencies: { missing: '1.0.0' } } } }
    expect(() => npmManifestFromBunLock('package.json', stale)).toThrow(/missing is not resolved/)
  })

  test('fails closed on an unknown lockfile version', () => {
    expect(() => npmManifestFromBunLock('package.json', { ...LOCK, lockfileVersion: 9 })).toThrow(
      /lockfileVersion 9/
    )
  })
})

describe('resolveBunKey', () => {
  test('prefers the nearest nested copy, then the hoisted one', () => {
    expect(resolveBunKey(LOCK.packages, '@scope/tool', 'postcss')).toBe('@scope/tool/postcss')
    expect(resolveBunKey(LOCK.packages, 'vite', 'postcss')).toBe('postcss')
    expect(resolveBunKey(LOCK.packages, 'vite', 'absent')).toBeUndefined()
  })
})

describe('npmPurl', () => {
  test('percent-encodes the scope', () => {
    expect(npmPurl('@tauri-apps/api', '2.12.4')).toBe('pkg:npm/%40tauri-apps/api@2.12.4')
  })
})

describe('cargoManifestFromCargoLock', () => {
  const manifest = cargoManifestFromCargoLock('desktop/src-tauri/Cargo.lock', {
    package: [
      { name: 'app', version: '0.1.0', dependencies: ['serde', 'windows-sys 0.61.2'] },
      {
        name: 'serde',
        version: '1.0.0',
        source: 'registry+https://github.com/rust-lang/crates.io-index',
      },
      {
        name: 'windows-sys',
        version: '0.61.2',
        source: 'registry+https://github.com/rust-lang/crates.io-index',
        dependencies: ['windows-targets'],
      },
      {
        name: 'windows-sys',
        version: '0.52.0',
        source: 'registry+https://github.com/rust-lang/crates.io-index',
      },
      {
        name: 'windows-targets',
        version: '0.53.0',
        source: 'registry+https://github.com/rust-lang/crates.io-index',
      },
    ],
  })

  test('the workspace member is omitted and its dependencies are direct', () => {
    expect(Object.keys(manifest.resolved)).not.toContain('app@0.1.0')
    expect(manifest.resolved['serde@1.0.0']?.relationship).toBe('direct')
    expect(manifest.resolved['windows-sys@0.61.2']?.relationship).toBe('direct')
    expect(manifest.resolved['windows-sys@0.52.0']?.relationship).toBe('indirect')
  })

  test('a versioned dependency entry picks that version', () => {
    expect(manifest.resolved['windows-sys@0.61.2']?.dependencies).toEqual([
      'windows-targets@0.53.0',
    ])
    expect(manifest.resolved['windows-sys@0.61.2']?.package_url).toBe(
      'pkg:cargo/windows-sys@0.61.2'
    )
  })
})

describe('buildSnapshot', () => {
  test('refuses a short sha and an unqualified ref', () => {
    const base = {
      ref: 'refs/heads/main',
      jobId: '1',
      scanned: '2026-01-01T00:00:00Z',
      manifests: [],
    }
    expect(() => buildSnapshot({ ...base, sha: 'abc123' })).toThrow(/40-hex/)
    expect(() => buildSnapshot({ ...base, sha: 'a'.repeat(40), ref: 'main' })).toThrow(
      /fully qualified/
    )
  })

  test('uses one correlator so each release replaces the previous snapshot', () => {
    const snapshot = buildSnapshot({
      sha: 'a'.repeat(40),
      ref: 'refs/heads/main',
      jobId: '42',
      scanned: '2026-01-01T00:00:00Z',
      manifests: [],
    })
    expect(snapshot.job).toEqual({ correlator: SNAPSHOT_CORRELATOR, id: '42' })
    expect(snapshot.version).toBe(0)
  })
})

describe('the real tree', () => {
  const manifests = readManifests(PROJECT_ROOT)

  test('every configured manifest is produced', () => {
    expect(manifests.map((m) => m.name)).toEqual(SNAPSHOT_SOURCES.map((s) => s.manifest))
  })

  test('each direct npm dependency appears at the version the lockfile pins', () => {
    for (const path of ['package.json', 'desktop/package.json']) {
      const pkg = JSON.parse(readFileSync(join(PROJECT_ROOT, path), 'utf8')) as {
        readonly dependencies?: Record<string, string>
        readonly devDependencies?: Record<string, string>
      }
      const manifest = manifests.find((m) => m.name === path)!
      const directUrls = Object.values(manifest.resolved)
        .filter((dep) => dep.relationship === 'direct')
        .map((dep) => dep.package_url)
      // An exact pin in package.json must be what the snapshot submits.
      for (const [name, range] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
        if (/^\d+\.\d+\.\d+$/.test(range)) expect(directUrls).toContain(npmPurl(name, range))
      }
    }
  })
})
