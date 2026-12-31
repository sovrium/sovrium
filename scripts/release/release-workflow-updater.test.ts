/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The updater chain of `.github/workflows/release.yml`, run step by step.
 *
 * Four jobs hold one list of payloads in four places: `build-desktop` stages
 * them, `sign-release` signs them, `assemble-updater-manifest` names them in
 * `latest.json` and `publish-release` requires that file. A payload missing
 * from one of the four is an installed app that can never update, and the
 * workflow only runs on a real tag. So each step's script is taken from the
 * YAML itself and run under bash, with `bun`, `gh`, `curl` and `sleep` stubbed
 * on PATH: what is asserted is the text the release will execute.
 *
 * The same goes for what a red desktop lane does: it blocks publication, unless
 * the `release` environment's variable names this very tag, and then only the
 * platforms that built are in `latest.json`.
 */

import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'

interface Step {
  readonly name?: string
  readonly run?: string
}
interface Job {
  readonly if?: string
  readonly needs?: readonly string[]
  readonly outputs?: Readonly<Record<string, string>>
  readonly steps?: readonly Step[]
}

const WORKFLOW = join(import.meta.dir, '../../.github/workflows/release.yml')
const { jobs } = Bun.YAML.parse(readFileSync(WORKFLOW, 'utf8')) as {
  readonly jobs: Readonly<Record<string, Job>>
}

const VERSION = '9.8.7'
const TAG = `v${VERSION}`
const LANES: Readonly<Record<string, string>> = {
  'mac-arm64': 'aarch64-apple-darwin',
  'mac-x64': 'x86_64-apple-darwin',
  'windows-x64': 'x86_64-pc-windows-msvc',
  'linux-x64': 'x86_64-unknown-linux-gnu',
}

/** Every key an installed app may look up, and the one file it can install. */
const PAYLOADS: Readonly<Record<string, string>> = {
  'darwin-aarch64': `Sovrium-${VERSION}-mac-arm64.app.tar.gz`,
  'darwin-x86_64': `Sovrium-${VERSION}-mac-x64.app.tar.gz`,
  'windows-x86_64': `Sovrium-${VERSION}-windows-x64-setup.exe`,
  'linux-x86_64': `Sovrium-${VERSION}-linux-x64.AppImage`,
  'linux-x86_64-deb': `sovrium-${VERSION}-linux-amd64.deb`,
}

// Each step forks dozens of small processes, which is slow on a loaded machine.
setDefaultTimeout(60_000)

const ASSETS = Object.values(PAYLOADS)
const isWindows = (asset: string): boolean => asset.includes('windows')
/** The updater payloads left when the Windows lane is red. */
const WITHOUT_WINDOWS = ASSETS.filter((asset) => !isWindows(asset))

const scratch: string[] = []

afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'sovrium-release-updater-'))
  scratch.push(dir)
  return dir
}

const write = (path: string, content: string): void => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

/** A step's script, with every `${{ … }}` replaced; an unknown one throws. */
const scriptOf = (
  job: string,
  step: string,
  matrix: Readonly<Record<string, string>> = {}
): string => {
  const run = jobs[job]?.steps?.find(({ name }) => name === step)?.run
  if (run === undefined) throw new Error(`release.yml has no step "${step}" in ${job}`)
  const values: Readonly<Record<string, string>> = {
    'github.ref_name': TAG,
    'github.repository': 'sovrium/sovrium',
    'steps.version.outputs.version': VERSION,
    ...matrix,
  }
  return run.replace(/\$\{\{\s*(.+?)\s*\}\}/g, (_, expression: string) => {
    const value = values[expression]
    if (value === undefined) throw new Error(`No value for \${{ ${expression} }}`)
    return value
  })
}

/** Run a step's script as GitHub does (`bash -e`), with `stubs` first on PATH. */
const runStep = (
  cwd: string,
  script: string,
  stubs: Readonly<Record<string, string>> = {},
  env: Readonly<Record<string, string>> = {}
) => {
  const bin = tempDir()
  for (const [name, body] of Object.entries(stubs)) {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  const output = join(tempDir(), 'github-output')
  const summary = join(tempDir(), 'github-summary')
  writeFileSync(output, '')
  writeFileSync(summary, '')
  const result = Bun.spawnSync(['bash', '-e', '-c', script], {
    cwd,
    env: {
      PATH: `${bin}:${process.env['PATH'] ?? ''}`,
      RUNNER_TEMP: cwd,
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: summary,
      GITHUB_REF_NAME: TAG,
      GITHUB_RUN_ID: '4242',
      GITHUB_TRIGGERING_ACTOR: 'someone',
      ...env,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  return {
    exitCode: result.exitCode,
    log: `${result.stdout.toString()}${result.stderr.toString()}`,
    output: readFileSync(output, 'utf8'),
    summary: readFileSync(summary, 'utf8'),
  }
}

/** Stage one lane's payloads from a fake bundle; returns their names. */
const stagePayloads = (slug: string): readonly string[] => {
  const cwd = tempDir()
  const target = LANES[slug]!
  const bundle = join(cwd, 'desktop/src-tauri/target', target, 'release/bundle')
  for (const file of [
    'dmg/Sovrium.dmg',
    'macos/Sovrium.app.tar.gz',
    'nsis/Sovrium-setup.exe',
    'appimage/Sovrium.AppImage',
    'deb/Sovrium.deb',
  ]) {
    write(join(bundle, file), file)
  }
  const script = scriptOf('build-desktop', 'Name the assets', {
    'matrix.slug': slug,
    'matrix.rust-target': target,
  })
  const { exitCode, log } = runStep(cwd, script)
  if (exitCode !== 0) throw new Error(log)
  return readdirSync(join(cwd, 'updater'))
}

/** Signs what the two signers are asked to sign, and refuses a missing file. */
const SIGNER_STUB = `for ARG in "$@"; do
  case "$ARG" in
    updater/*|installers/*) [ -f "$ARG" ] || { echo "No such payload: $ARG"; exit 1; }; printf 'signed:%s' "$ARG" > "$ARG.sig" ;;
  esac
done`

/** Run one of `sign-release`'s two desktop steps over the files that were staged. */
const signStep = (
  step: string,
  dir: string,
  staged: readonly string[],
  env: Readonly<Record<string, string>>
) => {
  const cwd = tempDir()
  for (const file of staged) write(join(cwd, dir, file), file)
  const result = runStep(cwd, scriptOf('sign-release', step), { bun: SIGNER_STUB }, env)
  const signed = existsSync(join(cwd, dir))
    ? readdirSync(join(cwd, dir)).filter((file) => file.endsWith('.sig'))
    : []
  return { ...result, signed: signed.map((file) => file.slice(0, -'.sig'.length)).toSorted() }
}

const signPayloads = (staged: readonly string[], env: Readonly<Record<string, string>>) =>
  signStep('Sign the updater payloads', 'updater', staged, env)

const signInstallers = (staged: readonly string[], desktop: string) =>
  signStep('Sign the desktop installers', 'installers', staged, { DESKTOP_RESULT: desktop })

const writeManifest = (assets: readonly string[], complete = 'true') => {
  const cwd = tempDir()
  for (const asset of assets) write(join(cwd, 'sigs', `${asset}.sig`), `sig of ${asset}`)
  const script = scriptOf('assemble-updater-manifest', 'Write latest.json')
  return { cwd, ...runStep(cwd, script, {}, { COMPLETE: complete }) }
}

const platformsOf = (cwd: string): readonly string[] =>
  Object.keys(
    (
      JSON.parse(readFileSync(join(cwd, 'latest.json'), 'utf8')) as {
        readonly platforms: Readonly<Record<string, unknown>>
      }
    ).platforms
  )

describe('release.yml: the updater payloads', () => {
  test('the lanes stage exactly the payloads the manifest names', () => {
    const staged = Object.keys(LANES).flatMap(stagePayloads)
    expect(staged.toSorted()).toEqual(Object.values(PAYLOADS).toSorted())
  })

  test('every staged payload is signed', () => {
    const { exitCode, output, signed } = signPayloads(ASSETS, {
      DESKTOP_RESULT: 'success',
      TAURI_SIGNING_PRIVATE_KEY: 'stub',
    })
    expect(exitCode).toBe(0)
    expect(output).toContain('updater=true')
    expect(signed).toEqual(ASSETS.toSorted())
  })

  test('an absent updater key fails the job when there are installers', () => {
    const { exitCode, log } = signPayloads([], { DESKTOP_RESULT: 'success' })
    expect(exitCode).toBe(1)
    expect(log).toContain('TAURI_SIGNING_PRIVATE_KEY is not set')
  })

  test('a payload a green lane dropped fails the signer', () => {
    const { exitCode, log } = signPayloads(WITHOUT_WINDOWS, {
      DESKTOP_RESULT: 'success',
      TAURI_SIGNING_PRIVATE_KEY: 'stub',
    })
    expect(exitCode).toBe(1)
    expect(log).toContain('No such payload')
  })

  test('after a red lane, what the others produced is signed', () => {
    const { exitCode, output, signed } = signPayloads(WITHOUT_WINDOWS, {
      DESKTOP_RESULT: 'failure',
      TAURI_SIGNING_PRIVATE_KEY: 'stub',
    })
    expect(exitCode).toBe(0)
    expect(output).toContain('updater=true')
    expect(signed).toEqual(WITHOUT_WINDOWS.toSorted())
  })

  test('after a red lane, the installers of the others are signed under both names', () => {
    const { exitCode, signed } = signInstallers([`Sovrium-${VERSION}-mac-arm64.dmg`], 'failure')
    expect(exitCode).toBe(0)
    expect(signed).toEqual([`Sovrium-${VERSION}-mac-arm64.dmg`, 'Sovrium-mac-arm64.dmg'])
    expect(signInstallers([`Sovrium-${VERSION}-mac-arm64.dmg`], 'success').exitCode).toBe(1)
  })

  test('no green desktop lane leaves the engine signatures alone', () => {
    const { exitCode, output } = signPayloads([], { DESKTOP_RESULT: 'failure' })
    expect(exitCode).toBe(0)
    expect(output).toContain('updater=false')
    expect(signInstallers([], 'failure').exitCode).toBe(0)
  })

  test('latest.json gives each installed form the file it can install', () => {
    const { cwd, exitCode } = writeManifest(Object.values(PAYLOADS))
    expect(exitCode).toBe(0)
    const manifest = JSON.parse(readFileSync(join(cwd, 'latest.json'), 'utf8')) as {
      readonly version: string
      readonly platforms: Readonly<Record<string, unknown>>
    }
    expect(manifest.version).toBe(VERSION)
    expect(manifest.platforms).toEqual(
      Object.fromEntries(
        Object.entries(PAYLOADS).map(([key, asset]) => [
          key,
          {
            signature: `sig of ${asset}`,
            url: `https://github.com/sovrium/sovrium/releases/download/${TAG}/${asset}`,
          },
        ])
      )
    )
  })

  test.each(Object.values(PAYLOADS))(
    'no manifest is written without the signature of %s',
    (gone) => {
      const { cwd, exitCode, log } = writeManifest(
        Object.values(PAYLOADS).filter((asset) => asset !== gone)
      )
      expect(exitCode).toBe(1)
      expect(log).toContain(`MISSING: sigs/${gone}.sig`)
      expect(existsSync(join(cwd, 'latest.json'))).toBe(false)
    }
  )

  test('after a red lane, latest.json names the platforms that built', () => {
    const { cwd, exitCode, log } = writeManifest(WITHOUT_WINDOWS, 'false')
    expect(exitCode).toBe(0)
    expect(log).toContain('LEFT OUT: windows-x86_64')
    expect(platformsOf(cwd)).toEqual(Object.keys(PAYLOADS).filter((key) => !isWindows(key)))
  })

  test('the manifest is complete only when every desktop lane succeeded', () => {
    expect(jobs['sign-release']?.outputs?.['complete']).toBe(
      "${{ needs.build-desktop.result == 'success' }}"
    )
  })
})

const isDesktop = (asset: string): boolean =>
  /\.(dmg|AppImage|deb|exe)(\.sig)?$/.test(asset) || asset === 'latest.json'

describe('release.yml: what publish-release accepts', () => {
  const script = scriptOf('publish-release', 'Verify all binary assets present')

  /** The step against a draft holding `assets`. */
  const verify = (assets: readonly string[], env: Readonly<Record<string, string>>) =>
    runStep(tempDir(), script, { gh: `printf '%s\\n' ${assets.join(' ')}` }, env)

  const GREEN = { DESKTOP_RESULT: 'success', UPDATER: 'true' }
  const RED = { DESKTOP_RESULT: 'failure', UPDATER: 'true' }
  const OVERRIDDEN = { ...RED, OVERRIDE: TAG }

  /** A whole draft: what the step says is missing from an empty one. */
  const draft = (): readonly string[] =>
    [...verify([], GREEN).log.matchAll(/^MISSING: (.+)$/gm)].map((match) => match[1]!)

  test('every lane green publishes, and latest.json is required', () => {
    const all = draft()
    const { exitCode, summary } = verify(all, GREEN)
    expect(exitCode).toBe(0)
    expect(summary).toBe('')
    const without = verify(
      all.filter((asset) => asset !== 'latest.json'),
      GREEN
    )
    expect(without.exitCode).toBe(1)
    expect(without.log).toContain('MISSING: latest.json')
  })

  test.each(['failure', 'cancelled', 'skipped'])('a desktop result of %s blocks', (result) => {
    const { exitCode, log } = verify(draft(), { ...RED, DESKTOP_RESULT: result })
    expect(exitCode).toBe(1)
    expect(log).toContain(`${TAG} stays a draft`)
    expect(log).toContain('gh run rerun 4242')
    expect(log).toContain(`RELEASE_WITHOUT_FAILED_DESKTOP of the release environment to ${TAG}`)
  })

  test.each(['', 'true', 'v9.8.6', VERSION])('an override of "%s" does not apply', (override) => {
    expect(verify(draft(), { ...RED, OVERRIDE: override }).exitCode).toBe(1)
  })

  test('the override publishes the platforms that built, and says what is missing', () => {
    const { exitCode, log, summary } = verify(
      draft().filter((asset) => !asset.endsWith('.exe') && !asset.endsWith('.exe.sig')),
      OVERRIDDEN
    )
    expect(exitCode).toBe(0)
    expect(log).toContain('::warning::')
    expect(summary).toContain(`RELEASE_WITHOUT_FAILED_DESKTOP=${TAG}`)
    expect(summary).toContain('run by someone')
    expect(summary.match(/^- `.+`$/gm)).toEqual([
      `- \`Sovrium-${VERSION}-windows-x64-setup.exe\``,
      '- `Sovrium-windows-x64-setup.exe`',
    ])
  })

  test('the override still requires the partial manifest and every signature', () => {
    const partial = draft().filter((asset) => !asset.endsWith('.exe.sig'))
    const { exitCode, log, summary } = verify(
      partial.filter((asset) => asset !== 'latest.json'),
      OVERRIDDEN
    )
    expect(exitCode).toBe(1)
    expect(log).toContain('MISSING: latest.json')
    expect(log).toContain('MISSING: Sovrium-windows-x64-setup.exe.sig')
    expect(summary).toBe('')
  })

  test('the override with no green desktop lane publishes the engine alone', () => {
    const { exitCode, summary } = verify(
      draft().filter((asset) => !isDesktop(asset)),
      { ...OVERRIDDEN, UPDATER: 'false' }
    )
    expect(exitCode).toBe(0)
    expect(summary).toContain('There is no `latest.json`')
  })

  test('the override never waives an engine archive', () => {
    const { exitCode, log } = verify(
      draft().filter((asset) => asset !== `sovrium-${VERSION}-linux-x64.tar.gz`),
      OVERRIDDEN
    )
    expect(exitCode).toBe(1)
    expect(log).toContain(`MISSING: sovrium-${VERSION}-linux-x64.tar.gz`)
  })
})

/** curl serves the release's manifest from its Nth call on, an older one before. */
const curlFrom = (call: number): string => `echo x >> calls
OUT="\${@: -1}"
if [ "$(wc -l < calls)" -ge ${call} ]; then cp released-latest.json "$OUT"; else printf '{"version":"1.0.0"}' > "$OUT"; fi`

describe('release.yml: the served updater manifest', () => {
  const script = scriptOf(
    'verify-updater-manifest',
    'Compare the served latest.json with the released one'
  )
  const GH = `printf '{"version":"${VERSION}"}' > released-latest.json`

  test('waits for the address to follow the release', () => {
    const cwd = tempDir()
    const { exitCode, log } = runStep(cwd, script, { gh: GH, curl: curlFrom(3), sleep: ':' })
    expect(exitCode).toBe(0)
    expect(log).toContain('Attempt 2/10')
    expect(log).toContain(`serves ${TAG}'s latest.json`)
  })

  test('an address left on an older release fails, naming what it serves', () => {
    const cwd = tempDir()
    const { exitCode, log } = runStep(cwd, script, { gh: GH, curl: curlFrom(99), sleep: ':' })
    expect(exitCode).toBe(1)
    expect(log).toContain('last seen: version 1.0.0')
    expect(readFileSync(join(cwd, 'calls'), 'utf8').trim().split('\n')).toHaveLength(10)
  })

  test('an address that cannot be read fails', () => {
    const { exitCode, log } = runStep(tempDir(), script, { gh: GH, curl: 'exit 22', sleep: ':' })
    expect(exitCode).toBe(1)
    expect(log).toContain('last seen: nothing')
  })

  test('reads the address compiled into the app', () => {
    const conf = JSON.parse(
      readFileSync(join(import.meta.dir, '../../desktop/src-tauri/tauri.conf.json'), 'utf8')
    ) as { readonly plugins: { readonly updater: { readonly endpoints: readonly string[] } } }
    expect(conf.plugins.updater.endpoints).toHaveLength(1)
    expect(script).toContain(`URL="${conf.plugins.updater.endpoints[0]}"`)
  })

  test('compares an incomplete manifest like a complete one', () => {
    const cwd = tempDir()
    const partial = writeManifest(WITHOUT_WINDOWS, 'false').cwd
    const gh = `cp '${join(partial, 'latest.json')}' released-latest.json`
    const { exitCode } = runStep(cwd, script, { gh, curl: curlFrom(1), sleep: ':' })
    expect(exitCode).toBe(0)
  })

  test('runs for a published release that has a manifest, and is skipped without one', () => {
    const job = jobs['verify-updater-manifest']
    expect(job?.needs).toEqual(['sign-release', 'publish-release'])
    expect(job?.if).toBe(
      "${{ !cancelled() && needs.sign-release.outputs.updater == 'true' && needs.publish-release.result == 'success' }}"
    )
  })
})
