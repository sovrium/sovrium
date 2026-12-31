/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  healthUrls,
  parseArgs,
  portFromLock,
  SCRIPTED_UI_MARKER,
  SCRIPTED_UI_MARKERS,
  scriptedUiMarkersIn,
  scriptedUiRefusal,
  shellCandidates,
  smokeDirs,
  smokeEnv,
} from './smoke-desktop-app'

const RUN_DIR = '/tmp/smoke-run'
const options = (overrides: Partial<Parameters<typeof smokeEnv>[0]> = {}) => ({
  exe: '/tmp/Sovrium',
  runDir: RUN_DIR,
  template: 'hello-world',
  readyTimeoutMs: 180_000,
  lockTimeoutMs: 30_000,
  exitTimeoutMs: 30_000,
  ...overrides,
})

describe('parseArgs', () => {
  test('refuses to guess which artefact to test', () => {
    expect(() => parseArgs([], () => RUN_DIR)).toThrow(/--exe/)
  })

  test('defaults everything except the executable', () => {
    const parsed = parseArgs(['--exe', '/tmp/Sovrium'], () => RUN_DIR)
    expect(parsed.runDir).toBe(RUN_DIR)
    expect(parsed.template).toBe('hello-world')
    expect(parsed.readyTimeoutMs).toBeGreaterThan(0)
  })

  test('a malformed budget falls back rather than refusing', () => {
    // The value is an operator convenience; refusing to start over a typo in a
    // timeout turns a slow test into no test.
    const parsed = parseArgs(
      ['--exe', '/tmp/Sovrium', '--ready-timeout-ms', 'soon', '--lock-timeout-ms', '-5'],
      () => RUN_DIR
    )
    expect(parsed.readyTimeoutMs).toBe(180_000)
    expect(parsed.lockTimeoutMs).toBe(30_000)
  })

  test('honours budgets that parse', () => {
    const parsed = parseArgs(
      ['--exe', '/tmp/Sovrium', '--ready-timeout-ms', '5000', '--exit-timeout-ms', '1000'],
      () => RUN_DIR
    )
    expect(parsed.readyTimeoutMs).toBe(5000)
    expect(parsed.exitTimeoutMs).toBe(1000)
  })
})

describe('portFromLock', () => {
  test('reads the port the engine actually bound', () => {
    expect(portFromLock('{"pid":42,"port":5173,"configHash":"a","configPath":"x"}')).toBe(5173)
  })

  test('a half-written lock file is "not yet", never malformed', () => {
    // The engine writes this file while the script is already polling, so a
    // truncated read is ordinary rather than an error.
    expect(portFromLock('{"pid":42,"po')).toBeUndefined()
    expect(portFromLock('')).toBeUndefined()
  })

  test('a lock with no usable port yields nothing', () => {
    expect(portFromLock('{"pid":42}')).toBeUndefined()
    expect(portFromLock('{"pid":42,"port":0}')).toBeUndefined()
    expect(portFromLock('{"pid":42,"port":"5173"}')).toBeUndefined()
  })
})

describe('healthUrls', () => {
  test('tries IPv6 first, because that is what the engine binds on macOS', () => {
    expect(healthUrls(5173)).toEqual([
      'http://[::1]:5173/api/health',
      'http://127.0.0.1:5173/api/health',
    ])
  })

  test('brackets the IPv6 literal', () => {
    // `http://::1:5173/` is not a URL, and the missing brackets are the kind of
    // mistake that only shows up on the platform that binds IPv6.
    expect(healthUrls(1)[0]).toContain('[::1]')
  })
})

describe('smokeEnv', () => {
  const env = smokeEnv(options(), { PATH: '/usr/bin' })

  test('redirects every user-writable location into the run directory', () => {
    // A smoke test that wrote into the developer's real settings store would be
    // a worse bug than the one it is looking for.
    for (const name of [
      'HOME',
      'USERPROFILE',
      'XDG_CONFIG_HOME',
      'XDG_DATA_HOME',
      'XDG_CACHE_HOME',
      'APPDATA',
      'LOCALAPPDATA',
    ]) {
      expect(env[name]).toStartWith(join(RUN_DIR, 'home'))
    }
  })

  test('arms the shell self-test and names the run directory', () => {
    expect(env['SOVRIUM_DESKTOP_SMOKE']).toBe('1')
    expect(env['SOVRIUM_DESKTOP_SMOKE_DIR']).toBe(RUN_DIR)
    expect(env['SOVRIUM_DESKTOP_SMOKE_TEMPLATE']).toBe('hello-world')
  })

  test('opts into the dev encryption key, or the engine refuses to boot', () => {
    expect(env['SOVRIUM_ALLOW_DEV_KEY']).toBe('1')
  })

  test('keeps the inherited environment', () => {
    expect(env['PATH']).toBe('/usr/bin')
  })
})

describe('smokeDirs', () => {
  const env = smokeEnv(options(), { PATH: '/usr/bin' })
  const dirs = smokeDirs(env)

  // The pairing this file exists to hold: a redirected location must be created.
  // `SHGetKnownFolderPath` VERIFIES that a known folder exists unless
  // KF_FLAG_DONT_VERIFY is passed, and `dirs` passes 0 — so
  // `%USERPROFILE%`-relative LocalAppData resolving to an absent directory
  // returns no path at all, and tauri-plugin-log's default target fails the
  // whole plugin before it can create anything.
  test('names every redirected location in the environment', () => {
    for (const name of [
      'HOME',
      'USERPROFILE',
      'XDG_CONFIG_HOME',
      'XDG_DATA_HOME',
      'XDG_CACHE_HOME',
      'APPDATA',
      'LOCALAPPDATA',
    ]) {
      expect(dirs).toContain(env[name] as string)
    }
  })

  test('includes the Windows profile subdirectories, not just the profile root', () => {
    // The specific omission that produced `PluginInitialization("log", "unknown
    // path")`: `home` existed and `home/AppData/Local` did not.
    expect(dirs).toContain(join(RUN_DIR, 'home', 'AppData', 'Local'))
    expect(dirs).toContain(join(RUN_DIR, 'home', 'AppData', 'Roaming'))
  })

  test('deduplicates — HOME and USERPROFILE are the same directory', () => {
    expect(new Set(dirs).size).toBe(dirs.length)
    expect(dirs).toHaveLength(6)
  })

  test('drops a variable the environment does not carry', () => {
    const { LOCALAPPDATA: _dropped, ...without } = env
    expect(smokeDirs(without)).not.toContain(join(RUN_DIR, 'home', 'AppData', 'Local'))
  })
})

// ---------------------------------------------------------------------------
// The scripted test driver never ships (ADR-015 A1)
// ---------------------------------------------------------------------------

const REPO = join(import.meta.dir, '..', '..')
const read = (path: string): string => readFileSync(join(REPO, path), 'utf8')

describe('scriptedUiRefusal: the shipped-artefact scan', () => {
  test('refuses an executable that carries the driver marker', () => {
    const bytes = new TextEncoder().encode(`\0\0junk${SCRIPTED_UI_MARKER}junk\0`)
    expect(scriptedUiRefusal('/x/sovrium-desktop', bytes)).toContain('scripted test driver')
  })

  test('refuses on each of the other marks alone', () => {
    for (const marker of ['__sovriumScripted', 'com.sovrium.desktop.scripted']) {
      const bytes = new TextEncoder().encode(`\0junk${marker}junk\0`)
      expect(scriptedUiRefusal('/x/sovrium-desktop', bytes)).toContain(marker)
      expect(scriptedUiMarkersIn(bytes)).toEqual([marker])
    }
  })

  test('passes an executable without it', () => {
    const bytes = new TextEncoder().encode(
      '\0\0SOVRIUM_DESKTOP_SMOKE\0SOVRIUM_DESKTOP_SCRIPT\0com.sovrium.desktop\0__sovrium\0'
    )
    expect(scriptedUiRefusal('/x/sovrium-desktop', bytes)).toBeUndefined()
  })

  test('the other marks are the ones the Rust driver and the build wrapper use', () => {
    const driver = read('desktop/src-tauri/src/scripted_ui.rs')
    expect(SCRIPTED_UI_MARKERS).toHaveLength(3)
    expect(driver).toContain('window.__sovriumScripted')
    expect(driver).toContain(
      'pub const SCRIPTED_IDENTIFIER: &str = "com.sovrium.desktop.scripted";'
    )
    expect(read('desktop/tauri-cli.ts')).toContain(
      "const SCRIPTED_IDENTIFIER = 'com.sovrium.desktop.scripted'"
    )
    const others = readdirSync(join(REPO, 'desktop', 'src-tauri', 'src'))
      .filter((name) => name.endsWith('.rs') && name !== 'scripted_ui.rs')
      .filter((name) => {
        const text = read(`desktop/src-tauri/src/${name}`)
        return SCRIPTED_UI_MARKERS.some((marker) => text.includes(marker))
      })
    expect(others).toEqual([])
  })

  test('the marker is the constant the Rust driver declares, and only that module declares it', () => {
    expect(read('desktop/src-tauri/src/scripted_ui.rs')).toContain(
      `pub const MARKER: &str = "${SCRIPTED_UI_MARKER}";`
    )
    const others = readdirSync(join(REPO, 'desktop', 'src-tauri', 'src'))
      .filter((name) => name.endsWith('.rs') && name !== 'scripted_ui.rs')
      .filter((name) => read(`desktop/src-tauri/src/${name}`).includes(SCRIPTED_UI_MARKER))
    expect(others).toEqual([])
  })

  test('scans the shell behind an extracted AppImage, not only its launcher', () => {
    expect(shellCandidates('/r/AppRun')).toEqual(['/r/AppRun', '/r/usr/bin/sovrium-desktop'])
    expect(shellCandidates('/a/Sovrium.app/Contents/MacOS/Sovrium')).toEqual([
      '/a/Sovrium.app/Contents/MacOS/Sovrium',
      '/a/Sovrium.app/Contents/Info.plist',
    ])
    expect(shellCandidates('/b/sovrium-desktop.exe')).toEqual(['/b/sovrium-desktop.exe'])
  })
})

describe('no shipping configuration enables the scripted driver', () => {
  test('the crate compiles the driver only behind the opt-in `scripted-ui` feature', () => {
    const cargo = read('desktop/src-tauri/Cargo.toml')
    expect(cargo).toMatch(/^\[features\]\s*$/m)
    expect(cargo).toMatch(/^default = \[\]$/m)
    expect(cargo).toMatch(/^scripted-ui = \[\]$/m)
    const lib = read('desktop/src-tauri/src/lib.rs')
    expect(lib).toContain('#[cfg(feature = "scripted-ui")]\npub mod scripted_ui;')
    // Every mention of the module in lib.rs sits under the feature gate.
    const lines = lib.split('\n')
    lines.forEach((line, index) => {
      if (/scripted_ui::/.test(line) || /mod scripted_ui/.test(line)) {
        const gate = lines.slice(Math.max(0, index - 3), index).join('\n')
        expect(gate).toContain('#[cfg(feature = "scripted-ui")]')
      }
    })
  })

  test('no release workflow, release script or app config names the feature', () => {
    const files = [
      '.github/workflows/release.yml',
      ...readdirSync(join(REPO, 'scripts', 'release'), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && !entry.name.endsWith('.test.ts'))
        .map((entry) => join(entry.parentPath, entry.name).slice(REPO.length + 1)),
      'desktop/src-tauri/tauri.conf.json',
      'desktop/package.json',
    ]
    const naming = files.filter((file) => /scripted-ui|scripted_ui/.test(read(file)))
    expect(naming).toEqual([])
  })

  test('a workflow names the feature only to run the unit tests, which build no artefact', () => {
    // `cargo test` compiles the driver and runs its tests; it produces no app,
    // installer or executable that leaves the runner. Any other mention outside
    // a comment (a `tauri build`, a `cargo build`, an environment value) fails.
    const workflows = readdirSync(join(REPO, '.github', 'workflows')).map(
      (n) => `.github/workflows/${n}`
    )
    const testOnly =
      /^\s*run: cargo test --manifest-path desktop\/src-tauri\/Cargo\.toml --locked --features scripted-ui$/
    const offending = workflows.flatMap((file) =>
      read(file)
        .split('\n')
        .filter((line) => /scripted-ui|scripted_ui/.test(line))
        .filter((line) => !/^\s*#/.test(line) && !testOnly.test(line))
        .map((line) => `${file}: ${line.trim()}`)
    )
    expect(offending).toEqual([])
  })

  test('the build wrapper gives a scripted build its own identity and refuses to sign it', () => {
    const cli = read('desktop/tauri-cli.ts')
    expect(cli).toContain("const SCRIPTED_IDENTIFIER = 'com.sovrium.desktop.scripted'")
    expect(cli).toContain('is never signed with a real identity')
    expect(cli).toContain('TAURI_SIGNING_PRIVATE_KEY')
    // The Rust side refuses to arm under any other identifier.
    expect(read('desktop/src-tauri/src/scripted_ui.rs')).toContain(
      'pub const SCRIPTED_IDENTIFIER: &str = "com.sovrium.desktop.scripted";'
    )
    expect(read('desktop/src-tauri/tauri.conf.json')).toContain(
      '"identifier": "com.sovrium.desktop"'
    )
  })
})
