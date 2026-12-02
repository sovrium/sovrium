/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The compiled binary carries no native add-on from `ssh2` ([internal ref] D3, A2).
 *
 * `ssh2` loads two optional native add-ons, both inside `try { } catch { }`:
 * its own `lib/protocol/crypto/build/Release/sshcrypto.node` and, through
 * `require('cpu-features')`, `cpu-features/build/Release/cpufeatures.node`.
 * Neither ever loads under Bun (one is a `nan` module, the other is built for
 * Node's ABI), so the binary always runs ssh2's pure-JavaScript crypto. What
 * varies is the BUILD:
 *
 * - `bun build --compile` embeds every `.node` file it can resolve, built for
 *   the HOST, into every target, cross-compiled ones included: dead bytes, and
 *   the wrong architecture for half the release matrix.
 * - `cpu-features` installed without its add-on (no install script ran, or
 *   its native compile failed) stops the compile: its own
 *   `require('../build/Release/cpufeatures.node')` is not wrapped, and the
 *   bundler reports `Could not resolve`.
 *
 * Two levers close both, measured on Bun 1.4.4:
 *
 * 1. {@link NATIVE_ADDON_EXTERNALS}: a wildcard `--external` per add-on. The
 *    bundler then neither resolves nor embeds the file, so the compile succeeds
 *    whether or not the add-on was built, and the `require` fails at run time
 *    inside ssh2's `try`, on every target alike.
 * 2. `"trustedDependencies": []` in `package.json`: both packages are on Bun's
 *    DEFAULT trusted list, so without an explicit list `bun install` runs their
 *    node-gyp builds. With it, no machine builds them, and every build takes the
 *    unbuilt path that lever 1 makes safe.
 *
 * {@link findEmbeddedNativeAddons} is the after-the-fact proof `build-binary.ts`
 * runs on every artefact: no add-on file present on disk may appear, byte for
 * byte, inside the binary.
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { BUNDLE_EXCLUDED_PACKAGES } from '../lib/binary-excluded-packages'

/** The packages whose native add-ons the binary must never carry. */
export const NATIVE_ADDON_PACKAGES: readonly string[] = ['ssh2', 'cpu-features']

/**
 * One wildcard per add-on file. A relative specifier such as
 * `./crypto/build/Release/sshcrypto.node` does NOT match as an exact
 * `--external` (measured: the add-on is still embedded); the leading `*`
 * does, and Bun allows only one `*` per pattern.
 */
export const NATIVE_ADDON_EXTERNALS: readonly string[] = ['*/sshcrypto.node', '*/cpufeatures.node']

export const nativeAddonExternalFlags = (): readonly string[] =>
  [...NATIVE_ADDON_EXTERNALS, ...BUNDLE_EXCLUDED_PACKAGES].map((pattern) => `--external=${pattern}`)

/** Every `.node` file installed under {@link NATIVE_ADDON_PACKAGES}, absolute. */
export const nativeAddonFilesOnDisk = (root: string): readonly string[] =>
  NATIVE_ADDON_PACKAGES.flatMap((name) => {
    const dir = join(root, 'node_modules', name)
    if (!existsSync(dir)) return []
    return [...new Bun.Glob('**/*.node').scanSync({ cwd: dir, onlyFiles: true })]
      .map((path) => join(dir, path))
      .filter((path) => statSync(path).size > 0)
  })

/**
 * The add-on files, repo-relative, whose exact bytes appear inside the binary.
 * Empty is the only passing answer. An add-on that is not on disk cannot have
 * been embedded, so an unbuilt install passes trivially and a built one is the
 * case this checks.
 */
export const findEmbeddedNativeAddons = (
  binaryPath: string,
  root: string,
  binary?: Buffer
): readonly string[] => embeddedFiles(binaryPath, root, nativeAddonFilesOnDisk(root), binary)

/** The files, repo-relative, whose exact bytes appear inside the binary. */
const embeddedFiles = (
  binaryPath: string,
  root: string,
  files: readonly string[],
  preloaded?: Buffer
): readonly string[] => {
  if (files.length === 0) return []
  const binary = preloaded ?? readFileSync(binaryPath)
  return files
    .filter((file) => binary.indexOf(readFileSync(file)) !== -1)
    .map((file) => relative(root, file))
}

/**
 * The file of each {@link BUNDLE_EXCLUDED_PACKAGES} entry whose bytes prove it
 * was bundled. A name alone cannot: oxide's own loader, which the binary does
 * carry, spells `@tailwindcss/oxide-wasm32-wasi` in its require, so a string
 * search finds it in a correct build. The `.wasm` is embedded verbatim when the
 * package is bundled and never otherwise.
 */
export const BUNDLE_EXCLUDED_PROBES: Readonly<Record<string, string>> = {
  '@tailwindcss/oxide-wasm32-wasi': '*.wasm',
}

/** Every probe file installed for {@link BUNDLE_EXCLUDED_PACKAGES}, absolute. */
export const excludedPackageProbesOnDisk = (root: string): readonly string[] =>
  BUNDLE_EXCLUDED_PACKAGES.flatMap((name) => {
    const dir = join(root, 'node_modules', name)
    const glob = BUNDLE_EXCLUDED_PROBES[name]
    if (glob === undefined || !existsSync(dir)) return []
    return [...new Bun.Glob(glob).scanSync({ cwd: dir, onlyFiles: true })]
      .map((path) => join(dir, path))
      .filter((path) => statSync(path).size > 0)
  })

/** The excluded packages' probe files, repo-relative, found inside the binary. */
export const findEmbeddedExcludedPackages = (
  binaryPath: string,
  root: string,
  binary?: Buffer
): readonly string[] => embeddedFiles(binaryPath, root, excludedPackageProbesOnDisk(root), binary)

/**
 * The checks every compiled artefact passes, as one message or `undefined`:
 * it exists, it is not a stub, it carries no native add-on, and it bundles no
 * {@link BUNDLE_EXCLUDED_PACKAGES} entry.
 */
export const verifyCompiledBinary = (outPath: string, root: string): string | undefined => {
  if (!existsSync(outPath)) return `Binary not found at ${outPath}`
  const { size } = statSync(outPath)
  if (size < 1_000_000) return `Binary suspiciously small: ${size} B`
  const binary = readFileSync(outPath)
  const embedded = findEmbeddedNativeAddons(outPath, root, binary)
  if (embedded.length > 0)
    return (
      `Binary embeds native add-on(s) it must never carry: ${embedded.join(', ')}. ` +
      `Each needs a pattern in NATIVE_ADDON_EXTERNALS (scripts/build/binary-native-addons.ts).`
    )
  const bundled = findEmbeddedExcludedPackages(outPath, root, binary)
  if (bundled.length === 0) return undefined
  return (
    `Binary bundles package file(s) it must never carry: ${bundled.join(', ')}. ` +
    `The package needs its name in BUNDLE_EXCLUDED_PACKAGES (scripts/build/binary-native-addons.ts).`
  )
}

/**
 * What is wrong with the install policy in `package.json`, if anything. The
 * field must be present (absent, Bun falls back to its default list, which
 * trusts both packages) and must not name one of {@link NATIVE_ADDON_PACKAGES}.
 */
export const trustedDependenciesProblems = (manifest: unknown): readonly string[] => {
  const trusted =
    typeof manifest === 'object' && manifest !== null
      ? (manifest as { readonly trustedDependencies?: unknown }).trustedDependencies
      : undefined
  if (!Array.isArray(trusted)) {
    return [
      '`trustedDependencies` is missing from package.json: Bun then trusts its default list, ' +
        'which runs the native builds of ' +
        NATIVE_ADDON_PACKAGES.join(' and '),
    ]
  }
  return NATIVE_ADDON_PACKAGES.filter((name) => trusted.includes(name)).map(
    (name) => `\`trustedDependencies\` names ${name}, whose install script builds a native add-on`
  )
}
