/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { BUNDLE_EXCLUDED_PACKAGES } from '../lib/binary-excluded-packages'
import { REPO_ROOT } from '../lib/drift/walk'
import {
  BUNDLE_EXCLUDED_PROBES,
  NATIVE_ADDON_EXTERNALS,
  excludedPackageProbesOnDisk,
  findEmbeddedExcludedPackages,
  NATIVE_ADDON_PACKAGES,
  findEmbeddedNativeAddons,
  nativeAddonExternalFlags,
  trustedDependenciesProblems,
  verifyCompiledBinary,
} from './binary-native-addons'

const scratch = mkdtempSync(join(tmpdir(), 'sovrium-native-addons-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** Every `require('<...>.node')` specifier in a package's `lib/` sources. */
const nativeRequires = (pkg: string): readonly string[] => {
  const dir = join(REPO_ROOT, 'node_modules', pkg, 'lib')
  return [...new Bun.Glob('**/*.js').scanSync({ cwd: dir })].flatMap((file) =>
    [
      ...readFileSync(join(dir, file), 'utf8').matchAll(/require\(\s*['"]([^'"]+\.node)['"]\s*\)/g),
    ].map((match) => match[1] ?? '')
  )
}

/** Bun's `--external` wildcard: one `*`, matched as prefix + suffix. */
const covers = (pattern: string, specifierPath: string): boolean => {
  const [prefix = '', suffix = ''] = pattern.split('*')
  return specifierPath.startsWith(prefix) && specifierPath.endsWith(suffix)
}

describe('the externals cover every add-on the installed packages load', () => {
  test.each(NATIVE_ADDON_PACKAGES)('%s', (pkg) => {
    const specifiers = nativeRequires(pkg)
    // ssh2 is a declared dependency, cpu-features its optional one: an empty
    // scan means the layout moved, and the coverage below would pass vacuously.
    expect(specifiers.length).toBeGreaterThan(0)
    for (const specifier of specifiers) {
      const covered = NATIVE_ADDON_EXTERNALS.some((pattern) =>
        covers(pattern, `/x/${basename(specifier)}`)
      )
      expect({ specifier, covered }).toEqual({ specifier, covered: true })
    }
  })

  test('each pattern is a single-wildcard `.node` path Bun accepts', () => {
    for (const pattern of NATIVE_ADDON_EXTERNALS) {
      expect(pattern.split('*').length).toBe(2)
      expect(pattern.endsWith('.node')).toBe(true)
    }
    expect(nativeAddonExternalFlags()).toEqual(
      [...NATIVE_ADDON_EXTERNALS, ...BUNDLE_EXCLUDED_PACKAGES].map((p) => `--external=${p}`)
    )
  })

  test('each excluded package is a dependency the lockfile resolves', () => {
    // A name that no longer resolves would be an external over nothing.
    const lock = readFileSync(join(REPO_ROOT, 'bun.lock'), 'utf8')
    for (const name of BUNDLE_EXCLUDED_PACKAGES) expect(lock).toContain(`"${name}@`)
  })
})

describe('build-binary.ts wires the guard into every compile', () => {
  const source = readFileSync(join(REPO_ROOT, 'scripts/build/build-binary.ts'), 'utf8')
  test('the compile command carries the externals', () => {
    expect(source).toContain('...nativeAddonExternalFlags(),')
  })
  test('every artefact is verified after the compile', () => {
    expect(source).toContain('verifyCompiledBinary(outPath, PROJECT_ROOT)')
  })
})

describe('install policy: no machine builds the add-ons', () => {
  const manifest: unknown = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))

  test('package.json holds an explicit trustedDependencies without ssh2 or cpu-features', () => {
    expect(trustedDependenciesProblems(manifest)).toEqual([])
  })

  test('bun.lock records the same list, so a plain install rewrites nothing', () => {
    const lock = readFileSync(join(REPO_ROOT, 'bun.lock'), 'utf8')
    const match = /\n {2}"trustedDependencies": \[([^\]]*)\]/.exec(lock)
    expect(match).not.toBeNull()
    const locked = [...(match?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((m) => m[1])
    const declared = (manifest as { readonly trustedDependencies: readonly string[] })
      .trustedDependencies
    expect([...locked].sort()).toEqual([...declared].sort())
  })

  test.each([
    ['missing field', {}, 1],
    ['ssh2 trusted', { trustedDependencies: ['ssh2'] }, 1],
    ['both trusted', { trustedDependencies: ['cpu-features', 'ssh2', 'esbuild'] }, 2],
    ['empty list', { trustedDependencies: [] }, 0],
    ['another package', { trustedDependencies: ['esbuild'] }, 0],
  ])('canary: %s', (_, candidate, problems) => {
    expect(trustedDependenciesProblems(candidate)).toHaveLength(problems)
  })
})

describe('findEmbeddedNativeAddons', () => {
  test('finds an add-on file whose bytes sit inside a binary, and nothing else', () => {
    const root = join(scratch, 'detector')
    const release = join(root, 'node_modules/ssh2/lib/protocol/crypto/build/Release')
    mkdirSync(release, { recursive: true })
    const addon = crypto.getRandomValues(new Uint8Array(4096))
    writeFileSync(join(release, 'sshcrypto.node'), addon)
    const filler = new Uint8Array(1_100_000)
    writeFileSync(join(root, 'with'), Buffer.concat([filler, addon, filler]))
    writeFileSync(join(root, 'without'), Buffer.concat([filler, filler]))

    expect(findEmbeddedNativeAddons(join(root, 'with'), root)).toEqual([
      'node_modules/ssh2/lib/protocol/crypto/build/Release/sshcrypto.node',
    ])
    expect(findEmbeddedNativeAddons(join(root, 'without'), root)).toEqual([])
    expect(verifyCompiledBinary(join(root, 'with'), root)).toContain('sshcrypto.node')
    expect(verifyCompiledBinary(join(root, 'without'), root)).toBeUndefined()
  })
})

describe('findEmbeddedExcludedPackages', () => {
  test('every excluded package names a probe that exists in the installed package', () => {
    // An empty probe set would make the guard below pass on any binary.
    for (const name of BUNDLE_EXCLUDED_PACKAGES) expect(BUNDLE_EXCLUDED_PROBES[name]).toBeDefined()
    expect(excludedPackageProbesOnDisk(REPO_ROOT).length).toBeGreaterThanOrEqual(
      BUNDLE_EXCLUDED_PACKAGES.length
    )
  })

  test('finds a bundled probe file inside a binary, and passes one that only names the package', () => {
    const root = join(scratch, 'excluded')
    const dir = join(root, 'node_modules/@tailwindcss/oxide-wasm32-wasi')
    mkdirSync(dir, { recursive: true })
    const wasm = crypto.getRandomValues(new Uint8Array(4096))
    writeFileSync(join(dir, 'tailwindcss-oxide.wasm32-wasi.wasm'), wasm)
    const filler = new Uint8Array(1_100_000)
    // The loader oxide ships spells the package name: a correct build carries it.
    const name = Buffer.from("require('@tailwindcss/oxide-wasm32-wasi')")
    writeFileSync(join(root, 'with'), Buffer.concat([filler, wasm, filler]))
    writeFileSync(join(root, 'without'), Buffer.concat([filler, name, filler]))

    expect(findEmbeddedExcludedPackages(join(root, 'with'), root)).toEqual([
      'node_modules/@tailwindcss/oxide-wasm32-wasi/tailwindcss-oxide.wasm32-wasi.wasm',
    ])
    expect(findEmbeddedExcludedPackages(join(root, 'without'), root)).toEqual([])
    expect(verifyCompiledBinary(join(root, 'with'), root)).toContain('BUNDLE_EXCLUDED_PACKAGES')
    expect(verifyCompiledBinary(join(root, 'without'), root)).toBeUndefined()
  })
})

/**
 * The guard against the real bundler. A fixture with the same shape as ssh2
 * 1.17.0 and cpu-features 0.0.10: the cpu-features require is guarded by its
 * caller and unguarded inside, the sshcrypto one guarded. Each run has a
 * canary without the externals, so a Bun upgrade that changes how a wildcard
 * external matches fails here rather than in a release build.
 */
const fixture = (name: string, built: boolean): string => {
  const root = join(scratch, name)
  const files: Record<string, string> = {
    'node_modules/cpu-features/package.json': '{"name":"cpu-features","main":"lib/index.js"}',
    'node_modules/cpu-features/lib/index.js':
      "module.exports = require('../build/Release/cpufeatures.node').getCPUInfo\n",
    'node_modules/ssh2/package.json': '{"name":"ssh2","main":"lib/index.js"}',
    'node_modules/ssh2/lib/index.js': [
      "try { require('cpu-features')() } catch {}",
      'let binding',
      "try { binding = require('./crypto/build/Release/sshcrypto.node') } catch {}",
      'module.exports = { bindingAvailable: !!binding }',
    ].join('\n'),
    'entry.ts':
      "import { bindingAvailable } from 'ssh2'\nconsole.log(`binding:${bindingAvailable}`)\n",
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  if (built) {
    for (const path of [
      'node_modules/cpu-features/build/Release/cpufeatures.node',
      'node_modules/ssh2/lib/crypto/build/Release/sshcrypto.node',
    ]) {
      mkdirSync(join(root, path, '..'), { recursive: true })
      writeFileSync(join(root, path), crypto.getRandomValues(new Uint8Array(65_536)))
    }
  }
  return root
}

const compile = (root: string, externals: boolean) => {
  const out = join(root, externals ? 'guarded' : 'unguarded')
  const result = Bun.spawnSync(
    [
      'bun',
      'build',
      '--compile',
      join(root, 'entry.ts'),
      `--outfile=${out}`,
      '--minify',
      '--bytecode',
      '--format=esm',
      ...(externals ? nativeAddonExternalFlags() : []),
    ],
    { cwd: root, stdout: 'pipe', stderr: 'pipe' }
  )
  return { out, exitCode: result.exitCode, stderr: result.stderr.toString() }
}

describe('bun build --compile honours the externals', () => {
  test(
    'unbuilt cpu-features: compiles, and the binary falls back to pure JS',
    () => {
      const root = fixture('unbuilt', false)
      const canary = compile(root, false)
      expect(canary.exitCode).not.toBe(0)
      expect(canary.stderr).toContain('cpufeatures.node')

      const guarded = compile(root, true)
      expect({ exitCode: guarded.exitCode, stderr: guarded.stderr }).toEqual({
        exitCode: 0,
        stderr: expect.any(String),
      })
      const run = Bun.spawnSync([guarded.out], { stdout: 'pipe', stderr: 'pipe' })
      expect(run.stdout.toString().trim()).toBe('binding:false')
    },
    { timeout: 120_000 }
  )

  test(
    'built add-ons: embedded without the externals, absent with them',
    () => {
      const root = fixture('built', true)
      const canary = compile(root, false)
      expect(canary.exitCode).toBe(0)
      expect(findEmbeddedNativeAddons(canary.out, root)).toHaveLength(2)

      const guarded = compile(root, true)
      expect(guarded.exitCode).toBe(0)
      expect(findEmbeddedNativeAddons(guarded.out, root)).toEqual([])
    },
    { timeout: 120_000 }
  )
})
