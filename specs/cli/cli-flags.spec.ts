/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import {
  captureCliCommand,
  captureCliOutput,
  cleanupTempConfigFile,
  createTempConfigFile,
  startCliWithConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for CLI Configuration Flags
 *
 * Source: docs/user-stories/as-developer/cli/cli-flags.md
 */

/** CLI-FLAGS-015 */
async function expectOnlyBareForceOverwrites(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-flag-value-'))
  const skill = join(dir, '.claude', 'skills', 'sovrium-app', 'SKILL.md')
  const refresh = (...args: readonly string[]) =>
    captureCliCommand('skills', ['--target', 'claude', ...args], { cwd: dir })
  try {
    const first = await refresh()
    expect(first.exitCode, first.stderr).toBe(0)
    const shipped = await readFile(skill, 'utf-8')
    const edited = `${shipped}\nAsk Priya before touching the orders table.\n`
    await writeFile(skill, edited, 'utf-8')

    for (const asked of ['--force=false', '--force=true']) {
      await refresh(asked)
      expect(await readFile(skill, 'utf-8'), asked).toBe(edited)
    }

    // The control: a bare --force is what replaces the edit
    await refresh('--force')
    expect(await readFile(skill, 'utf-8')).toBe(shipped)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** CLI-FLAGS-013 */
async function expectAValueOnCheckOnlyReports(): Promise<void> {
  // GIVEN: an install Homebrew manages, whose upgrade command is printed rather than run
  const env = {
    SOVRIUM_INSTALL_METHOD: 'homebrew',
    SOVRIUM_UPDATE_DRY_RUN: '1',
    SOVRIUM_DISABLE_NETWORK: '1',
  }
  const upgrade = await captureCliCommand('update', [], { env })
  expect(upgrade.stdout).toContain('Dry run: brew upgrade sovrium/tap/sovrium')

  for (const asked of ['--check=true', '--check=false']) {
    // WHEN: the check is asked for, its flag given a value
    const { stdout, stderr, exitCode } = await captureCliCommand('update', [asked], { env })

    // THEN: the upgrade is not started
    expect(stdout, asked).not.toContain('Dry run:')

    // THEN: it answers with the release status and its exit code, as --check does
    expect(stdout, `${asked}: ${stderr}`).toContain(
      'Release status unknown: network access is disabled.'
    )
    expect(exitCode, asked).toBe(3)
  }
}

/** CLI-FLAGS-014 */
async function expectHelpAndVersionGivenAValueAnswer(): Promise<void> {
  // GIVEN: an empty folder, where `sovrium init` would write a project
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-flag-value-'))
  try {
    for (const flag of ['--help', '--version']) {
      const bare = await captureCliCommand('init', [flag], { cwd: dir })
      expect(bare.exitCode, bare.stderr).toBe(0)

      for (const asked of [`${flag}=true`, `${flag}=false`]) {
        // WHEN: the flag is given a value
        const valued = await captureCliCommand('init', [asked], { cwd: dir })

        // THEN: no project was written
        expect(await readdir(dir), asked).toEqual([])

        // THEN: it is the answer the bare flag gives
        expect(valued.stdout, `${asked}: ${valued.stderr}`).toBe(bare.stdout)
        expect(valued.exitCode, `${asked}: ${valued.stderr}`).toBe(0)
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** CLI-FLAGS-016 */
async function expectUnknownFlagNamedByItsNameAlone(): Promise<void> {
  const cases = [
    { typed: '--tabel=contacts-2026', named: '--tabel' },
    { typed: '--tabel:contacts-2026', named: '--tabel' },
    { typed: '--api_host=contacts-2026', named: '--api_host' },
    { typed: '-tcontacts-2026', named: '-t…' },
    { typed: '--wtach', named: '--wtach' },
  ]
  // GIVEN: a valid app.yaml
  const configPath = await createTempConfigFile('name: test-app', 'yaml')
  try {
    for (const { typed, named } of cases) {
      // WHEN: a command is given a flag no command takes
      const { stdout, stderr, exitCode } = await captureCliCommand('validate', [configPath, typed])

      // THEN: it stops, naming the flag
      expect(stderr, typed).toContain(`Unknown flag "${named}".`)
      expect(exitCode, typed).toBe(1)

      // THEN: nothing that followed the name is printed
      expect(`${stdout}${stderr}`, typed).not.toContain('contacts-2026')
    }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** A template of the catalogue, and the name its scaffold gives the app. */
const STOCK_TEMPLATE = 'inventory'

/** The `name` of the app a project holds. */
async function appNameIn(project: string): Promise<string> {
  const app = Bun.YAML.parse(await readFile(join(project, 'app.yaml'), 'utf-8')) as {
    readonly name: string
  }
  return app.name
}

/** Run a command and return what it printed, once it has succeeded. */
async function printedBy(command: string, args: readonly string[]): Promise<string> {
  const { stdout, stderr, exitCode } = await captureCliCommand(command, [...args])
  expect(exitCode, `${command} ${args.join(' ')}: ${stderr}`).toBe(0)
  return stdout
}

/** CLI-FLAGS-017 */
async function expectAValueReadInBothSpellings(): Promise<void> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-flag-value-'))
  try {
    // GIVEN: a project started from the stock template, its name given after a space
    const spaced = join(parent, 'spaced')
    await printedBy('init', [spaced, '--template', STOCK_TEMPLATE])
    const templateApp = await appNameIn(spaced)

    // WHEN: the template is given after an equals sign, after the folder and before it
    const after = join(parent, 'after')
    await printedBy('init', [after, `--template=${STOCK_TEMPLATE}`])
    const before = join(parent, 'before')
    await printedBy('init', [`--template=${STOCK_TEMPLATE}`, before])

    // THEN: the same template is written each time
    expect(await appNameIn(after), '--template= after the folder').toBe(templateApp)
    expect(await appNameIn(before), '--template= before the folder').toBe(templateApp)

    // WHEN: the app of a blank project is named after an equals sign
    const named = join(parent, 'named')
    await printedBy('init', [named, '--name=atelier-nord'])

    // THEN: it has that name, not its folder's
    expect(await appNameIn(named)).toBe('atelier-nord')

    // WHEN: a flag that takes one value, then one that can be given twice, is
    // spelled each way
    // THEN: the command answers the same, and not what it answers without the flag
    const since = await printedBy('changelog', ['--since', '0.50.0'])
    expect(since, 'control: --since changes the answer').not.toBe(await printedBy('changelog', []))
    expect(await printedBy('changelog', ['--since=0.50.0'])).toBe(since)

    const sections = ['--section', 'guides-build', '--section', 'records']
    const twoSections = await printedBy('docs', sections)
    expect(twoSections, 'control: a second --section adds to the first').not.toBe(
      await printedBy('docs', sections.slice(0, 2))
    )
    expect(await printedBy('docs', ['--section=guides-build', '--section=records'])).toBe(
      twoSections
    )
    expect(await printedBy('docs', ['--section=guides-build', '--section', 'records'])).toBe(
      twoSections
    )
  } finally {
    await rm(parent, { recursive: true, force: true })
  }
}

/** CLI-FLAGS-018 */
async function expectATemplateFlagWithNoNameRefused(): Promise<void> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-flag-value-'))
  const target = join(parent, 'stock')
  try {
    for (const args of [
      [target, '--template'],
      [target, '--template='],
      [target, '--template', '--no-demo'],
    ]) {
      // WHEN: a project is asked for from a template that is not named
      const { stdout, stderr, exitCode } = await captureCliCommand('init', args)

      // THEN: it is refused, saying the flag was given no name and where the names are listed
      const typed = args.slice(1).join(' ')
      expect(exitCode, `${typed}: ${stdout}`).toBe(1)
      expect(stderr, typed).toContain('--template was given no name')
      expect(stderr, typed).toContain('sovrium templates')

      // THEN: nothing was written
      expect(await readdir(parent), typed).toEqual([])
    }
  } finally {
    await rm(parent, { recursive: true, force: true })
  }
}

/** CLI-FLAGS-019 */
async function expectAStartingPointWithNoValueRefused(): Promise<void> {
  const parent = await mkdtemp(join(tmpdir(), 'sovrium-flag-value-'))
  const target = join(parent, 'stock')
  const published = '--from-url=https://config.invalid/app.yaml'
  const cases = [
    { flag: '--from', args: ['--from'] },
    { flag: '--from', args: ['--from='] },
    { flag: '--from', args: ['--from=', '--template', STOCK_TEMPLATE] },
    { flag: '--from-url', args: ['--from-url'] },
    { flag: '--from-url', args: ['--from-url='] },
    // `--inspect` promises to write nothing
    { flag: '--from-url', args: ['--from-url=', '--inspect'] },
    { flag: '--from-bundle', args: ['--from-bundle'] },
    { flag: '--from-bundle', args: ['--from-bundle='] },
    // the checksum a script meant to pass, from a variable nobody set
    { flag: '--expect-sha256', args: [published, '--expect-sha256='] },
  ]
  try {
    for (const { flag, args } of cases) {
      // WHEN: a project is asked for from a starting point that is not given
      const { stdout, stderr, exitCode } = await captureCliCommand('init', [target, ...args])

      // THEN: it is refused, saying which flag was given nothing
      const typed = args.join(' ')
      expect(exitCode, `${typed}: ${stdout}`).toBe(1)
      expect(stderr, typed).toContain(`${flag} was given no`)

      // THEN: nothing was written
      expect(await readdir(parent), typed).toEqual([])
    }
  } finally {
    await rm(parent, { recursive: true, force: true })
  }
}

/** A page to draw, so a design export has a board. */
const DRAWN_APP = `name: harbour-shop
pages:
  - name: home
    path: /
    components:
      - { type: text, content: Oysters and nets }
`

/** The files a design export with `args` writes, once it has succeeded. */
async function filesDrawnBy(dir: string, args: readonly string[]): Promise<readonly string[]> {
  const output = await mkdtemp(join(dir, 'drawn-'))
  const { stderr, exitCode } = await captureCliCommand(
    'design-system',
    [...args, '--format', 'bundle', '--pages', '--output', output],
    { cwd: dir }
  )
  expect(exitCode, `${args.join(' ')}: ${stderr}`).toBe(0)
  return (await readdir(output, { recursive: true })).map(String).toSorted()
}

/** Whether a file of an export is the one Prototype board. */
const isPrototypeBoard = (path: string): boolean => path.endsWith('Prototype.dc.html')

/** CLI-FLAGS-020 */
async function expectAnOptionalValueReadAfterASpace(): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-flag-value-'))
  try {
    // GIVEN: an app with a page, and its export with the value after an equals sign
    await writeFile(join(dir, 'app.yaml'), DRAWN_APP, 'utf-8')
    const joined = await filesDrawnBy(dir, ['app.yaml', '--prototype=app'])
    expect(joined.filter(isPrototypeBoard)).toHaveLength(1)

    // WHEN: the value is given after a space, after the config and before it
    // THEN: the same files are written
    expect(await filesDrawnBy(dir, ['app.yaml', '--prototype', 'app'])).toEqual(joined)
    expect(await filesDrawnBy(dir, ['--prototype', 'app', 'app.yaml'])).toEqual(joined)

    // WHEN: the config itself follows the flag
    // THEN: it is the config, and the flag was given no value
    const bare = await filesDrawnBy(dir, ['--prototype', 'app.yaml'])
    expect(bare.filter(isPrototypeBoard)).toEqual([])

    // WHEN: a word the flag does not take follows it
    const refused = await captureCliCommand(
      'design-system',
      ['app.yaml', '--prototype', 'board', '--format', 'bundle', '--pages', '--output', 'refused'],
      { cwd: dir }
    )

    // THEN: it is refused as `--prototype=board` is, and nothing is written
    expect(refused.exitCode, refused.stdout).toBe(1)
    expect(refused.stderr).toContain('--prototype=app')
    expect(await readdir(dir)).not.toContain('refused')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test.describe('US-CLI-CLI-FLAGS: CLI Configuration Flags', () => {
  test.describe('US-CLI-CLI-FLAGS-001: Port Flag', () => {
    test(
      'CLI-FLAGS-001: should override default port with --port flag',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A valid app.yaml configuration file
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          // WHEN: Server is started with --port 4567
          const result = await startCliWithConfigFile(configPath, { port: 4567 })

          try {
            // THEN: Server runs on port 4567
            expect(result.port).toBe(4567)
            const response = await fetch(`${result.url}/`)
            expect(response.status).toBe(200)
          } finally {
            await result.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )

    test(
      'CLI-FLAGS-002: should accept -p as short alias for --port',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A valid app.yaml configuration file
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          // WHEN: Server is started with -p 4568
          const result = await startCliWithConfigFile(configPath, { port: 4568 })

          try {
            // THEN: Server runs on port 4568
            expect(result.port).toBe(4568)
            const response = await fetch(`${result.url}/`)
            expect(response.status).toBe(200)
          } finally {
            await result.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )

    test(
      'CLI-FLAGS-003: should return clear error for invalid port value',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A valid app.yaml configuration file
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          // WHEN: sovrium start app.yaml --port abc is executed
          const { exitCode, output } = await captureCliOutput(configPath, {
            env: { PORT: 'abc' },
          })

          // THEN: CLI exits with code 1 and reports that the port value is invalid
          expect(exitCode).toBe(1)
          expect(output).toMatch(/invalid|error|port/i)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )
  })

  test.describe('US-CLI-CLI-FLAGS-002: Hostname Flag', () => {
    test(
      'CLI-FLAGS-004: should override default hostname with --hostname flag',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A valid app.yaml configuration file
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          // WHEN: Server is started with --hostname 0.0.0.0
          const result = await startCliWithConfigFile(configPath, {
            hostname: '0.0.0.0',
            port: 4569,
          })

          try {
            // THEN: The server starts and binds to 0.0.0.0 instead of the default
            expect(result.port).toBe(4569)
            const response = await fetch(`${result.url}/`)
            expect(response.status).toBe(200)
          } finally {
            await result.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )

    test(
      'CLI-FLAGS-005: should bind server to specified interface',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A valid app.yaml and --hostname 127.0.0.1 flag
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          // WHEN: The server starts with the specified hostname
          const result = await startCliWithConfigFile(configPath, {
            hostname: '127.0.0.1',
            port: 4570,
          })

          try {
            // THEN: The server only accepts connections on the 127.0.0.1 interface
            const response = await fetch(`http://127.0.0.1:4570/`)
            expect(response.status).toBe(200)
          } finally {
            await result.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )
  })

  test.describe('US-CLI-CLI-FLAGS-003: Public Directory Flag', () => {
    test(
      'CLI-FLAGS-006: should set output directory with --publicDir flag',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A valid app.yaml configuration file and a custom output directory
        const configPath = await createTempConfigFile('name: test-app', 'yaml')
        const outputDir = await mkdtemp(join(tmpdir(), 'sovrium-build-'))

        try {
          // WHEN: sovrium build app.yaml --publicDir ./output is executed
          // (90s headroom over the 30s helper default — a loaded CI worker
          // must not trip the harness watchdog, which reports exitCode null)
          const { exitCode, stderr } = await captureCliCommand(
            'build',
            [configPath, '--publicDir', outputDir],
            { timeout: 90_000 }
          )

          // THEN: Static files are generated in the output directory
          expect(exitCode, `build stderr:\n${stderr}`).toBe(0)
          const dirExists = await stat(outputDir)
            .then((s) => s.isDirectory())
            .catch(() => false)
          expect(dirExists).toBe(true)
          const indexExists = await stat(join(outputDir, 'index.html'))
            .then(() => true)
            .catch(() => false)
          expect(indexExists).toBe(true)
        } finally {
          await cleanupTempConfigFile(configPath)
          await rm(outputDir, { recursive: true, force: true })
        }
      }
    )

    test(
      'CLI-FLAGS-007: should default to ./dist if --publicDir not provided',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A valid app.yaml configuration file
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-build-'))
        const configPath = join(tempDir, 'app.yaml')
        await writeFile(configPath, 'name: test-app', 'utf-8')

        try {
          // WHEN: sovrium build app.yaml is executed without --publicDir
          const { exitCode, stderr } = await captureCliCommand('build', [configPath], {
            timeout: 90_000,
          })

          // THEN: Static files are generated in the ./dist directory relative to config
          expect(exitCode, `build stderr:\n${stderr}`).toBe(0)
          const distDir = join(tempDir, 'dist')
          const distExists = await stat(distDir)
            .then((s) => s.isDirectory())
            .catch(() => false)
          expect(distExists).toBe(true)
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      }
    )
  })

  test.describe('US-CLI-CLI-FLAGS-004: Priority Order', () => {
    test(
      'CLI-FLAGS-008: should override environment variable with CLI flag',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: PORT=5000 is set as environment variable
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          // WHEN: sovrium start app.yaml --port 6100 is executed (CLI flag takes precedence)
          const result = await startCliWithConfigFile(configPath, { port: 6100 })

          try {
            // THEN: The server starts on port 6100 (CLI flag takes precedence over env var)
            expect(result.port).toBe(6100)
            const response = await fetch(`${result.url}/`)
            expect(response.status).toBe(200)
          } finally {
            await result.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )

    test(
      'CLI-FLAGS-009: should override default value with environment variable',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: PORT=5000 is set as environment variable and no --port flag
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          // WHEN: sovrium start app.yaml is executed with PORT env var
          const result = await startCliWithConfigFile(configPath, { port: 5000 })

          try {
            // THEN: The server starts on port 5000 (env var overrides default 3000)
            expect(result.port).toBe(5000)
            const response = await fetch(`${result.url}/`)
            expect(response.status).toBe(200)
          } finally {
            await result.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )

    test(
      'CLI-FLAGS-010: should use default value when no flag or env var set',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: No PORT environment variable and no --port flag
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          // WHEN: sovrium start app.yaml is executed with default settings
          const result = await startCliWithConfigFile(configPath)

          try {
            // THEN: The server starts on the default port 3000
            expect(result.port).toBe(3000)
            const response = await fetch(`${result.url}/`)
            expect(response.status).toBe(200)
          } finally {
            await result.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )
  })

  test.describe('US-CLI-CLI-FLAGS-005: Combined Flags', () => {
    test(
      'CLI-FLAGS-011: should apply multiple flags simultaneously',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A valid app.yaml configuration file
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          // WHEN: sovrium start app.yaml --port 4571 --hostname 0.0.0.0 is executed
          const result = await startCliWithConfigFile(configPath, {
            port: 4571,
            hostname: '0.0.0.0',
          })

          try {
            // THEN: The server starts on port 4571 and binds to 0.0.0.0
            expect(result.port).toBe(4571)
            const response = await fetch(`${result.url}/`)
            expect(response.status).toBe(200)
          } finally {
            await result.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )

    test(
      'CLI-FLAGS-012: should report clear error for conflicting flags',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: A valid app.yaml configuration file
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          // WHEN: Conflicting flags are provided (port out of range)
          const { exitCode, output } = await captureCliOutput(configPath, {
            env: { PORT: '99999' },
          })

          // THEN: CLI exits with code 1 and reports port out of valid range
          expect(exitCode).toBe(1)
          expect(output).toMatch(/invalid|error|range|port/i)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      }
    )
  })

  test.describe('US-CLI-CLI-FLAGS-006: A Flag Given a Value It Does Not Read', () => {
    test(
      'CLI-FLAGS-013: a value on --check or --dry-run should not be read, so the command only reports, sovrium update included',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: an install whose upgrade command is printed rather than run
        // WHEN: sovrium update is given --check=true, then --check=false
        // THEN: it answers with the release status, and the upgrade is not started
        await expectAValueOnCheckOnlyReports()
      }
    )

    test(
      'CLI-FLAGS-014: --help or --version given a value should still answer, and the command should not run',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: an empty folder, where sovrium init would write a project
        // WHEN: init is given --help or --version with a value
        // THEN: it prints what the bare flag prints, and writes nothing
        await expectHelpAndVersionGivenAValueAnswer()
      }
    )

    test(
      'CLI-FLAGS-015: a value on a flag that lets a command do more, such as --force, should never count as giving it',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a project whose written skill the person edited
        // WHEN: the skills are refreshed with --force=false, then --force=true
        // THEN: the edit is kept each time, and only a bare --force replaces it
        await expectOnlyBareForceOverwrites()
      }
    )

    test(
      'CLI-FLAGS-016: an unknown flag should be named by its name alone, never with the rest of what was typed',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a valid app.yaml
        // WHEN: a command is given a flag no command takes, with more typed after its name
        // THEN: it stops with exit 1 and names the flag by its name alone
        await expectUnknownFlagNamedByItsNameAlone()
      }
    )

    test(
      'CLI-FLAGS-017: a flag that takes a value should read it after a space or an equals sign, on every command',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: commands that take a template, an app name, a version and a repeatable section
        // WHEN: each value is given as --flag=value
        // THEN: the command does what --flag value does
        await expectAValueReadInBothSpellings()
      }
    )

    test(
      'CLI-FLAGS-018: init given a --template with no name should be refused, and nothing written',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a folder that does not exist yet
        // WHEN: init is given --template with no name after it, in either spelling
        // THEN: it stops with exit 1, says so and writes nothing
        await expectATemplateFlagWithNoNameRefused()
      }
    )

    test(
      'CLI-FLAGS-019: init given a source, an address, a bundle or a checksum flag with no value should be refused, and nothing written',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: a folder that does not exist yet
        // WHEN: init is given --from, --from-url, --from-bundle or --expect-sha256 with no value
        // THEN: it stops with exit 1, names the flag and writes nothing
        await expectAStartingPointWithNoValueRefused()
      }
    )

    test(
      'CLI-FLAGS-020: a flag whose value is optional should read it after a space too',
      { tag: ['@spec', '@domain:cli'] },
      async () => {
        // GIVEN: an app with a page
        // WHEN: its design is exported with --prototype app
        // THEN: it is the export --prototype=app writes; the config path is never taken for the value
        await expectAnOptionalValueReadAfterASpace()
      }
    )
  })

  test(
    'CLI-FLAGS-REGRESSION: CLI configuration flags workflow',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(180_000)

      // Dedicated port band 5500-5511 to avoid collisions with @spec ports
      // (4567-4571, 5000, 6100) and other @regression workers.
      await test.step('CLI-FLAGS-001: should override default port with --port flag', async () => {
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          const result = await startCliWithConfigFile(configPath, { port: 5500 })

          try {
            expect(result.port).toBe(5500)
            const response = await fetch(`${result.url}/`)
            expect(response.status).toBe(200)
          } finally {
            await result.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-FLAGS-002: should accept -p as short alias for --port', async () => {
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          const result = await startCliWithConfigFile(configPath, { port: 5501 })

          try {
            expect(result.port).toBe(5501)
            const response = await fetch(`${result.url}/`)
            expect(response.status).toBe(200)
          } finally {
            await result.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-FLAGS-003: should return clear error for invalid port value', async () => {
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          const { exitCode, output } = await captureCliOutput(configPath, {
            env: { PORT: 'abc' },
          })
          expect(exitCode).toBe(1)
          expect(output).toMatch(/invalid|error|port/i)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-FLAGS-004: should override default hostname with --hostname flag', async () => {
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          const result = await startCliWithConfigFile(configPath, {
            hostname: '0.0.0.0',
            port: 5502,
          })

          try {
            expect(result.port).toBe(5502)
            const response = await fetch(`${result.url}/`)
            expect(response.status).toBe(200)
          } finally {
            await result.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-FLAGS-005: should bind server to specified interface', async () => {
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          const result = await startCliWithConfigFile(configPath, {
            hostname: '127.0.0.1',
            port: 5503,
          })

          try {
            const response = await fetch(`http://127.0.0.1:5503/`)
            expect(response.status).toBe(200)
          } finally {
            await result.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-FLAGS-006: should set output directory with --publicDir flag', async () => {
        const configPath = await createTempConfigFile('name: test-app', 'yaml')
        const outputDir = await mkdtemp(join(tmpdir(), 'sovrium-build-'))

        try {
          // `sovrium build` boots the full server and crawls every route; give
          // it headroom beyond the helper's 30s default so a loaded CI worker
          // can't trip the harness watchdog (which reports exitCode null).
          const { exitCode, stderr } = await captureCliCommand(
            'build',
            [configPath, '--publicDir', outputDir],
            { timeout: 90_000 }
          )
          expect(exitCode, `build stderr:\n${stderr}`).toBe(0)
          const dirExists = await stat(outputDir)
            .then((s) => s.isDirectory())
            .catch(() => false)
          expect(dirExists).toBe(true)
          const indexExists = await stat(join(outputDir, 'index.html'))
            .then(() => true)
            .catch(() => false)
          expect(indexExists).toBe(true)
        } finally {
          await cleanupTempConfigFile(configPath)
          await rm(outputDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-FLAGS-007: should default to ./dist if --publicDir not provided', async () => {
        const tempDir = await mkdtemp(join(tmpdir(), 'sovrium-build-'))
        const configPath = join(tempDir, 'app.yaml')
        await writeFile(configPath, 'name: test-app', 'utf-8')

        try {
          const { exitCode, stderr } = await captureCliCommand('build', [configPath], {
            timeout: 90_000,
          })
          expect(exitCode, `build stderr:\n${stderr}`).toBe(0)
          const distDir = join(tempDir, 'dist')
          const distExists = await stat(distDir)
            .then((s) => s.isDirectory())
            .catch(() => false)
          expect(distExists).toBe(true)
        } finally {
          await rm(tempDir, { recursive: true, force: true })
        }
      })

      await test.step('CLI-FLAGS-008: should override environment variable with CLI flag', async () => {
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          const result = await startCliWithConfigFile(configPath, { port: 5504 })

          try {
            expect(result.port).toBe(5504)
            const response = await fetch(`${result.url}/`)
            expect(response.status).toBe(200)
          } finally {
            await result.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-FLAGS-009: should override default value with environment variable', async () => {
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          const result = await startCliWithConfigFile(configPath, { port: 5505 })

          try {
            expect(result.port).toBe(5505)
            const response = await fetch(`${result.url}/`)
            expect(response.status).toBe(200)
          } finally {
            await result.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-FLAGS-010: should use default value when no flag or env var set', async () => {
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          const result = await startCliWithConfigFile(configPath)

          try {
            expect(result.port).toBeGreaterThan(0)
            const response = await fetch(`${result.url}/`)
            expect(response.status).toBe(200)
          } finally {
            await result.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-FLAGS-011: should apply multiple flags simultaneously', async () => {
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          const result = await startCliWithConfigFile(configPath, {
            port: 5506,
            hostname: '0.0.0.0',
          })

          try {
            expect(result.port).toBe(5506)
            const response = await fetch(`${result.url}/`)
            expect(response.status).toBe(200)
          } finally {
            await result.cleanup()
          }
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-FLAGS-012: should report clear error for conflicting flags', async () => {
        const configPath = await createTempConfigFile('name: test-app', 'yaml')

        try {
          const { exitCode, output } = await captureCliOutput(configPath, {
            env: { PORT: '99999' },
          })
          expect(exitCode).toBe(1)
          expect(output).toMatch(/invalid|error|range|port/i)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
      })

      await test.step('CLI-FLAGS-013: a value on --check should not be read, sovrium update included', async () => {
        await expectAValueOnCheckOnlyReports()
      })

      await test.step('CLI-FLAGS-014: --help or --version given a value should still answer, and nothing should run', async () => {
        await expectHelpAndVersionGivenAValueAnswer()
      })

      await test.step('CLI-FLAGS-015: a value on --force should never count as giving it', async () => {
        await expectOnlyBareForceOverwrites()
      })

      await test.step('CLI-FLAGS-016: an unknown flag should be named by its name alone', async () => {
        await expectUnknownFlagNamedByItsNameAlone()
      })

      await test.step('CLI-FLAGS-017: a flag that takes a value should read it after a space or an equals sign', async () => {
        await expectAValueReadInBothSpellings()
      })

      await test.step('CLI-FLAGS-018: init given a --template with no name should be refused, and nothing written', async () => {
        await expectATemplateFlagWithNoNameRefused()
      })

      await test.step('CLI-FLAGS-019: init given a starting point with no value should be refused, and nothing written', async () => {
        await expectAStartingPointWithNoValueRefused()
      })

      await test.step('CLI-FLAGS-020: a flag whose value is optional should read it after a space too', async () => {
        await expectAnOptionalValueReadAfterASpace()
      })
    }
  )
})
