/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `tauri` script of this package: the Tauri CLI, with one change to how a
 * macOS bundle carries the engine sidecar.
 *
 * ## Why the CLI is wrapped
 *
 * The app shell and the engine need different macOS entitlements. The engine is
 * a Bun-compiled executable, and JavaScriptCore is a JIT, so it needs the
 * runtime exceptions in `src-tauri/entitlements.plist`. The shell needs none of
 * them, and `src-tauri/shell.entitlements.plist` grants none.
 *
 * Tauri takes ONE entitlements file (`bundle.macOS.entitlements`) and signs
 * every executable it bundles with it, forcing a new signature on each — the
 * external binaries included. Listing the engine under `bundle.externalBin`
 * therefore replaces the signature the build workflows made with the engine's
 * file by one made with the shell's, and the engine runs with its JIT off for
 * want of `allow-jit`, about seven times slower (measured, [internal ref] A3). The only way to give the two binaries different
 * entitlements is to keep the engine out of Tauri's signing pass.
 *
 * So for a macOS `build` or `bundle`, this script appends a configuration
 * overlay that empties `externalBin` and places the staged engine at
 * `Contents/MacOS/sovrium` through `bundle.macOS.files` instead. Tauri copies a
 * file listed there without re-signing it, and the outer signature of the app
 * still seals it as nested code. The path is where the shell looks for the
 * engine (`sidecar::engine_path`, next to the shell's own executable), so
 * nothing else changes. The overlay is added at build time rather than written
 * into `tauri.conf.json` because the staged file name carries the target
 * triple, and because `tauri dev` still needs `externalBin` to copy the engine
 * next to the debug executable.
 *
 * ## The check it adds
 *
 * Since the engine's signature is now the one that ships, a signed build
 * (`APPLE_SIGNING_IDENTITY` set, `-` included) refuses to start unless the
 * staged engine carries EXACTLY `com.apple.security.cs.allow-jit`. A missing
 * key would produce an app that installs, starts, and runs everything about
 * seven times slower than it should. An extra key is refused too: the four
 * others Bun lists were dropped on 2026-10-30 ([internal ref] A3), two of them let
 * code not signed by our team into the engine's process, and a signature made
 * with an older copy of `src-tauri/entitlements.plist` would bring them back
 * without anything else noticing.
 *
 * ## The debug bundle it signs ad hoc
 *
 * An unsigned `build --debug` bundle carries only the linker's signature, which
 * binds no `Info.plist`: macOS then answers the shell's notification permission
 * request with an error and shows no prompt ([internal ref] M14). So after a
 * successful unsigned debug build for macOS, this script signs the finished
 * `.app` ad hoc, on its OUTER layer only (`codesign --force --sign - <app>`).
 * Never `--deep`: that would re-sign the engine nested in the bundle without
 * its `allow-jit` entitlement. A `.dmg` made in the same run was packed before
 * this signature and keeps the unsigned app; a signed build, `--no-sign`,
 * `--no-bundle`, a release build, and a bundle whose engine is not signed at
 * all (the placeholder, which no outer signature can seal) are left as Tauri
 * made them.
 *
 * Every other command, and every non-macOS target, reaches the Tauri CLI
 * unchanged.
 */

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'

const HERE = import.meta.dir
const TAURI_JS = join(HERE, 'node_modules', '@tauri-apps', 'cli', 'tauri.js')
const SIDECAR_DIR = join(HERE, 'src-tauri')
const JIT_ENTITLEMENT = 'com.apple.security.cs.allow-jit'

/**
 * The one entitlement the engine is signed with ([internal ref] A3). The set is
 * asserted, not a membership: a signature with more keys than this is refused.
 */
const ENGINE_ENTITLEMENTS: readonly string[] = [JIT_ENTITLEMENT]

const fail = (message: string): never => {
  console.error(`desktop/tauri-cli.ts REFUSED: ${message}`)
  process.exit(1)
}

/** The value of `--target`/`-t`, in either the spaced or the `=` spelling. */
const targetFlag = (args: readonly string[]): string | undefined => {
  for (const [index, arg] of args.entries()) {
    if (arg === '--target' || arg === '-t') return args[index + 1]
    if (arg.startsWith('--target=')) return arg.slice('--target='.length)
  }
  return undefined
}

/** The host triple, from the toolchain that will build the shell. */
const hostTriple = (): string => {
  const probe = spawnSync('rustc', ['-vV'], { encoding: 'utf8' })
  const match = /^host:\s*(\S+)$/m.exec(probe.stdout ?? '')
  return match?.[1] ?? fail('could not read the host triple from `rustc -vV`.')
}

/**
 * The entitlement keys a signed file carries, sorted, read from the XML plist
 * codesign prints. An unsigned file, or one signed with no entitlements,
 * yields an empty list.
 */
const entitlementsOf = (path: string): readonly string[] => {
  const probe = spawnSync('codesign', ['-d', '--entitlements', '-', '--xml', path], {
    encoding: 'utf8',
  })
  if (probe.status !== 0) return []
  const keys = [...(probe.stdout ?? '').matchAll(/<key>([^<]+)<\/key>/g)].map((match) =>
    (match[1] ?? '').trim()
  )
  return [...new Set(keys)].sort()
}

/** Why `keys` is not exactly {@link ENGINE_ENTITLEMENTS}, or undefined when it is. */
const engineEntitlementProblem = (keys: readonly string[]): string | undefined => {
  const missing = ENGINE_ENTITLEMENTS.filter((key) => !keys.includes(key))
  const extra = keys.filter((key) => !ENGINE_ENTITLEMENTS.includes(key))
  if (missing.length > 0) {
    return (
      `is not signed with ${missing.join(', ')}. Without it the engine runs with its JIT ` +
      'off, about seven times slower (measured, ADR-036 A3).'
    )
  }
  if (extra.length > 0) {
    return (
      `carries entitlements the engine does not need: ${extra.join(', ')}. ` +
      `The engine is signed with ${ENGINE_ENTITLEMENTS.join(', ')} alone (ADR-036 A3); ` +
      'the others were dropped on 2026-10-30.'
    )
  }
  return undefined
}

/** The macOS triple a `build`/`bundle` targets, or undefined for any other target. */
const macTriple = (args: readonly string[]): string | undefined => {
  const explicit = targetFlag(args)
  if (explicit === undefined && process.platform !== 'darwin') return undefined
  const triple = explicit ?? hostTriple()
  return triple.endsWith('apple-darwin') ? triple : undefined
}

/** Whether this run signs: an identity is set (`-` included) and `--no-sign` is absent. */
const signs = (args: readonly string[]): boolean =>
  (process.env.APPLE_SIGNING_IDENTITY ?? '') !== '' && !args.includes('--no-sign')

const macOverlay = (args: readonly string[]): readonly string[] => {
  const triple = macTriple(args)
  if (triple === undefined) return []

  const staged = `sovrium-${triple}`
  const stagedPath = join(SIDECAR_DIR, staged)
  if (!existsSync(stagedPath)) {
    fail(
      `no engine staged at desktop/src-tauri/${staged}. Stage it first with ` +
        '`bun run scripts/build/stage-desktop-sidecar.ts` from the repository root.'
    )
  }

  const problem = signs(args) ? engineEntitlementProblem(entitlementsOf(stagedPath)) : undefined
  if (problem !== undefined) {
    fail(
      `desktop/src-tauri/${staged} ${problem} Sign it with ` +
        'desktop/src-tauri/entitlements.plist and the hardened runtime option before ' +
        'building: Tauri no longer signs the engine, so the signature it carries is the ' +
        'one that ships.'
    )
  }

  const overlay = {
    bundle: {
      externalBin: [],
      macOS: { files: { 'MacOS/sovrium': staged } },
    },
  }
  return ['--config', JSON.stringify(overlay)]
}

/** The test tier's own bundle identifier (`src-tauri/src/scripted_ui.rs`, `SCRIPTED_IDENTIFIER`). */
const SCRIPTED_IDENTIFIER = 'com.sovrium.desktop.scripted'
/** The product name a `scripted-ui` build is given, and so the name of its `.app`. */
const SCRIPTED_PRODUCT_NAME = 'Sovrium Scripted'

/** Whether one feature list (`a,b c`, or `pkg/feature`) names `scripted-ui`. */
const listNamesScriptedUi = (value: string): boolean =>
  value
    .split(/[\s,]+/)
    .some((feature) => feature === 'scripted-ui' || feature.endsWith('/scripted-ui'))

/**
 * Whether `args` turns the `scripted-ui` feature on, on either side of the
 * bare `--`: the Tauri CLI's `--features`/`-f`, and cargo's `--features`/`-F`
 * (spaced, `=` or attached spellings) and `--all-features`, which turns on
 * every feature, this one included.
 */
export const asksForScriptedUi = (args: readonly string[]): boolean =>
  args.some((arg, index) => {
    if (arg === '--all-features') return true
    if (arg === '--features' || arg === '-f' || arg === '-F') {
      return listNamesScriptedUi(args[index + 1] ?? '')
    }
    if (arg.startsWith('--features=')) return listNamesScriptedUi(arg.slice('--features='.length))
    if ((arg.startsWith('-F') || arg.startsWith('-f')) && !arg.startsWith('--') && arg.length > 2) {
      return listNamesScriptedUi(arg.slice(2).replace(/^=/, ''))
    }
    return false
  })

/** The Windows signing keys of a Tauri configuration (`bundle.windows`). */
const WINDOWS_SIGNING_KEYS: readonly string[] = ['certificateThumbprint', 'signCommand']

/**
 * The environment the release workflow signs Windows builds with (Azure
 * Trusted Signing, `.github/workflows/release.yml`).
 */
const WINDOWS_SIGNING_ENV: readonly string[] = [
  'AZURE_CLIENT_ID',
  'AZURE_CLIENT_SECRET',
  'AZURE_TENANT_ID',
]

/** Whether a parsed Tauri configuration carries a Windows signing key with a value. */
export const configSignsWindows = (config: unknown): boolean => {
  if (typeof config !== 'object' || config === null) return false
  const bundle = (config as { readonly bundle?: unknown }).bundle
  if (typeof bundle !== 'object' || bundle === null) return false
  const windows = (bundle as { readonly windows?: unknown }).windows
  if (typeof windows !== 'object' || windows === null) return false
  return WINDOWS_SIGNING_KEYS.some((key) => {
    const value = (windows as Readonly<Record<string, unknown>>)[key]
    return value !== undefined && value !== null && value !== ''
  })
}

/**
 * The configurations a Tauri CLI invocation reads: `tauri.conf.json`, then
 * each `--config`/`-c` value, inline JSON or a file. One that cannot be read
 * is answered as `undefined`, which the caller treats as signing (in doubt,
 * refuse).
 */
const configsOf = (args: readonly string[], readText: (path: string) => string): unknown[] => {
  const parse = (text: string): unknown => {
    try {
      return JSON.parse(text) as unknown
    } catch {
      return undefined
    }
  }
  const read = (path: string): unknown => {
    try {
      return parse(readText(isAbsolute(path) ? path : join(process.cwd(), path)))
    } catch {
      return undefined
    }
  }
  // Only the CLI's own options: a cargo `--config` after the bare `--` is not
  // a Tauri configuration.
  const separator = args.indexOf('--')
  const cliArgs = separator === -1 ? args : args.slice(0, separator)
  const values = cliArgs.flatMap((arg, index) => {
    if (arg === '--config' || arg === '-c') return [cliArgs[index + 1] ?? '']
    if (arg.startsWith('--config=')) return [arg.slice('--config='.length)]
    return []
  })
  return [
    read(join(SIDECAR_DIR, 'tauri.conf.json')),
    ...values.map((value) => (value.trim().startsWith('{') ? parse(value) : read(value))),
  ]
}

/** Why a `scripted-ui` build is refused for its signing, or undefined when it may go on. */
export const scriptedSigningProblem = (
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  readText: (path: string) => string = (path) => readFileSync(path, 'utf8')
): string | undefined => {
  const identity = env.APPLE_SIGNING_IDENTITY ?? ''
  if (identity !== '' && identity !== '-') {
    return 'a `scripted-ui` build is never signed with a real identity: it is a test build.'
  }
  if ((env.TAURI_SIGNING_PRIVATE_KEY ?? '') !== '') {
    return 'a `scripted-ui` build never carries an updater key: it is a test build.'
  }
  if (WINDOWS_SIGNING_ENV.some((name) => (env[name] ?? '') !== '')) {
    return 'a `scripted-ui` build is never signed for Windows: it is a test build.'
  }
  const configs = configsOf(args, readText)
  if (configs.some((config) => config === undefined || configSignsWindows(config))) {
    return (
      'a `scripted-ui` build is never signed for Windows (or its configuration could ' +
      'not be read): it is a test build.'
    )
  }
  return undefined
}

/**
 * The `@desktop-bundle` tier's driver ([internal ref] A1) is a remote-control surface,
 * so a build carrying it must never be one a person could install as Sovrium:
 * it is refused when it would be signed (an Apple identity, a Windows
 * certificate or signing command) or carry an updater key, and it always gets its own identifier (its own single-instance
 * lock, settings folder and website data), its own name, and no `sovrium://`
 * scheme. The driver itself refuses to run under any other identifier.
 */
const scriptedOverlay = (args: readonly string[]): readonly string[] => {
  if (!asksForScriptedUi(args)) return []
  const problem = scriptedSigningProblem(args, process.env)
  if (problem !== undefined) fail(problem)
  const overlay = {
    identifier: SCRIPTED_IDENTIFIER,
    productName: SCRIPTED_PRODUCT_NAME,
    plugins: { 'deep-link': { desktop: { schemes: [] } } },
    bundle: { createUpdaterArtifacts: false },
  }
  return ['--config', JSON.stringify(overlay)]
}

/**
 * The `.app` an unsigned macOS debug build leaves, which this script signs ad
 * hoc once the build succeeds, or undefined when the build is not one.
 */
const debugBundleToSign = (args: readonly string[], scripted: boolean): string | undefined => {
  if (args[0] !== 'build') return undefined
  if (!args.includes('--debug') && !args.includes('-d')) return undefined
  if (args.includes('--no-bundle') || signs(args)) return undefined
  const triple = macTriple(args)
  if (triple === undefined) return undefined
  // A `scripted-ui` build is renamed by its overlay, and so is its `.app`.
  const config = JSON.parse(readFileSync(join(SIDECAR_DIR, 'tauri.conf.json'), 'utf8')) as {
    readonly productName?: string
  }
  const productName = scripted ? SCRIPTED_PRODUCT_NAME : (config.productName ?? 'Sovrium')
  const targetEnv = process.env.CARGO_TARGET_DIR
  const targetDir =
    targetEnv === undefined || targetEnv === ''
      ? join(SIDECAR_DIR, 'target')
      : isAbsolute(targetEnv)
        ? targetEnv
        : join(SIDECAR_DIR, targetEnv)
  const profileDir =
    targetFlag(args) === undefined ? join(targetDir, 'debug') : join(targetDir, triple, 'debug')
  return join(profileDir, 'bundle', 'macos', `${productName}.app`)
}

// Everything after a bare `--` belongs to the runner (cargo), as in
// `tauri build … -- --locked`. The overlay is a CLI option, so it goes BEFORE
// that separator: appended after it, cargo would receive `--config <json>`.
// The feature is looked for on BOTH sides: cargo's own `--features` after the
// separator turns the driver on just as the CLI's does before it.
if (import.meta.main) {
  const args = process.argv.slice(2)
  const separator = args.indexOf('--')
  const cliArgs = separator === -1 ? args : args.slice(0, separator)
  const runnerArgs = separator === -1 ? [] : args.slice(separator)
  const command = cliArgs[0]
  const extra =
    command === 'build' || command === 'bundle'
      ? [...macOverlay(cliArgs), ...scriptedOverlay(args)]
      : []

  const bundle = debugBundleToSign(cliArgs, asksForScriptedUi(args))

  const run = spawnSync(process.execPath, [TAURI_JS, ...cliArgs, ...extra, ...runnerArgs], {
    stdio: 'inherit',
  })
  if (run.status !== 0 || bundle === undefined) process.exit(run.status ?? 1)

  // Outer layer only: `--deep` would strip the nested engine's `allow-jit`.
  const shown = relative(process.cwd(), bundle)
  if (!existsSync(bundle)) {
    fail(
      `the debug build succeeded but left no ${shown} to sign ad hoc. Sign the app it made with ` +
        '`codesign --force --sign - <app>` (never --deep), or macOS refuses its notification ' +
        'permission request (ADR-115 M14).'
    )
  }
  // A sealed bundle needs its nested engine signed. A compiled engine always is
  // (at least linker-signed by Bun); the placeholder script is not, and an app
  // built on it does nothing anyway, so it stays as Tauri made it.
  const nested = join(bundle, 'Contents', 'MacOS', 'sovrium')
  if (spawnSync('codesign', ['-v', nested]).status !== 0) {
    console.warn(
      `desktop/tauri-cli.ts: left ${shown} unsigned: its engine is not signed (the placeholder?), ` +
        'so no signature can seal it. Stage the real engine with --from to get a bundle that ' +
        'can ask for notifications (ADR-115 M14).'
    )
    process.exit(0)
  }
  const signed = spawnSync('codesign', ['--force', '--sign', '-', bundle], { encoding: 'utf8' })
  if (signed.status !== 0) {
    fail(`codesign could not sign ${shown} ad hoc: ${(signed.stderr ?? '').trim()}`)
  }
  console.log(
    `desktop/tauri-cli.ts: signed ${shown} ad hoc (outer layer only), so macOS shows its ` +
      'notification prompt (ADR-115 M14). A .dmg made in the same run keeps the unsigned app.'
  )
  process.exit(0)
}
