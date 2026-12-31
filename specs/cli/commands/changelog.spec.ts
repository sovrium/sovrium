/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliClosingStdoutEarly, captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for `sovrium changelog` — the release notes the binary carries
 *
 * Source: docs/user-stories/as-developer/cli/commands/changelog.md
 * US: US-CLI-COMMANDS-CHANGELOG
 *
 * The binary embeds the PUBLIC release notes of every published version and
 * prints them offline. Every run below happens in an empty temporary directory,
 * so nothing in the working directory can stand in for the embedded copy.
 *
 * Two rules keep this file true across releases:
 *
 * - Every literal it asserts belongs to a PUBLISHED release (0.27.0, 0.25.0,
 *   0.24.0, 0.23.0, 0.22.2, 0.6.2, 0.0.2). A published entry never changes.
 * - The running version is read from package.json and never written here, so
 *   the default view, `--list` and `--since` keep passing after the next cut.
 *
 * There is deliberately no environment seam that swaps the embedded notes: the
 * one path it would reach — a build between releases, whose own entry is not
 * published yet — is owned by the renderer's unit test.
 */

/** The version this checkout reports, and therefore the one the CLI runs as. */
async function readRunningVersion(): Promise<string> {
  const pkg = JSON.parse(await readFile('package.json', 'utf-8')) as { version: string }
  return pkg.version
}

/** Escape a version for use inside a RegExp (its dots are literal). */
function escapeVersion(version: string): string {
  return version.replaceAll('.', '\\.')
}

/** Every `## <version> (<date>)` release heading in a markdown render, in order. */
function releaseHeadings(stdout: string): readonly string[] {
  return stdout.split('\n').filter((line) => /^## \d+\.\d+\.\d+ \(\d{4}-\d{2}-\d{2}\)$/.test(line))
}

/** The release lines of a `--list` render: one version and one date each. */
function listLines(stdout: string): readonly string[] {
  return stdout
    .split('\n')
    .filter((line) => /\b\d+\.\d+\.\d+\b/.test(line) && /\d{4}-\d{2}-\d{2}/.test(line))
}

/** Run `sovrium changelog …` from a fresh empty directory, then remove it. */
async function runChangelog(
  args: readonly string[]
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
  const cwd = await mkdtemp(join(tmpdir(), 'sovrium-changelog-'))
  try {
    return await captureCliCommand('changelog', args, { cwd })
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

/** The published 0.27.0 entry, line for line, as the release body carries it. */
const RELEASE_0_27_0_LINES = [
  '## 0.27.0 (2026-09-23)',
  '### Features',
  '- **cli**: add sovrium docs --export for documentation sites',
  '### Bug Fixes',
  '- **config**: report excess properties without a regular expression that backtracks on long keys',
  '- **pages**: keep what is typed into a form inside a tab panel',
  '- **build**: build the binary from the committed manual payload when the story corpus is absent',
] as const

test.describe('US-CLI-COMMANDS-CHANGELOG: `sovrium changelog` prints the release notes the binary carries', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-CHANGELOG-001: with no argument, prints the entry of the running version',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty working directory and the version this checkout reports
      const version = await readRunningVersion()

      // WHEN: `sovrium changelog` is run with no argument
      const { stdout, stderr, exitCode } = await runChangelog([])

      // THEN: It succeeds and prints exactly one release — the running one —
      //       under its heading with a date, and without the comparison link a
      //       terminal cannot follow
      expect(exitCode, `stderr:\n${stderr}`).toBe(0)
      const headings = releaseHeadings(stdout)
      expect(headings).toHaveLength(1)
      expect(headings[0]).toMatch(
        new RegExp(`^## ${escapeVersion(version)} \\(\\d{4}-\\d{2}-\\d{2}\\)$`)
      )
      expect(stdout).not.toContain('https://github.com/sovrium/sovrium/compare/')

      // AND: an older release is not printed alongside it
      expect(stdout).not.toContain('## 0.27.0 (2026-09-23)')
    }
  )

  test(
    'CLI-COMMANDS-CHANGELOG-002: the default view ends with the count of earlier releases and --list',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty working directory
      // WHEN: The default view and the list are both printed
      const [defaultView, list] = await Promise.all([runChangelog([]), runChangelog(['--list'])])

      // THEN: Both succeed
      expect(defaultView.exitCode, `stderr:\n${defaultView.stderr}`).toBe(0)
      expect(list.exitCode, `stderr:\n${list.stderr}`).toBe(0)

      // AND: the default view closes on a footer naming a count and the verb
      //      that lists the releases it counts
      const footer = defaultView.stdout.trimEnd().split('\n').at(-1) ?? ''
      expect(footer).toContain('sovrium changelog --list')
      const match = footer.match(/(\d+) earlier releases?/)
      expect(match, `footer: ${footer}`).not.toBeNull()

      // AND: that count is every release but the running one — 65 were
      //      published before 0.28.0, so it can only grow
      const earlier = Number(match?.[1])
      expect(earlier).toBeGreaterThanOrEqual(65)
      expect(earlier).toBe(listLines(list.stdout).length - 1)
    }
  )

  test(
    'CLI-COMMANDS-CHANGELOG-003: a version argument prints that one release, with or without its v',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty working directory; 0.27.0 is a published release
      // WHEN: The release is asked for by its bare version and by its tag spelling
      const [bare, tagged] = await Promise.all([
        runChangelog(['0.27.0']),
        runChangelog(['v0.27.0']),
      ])

      // THEN: It succeeds and prints every line of the published entry
      expect(bare.exitCode, `stderr:\n${bare.stderr}`).toBe(0)
      for (const line of RELEASE_0_27_0_LINES) {
        expect(bare.stdout.split('\n')).toContain(line)
      }

      // AND: nothing from a neighbouring release
      expect(releaseHeadings(bare.stdout)).toEqual(['## 0.27.0 (2026-09-23)'])
      expect(bare.stdout).not.toContain(
        'resolve an operator-console page name to the route it serves'
      )
      expect(bare.stdout).not.toContain('write generated import paths with forward slashes')

      // AND: `v0.27.0` is the same request, byte for byte
      expect(tagged.exitCode, `stderr:\n${tagged.stderr}`).toBe(0)
      expect(tagged.stdout).toBe(bare.stdout)
    }
  )

  test(
    'CLI-COMMANDS-CHANGELOG-004: --since gathers every breaking change of its range before the first entry',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An operator upgrading from 0.23.0; 0.24.0 and 0.25.0 each broke something
      // WHEN: They ask for everything since 0.23.0
      const { stdout, stderr, exitCode } = await runChangelog(['--since', '0.23.0'])

      // THEN: It succeeds
      expect(exitCode, `stderr:\n${stderr}`).toBe(0)

      // AND: before the first release entry, one block holds every breaking
      //      change of the range, each line naming the version that introduced it
      const firstEntry = stdout.search(/^## \d+\.\d+\.\d+ \(/m)
      expect(firstEntry).toBeGreaterThan(0)
      const breakingBlock = stdout.slice(0, firstEntry).split('\n')
      const breaking: ReadonlyArray<readonly [string, string]> = [
        ['0.24.0', 'split record read and list'],
        ['0.25.0', 'refuse a KPI threshold colour the card cannot draw'],
        ['0.25.0', 'list design-system share links in the standard { items, total } envelope'],
        ['0.25.0', 'arm metric export only from its own endpoint variable'],
        ['0.25.0', 'resolve the bare sovrium specifier to src/index.ts; delete packages/'],
      ]
      for (const [version, change] of breaking) {
        const line = breakingBlock.find((candidate) => candidate.includes(change))
        expect(line, `"${change}" is missing from the breaking block`).toBeDefined()
        expect(line).toContain(version)
      }

      // AND: 0.23.0's own breaking change is not in the range it starts from
      expect(stdout).not.toContain(
        'authenticate the MCP server with API keys instead of static tokens'
      )
    }
  )

  test(
    'CLI-COMMANDS-CHANGELOG-005: unscoped lines and performance improvements print as published',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: 0.22.2, whose fixes are mostly unscoped and which has a
      //        Performance Improvements section
      // WHEN: That release is printed
      const { stdout, stderr, exitCode } = await runChangelog(['0.22.2'])

      // THEN: It succeeds
      expect(exitCode, `stderr:\n${stderr}`).toBe(0)
      const lines = stdout.split('\n')

      // AND: an unscoped line carries no invented area prefix, beside a scoped one
      expect(lines).toContain(
        '- serve the versioned stylesheet route and finish boot before the ready banner'
      )
      expect(lines).toContain('- **redirects**: reject protocol-relative redirect targets')

      // AND: performance improvements sit under their own section, after the fixes
      const fixes = lines.indexOf('### Bug Fixes')
      const performance = lines.indexOf('### Performance Improvements')
      expect(fixes).toBeGreaterThan(-1)
      expect(performance).toBeGreaterThan(fixes)
      const pageCache = lines.indexOf(
        '- cap the in-memory page cache to protect small-server deployments'
      )
      expect(pageCache).toBeGreaterThan(performance)
    }
  )

  test(
    'CLI-COMMANDS-CHANGELOG-006: a release with no user-facing changes says so',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: 0.6.2, published with no user-facing changes
      // WHEN: That release is printed
      const { stdout, stderr, exitCode } = await runChangelog(['0.6.2'])

      // THEN: It succeeds, prints the heading, and says there is nothing to read
      expect(exitCode, `stderr:\n${stderr}`).toBe(0)
      expect(releaseHeadings(stdout)).toEqual(['## 0.6.2 (2026-05-23)'])
      expect(stdout).toMatch(/no user-facing changes/i)

      // AND: no empty section heading is invented for it
      expect(stdout).not.toMatch(/^### /m)
    }
  )

  test(
    'CLI-COMMANDS-CHANGELOG-007: a version the binary does not carry is refused with the nearest ones',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: 0.5.4 was never published — the releases either side are 0.5.3 and 0.6.0
      // WHEN: It is asked for, and so is a word that is not a version
      const [missing, notAVersion] = await Promise.all([
        runChangelog(['0.5.4']),
        runChangelog(['latest']),
      ])

      // THEN: The missing version exits 1 with nothing on stdout, and the
      //       message names it, the releases around it, and the list
      expect(missing.exitCode).toBe(1)
      expect(missing.stdout).toBe('')
      expect(missing.stderr).toContain('0.5.4')
      expect(missing.stderr).toContain('0.5.3')
      expect(missing.stderr).toContain('0.6.0')
      expect(missing.stderr).toContain('sovrium changelog --list')

      // AND: a word that is not a version is refused the same way
      expect(notAVersion.exitCode).toBe(1)
      expect(notAVersion.stdout).toBe('')
      expect(notAVersion.stderr).toContain('latest')
      expect(notAVersion.stderr).toContain('sovrium changelog --list')
    }
  )

  test(
    'CLI-COMMANDS-CHANGELOG-008: --list prints one line per release, newest first, the running one marked',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The version this checkout reports
      const version = await readRunningVersion()

      // WHEN: The releases are listed
      const { stdout, stderr, exitCode } = await runChangelog(['--list'])

      // THEN: It succeeds with at least the 66 releases published up to 0.28.0
      expect(exitCode, `stderr:\n${stderr}`).toBe(0)
      const lines = listLines(stdout)
      expect(lines.length).toBeGreaterThanOrEqual(66)

      // AND: the first line is the running version, and it alone is marked current
      expect(lines[0]).toContain(version)
      expect(lines[0]).toContain('current')
      expect(lines.filter((line) => line.includes('current'))).toHaveLength(1)

      // AND: the last line is the first release ever published
      expect(lines.at(-1)).toContain('0.0.2')
      expect(lines.at(-1)).toContain('2026-03-03')

      // AND: each line says what its entry holds, and newer comes before older
      const line0270 = lines.find((line) => /\b0\.27\.0\b/.test(line)) ?? ''
      expect(line0270).toContain('2026-09-23')
      expect(line0270).toContain('1 feature')
      expect(line0270).toContain('3 fixes')
      expect(lines.find((line) => /\b0\.25\.0\b/.test(line))).toContain('4 breaking')
      expect(lines.find((line) => /\b0\.6\.2\b/.test(line))).toContain('no user-facing changes')
      expect(lines.indexOf(line0270)).toBeLessThan(
        lines.findIndex((line) => /\b0\.26\.0\b/.test(line))
      )
    }
  )

  test(
    'CLI-COMMANDS-CHANGELOG-009: --since prints every later release up to the running one, newest first',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An operator who last ran 0.26.0
      const version = await readRunningVersion()

      // WHEN: They ask for everything since
      const { stdout, stderr, exitCode } = await runChangelog(['--since', '0.26.0'])

      // THEN: It succeeds
      expect(exitCode, `stderr:\n${stderr}`).toBe(0)

      // AND: the entries run from the running version down to the one just
      //      after 0.26.0, and 0.26.0 itself is not among them
      const versions = releaseHeadings(stdout).map((heading) => heading.split(' ')[1] ?? '')
      expect(versions[0]).toBe(version)
      expect(versions).toContain('0.28.0')
      expect(versions).toContain('0.27.1')
      expect(versions.at(-1)).toBe('0.27.0')
      expect(versions).not.toContain('0.26.0')
      expect(new Set(versions).size).toBe(versions.length)

      // AND: `--since` beside a version argument is refused, naming both,
      //      rather than guessing which one was meant
      const ambiguous = await runChangelog(['0.27.0', '--since', '0.26.0'])
      expect(ambiguous.exitCode).toBe(1)
      expect(ambiguous.stdout).toBe('')
      expect(ambiguous.stderr).toContain('--since')
      expect(ambiguous.stderr).toContain('0.27.0')
    }
  )

  test(
    'CLI-COMMANDS-CHANGELOG-010: --since the running version or a newer one is already up to date',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The version this checkout reports, and one no binary has published
      const version = await readRunningVersion()

      // WHEN: The operator asks for what changed since each of them
      const [sameVersion, newerVersion] = await Promise.all([
        runChangelog(['--since', version]),
        runChangelog(['--since', '99.0.0']),
      ])

      // THEN: Both answer that there is nothing newer, naming the running
      //       version, print no entry, and exit 0
      for (const result of [sameVersion, newerVersion]) {
        expect(result.exitCode, `stderr:\n${result.stderr}`).toBe(0)
        expect(result.stdout).toContain('Already up to date')
        expect(result.stdout).toContain(version)
        expect(releaseHeadings(result.stdout)).toHaveLength(0)
      }
    }
  )

  test(
    'CLI-COMMANDS-CHANGELOG-011: --format json prints one sovrium-changelog document',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The version this checkout reports
      const version = await readRunningVersion()

      // WHEN: One release, an unscoped one, an empty one and the list are asked for as JSON
      const [single, unscoped, empty, list, listText] = await Promise.all([
        runChangelog(['0.27.0', '--format', 'json']),
        runChangelog(['0.22.2', '--format', 'json']),
        runChangelog(['0.6.2', '--format', 'json']),
        runChangelog(['--list', '--format', 'json']),
        runChangelog(['--list']),
      ])

      // THEN: One release is one document, with its envelope, version, date,
      //       link, and sections of scoped entries
      expect(single.exitCode, `stderr:\n${single.stderr}`).toBe(0)
      const document = JSON.parse(single.stdout)
      expect(document).toMatchObject({
        format: 'sovrium-changelog',
        schemaVersion: 1,
        engine: version,
      })
      expect(document.releases).toHaveLength(1)
      expect(document.releases[0]).toEqual({
        version: '0.27.0',
        date: '2026-09-23',
        compareUrl: 'https://github.com/sovrium/sovrium/compare/v0.26.0...v0.27.0',
        current: false,
        sections: [
          {
            kind: 'features',
            title: 'Features',
            entries: [{ scope: 'cli', text: 'add sovrium docs --export for documentation sites' }],
          },
          {
            kind: 'fixes',
            title: 'Bug Fixes',
            entries: [
              {
                scope: 'config',
                text: 'report excess properties without a regular expression that backtracks on long keys',
              },
              { scope: 'pages', text: 'keep what is typed into a form inside a tab panel' },
              {
                scope: 'build',
                text: 'build the binary from the committed manual payload when the story corpus is absent',
              },
            ],
          },
        ],
      })

      // AND: an unscoped line has a null scope, and performance is its own kind
      const unscopedRelease = JSON.parse(unscoped.stdout).releases[0]
      const fixes = unscopedRelease.sections.find(
        (section: { kind: string }) => section.kind === 'fixes'
      )
      expect(fixes.entries).toContainEqual({
        scope: null,
        text: 'serve the versioned stylesheet route and finish boot before the ready banner',
      })
      expect(unscopedRelease.sections.map((section: { kind: string }) => section.kind)).toEqual([
        'fixes',
        'performance',
      ])

      // AND: a release with no user-facing changes has no sections
      expect(JSON.parse(empty.stdout).releases[0].sections).toEqual([])

      // AND: the list is the same releases the markdown list prints, running one first
      const listed = JSON.parse(list.stdout).releases
      expect(listed).toHaveLength(listLines(listText.stdout).length)
      expect(listed[0]).toMatchObject({ version, current: true })

      // AND: an unknown format is refused by name, listing the accepted ones
      const unknown = await runChangelog(['--format', 'yaml'])
      expect(unknown.exitCode).toBe(1)
      expect(unknown.stderr).toContain('yaml')
      expect(unknown.stderr).toContain('md')
      expect(unknown.stderr).toContain('json')
    }
  )

  test(
    'CLI-COMMANDS-CHANGELOG-012: --output writes the same bytes to a file, creating its parents',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: A destination whose parent directories do not exist yet
      const root = await mkdtemp(join(tmpdir(), 'sovrium-changelog-output-'))
      const destination = join(root, 'notes', 'upgrades', '0.27.0.md')

      try {
        // WHEN: The release is printed once to stdout and once into the file
        const printed = await captureCliCommand('changelog', ['0.27.0'], { cwd: root })
        const written = await captureCliCommand('changelog', ['0.27.0', '--output', destination], {
          cwd: root,
        })

        // THEN: Both succeed, and the file holds exactly what stdout carried
        expect(printed.exitCode, `stderr:\n${printed.stderr}`).toBe(0)
        expect(written.exitCode, `stderr:\n${written.stderr}`).toBe(0)
        expect(existsSync(destination)).toBe(true)
        expect(await readFile(destination, 'utf-8')).toBe(printed.stdout)

        // AND: the notes went to one destination only
        expect(written.stdout).not.toContain('add sovrium docs --export for documentation sites')
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-CHANGELOG-013: --help prints the usage, and the top-level help lists the verb',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty working directory
      // WHEN: The verb's help and the top-level help are printed
      const [verbHelp, topHelp] = await Promise.all([
        runChangelog(['--help']),
        captureCliCommand('--help'),
      ])

      // THEN: The verb's help names every option and prints no release notes
      expect(verbHelp.exitCode, `stderr:\n${verbHelp.stderr}`).toBe(0)
      expect(verbHelp.stdout).toContain('sovrium changelog')
      for (const flag of ['--list', '--since', '--format', '--output']) {
        expect(verbHelp.stdout).toContain(flag)
      }
      expect(releaseHeadings(verbHelp.stdout)).toHaveLength(0)

      // AND: the top-level help lists the verb among the others
      expect(topHelp.exitCode).toBe(0)
      expect(topHelp.stdout).toMatch(/^\s+sovrium changelog\b/m)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE test walking the verb end to end from one empty directory
  // Generated from 13 @spec tests — see them for the exhaustive criteria
  // ============================================================================

  test(
    'CLI-COMMANDS-CHANGELOG-REGRESSION: reading one release, the running one, the list, a range and the JSON document, and refusing what the binary does not carry',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      const version = await readRunningVersion()
      const root = await mkdtemp(join(tmpdir(), 'sovrium-changelog-regression-'))
      const run = (args: readonly string[]) => captureCliCommand('changelog', args, { cwd: root })

      try {
        const list = await run(['--list'])
        const listed = listLines(list.stdout)

        await test.step('CLI-COMMANDS-CHANGELOG-001: prints the running version by default', async () => {
          const { stdout, stderr, exitCode } = await run([])
          expect(exitCode, `stderr:\n${stderr}`).toBe(0)
          const headings = releaseHeadings(stdout)
          expect(headings).toHaveLength(1)
          expect(headings[0]).toMatch(
            new RegExp(`^## ${escapeVersion(version)} \\(\\d{4}-\\d{2}-\\d{2}\\)$`)
          )
          expect(stdout).not.toContain('https://github.com/sovrium/sovrium/compare/')
        })

        await test.step('CLI-COMMANDS-CHANGELOG-002: ends with the count of earlier releases', async () => {
          const { stdout } = await run([])
          const footer = stdout.trimEnd().split('\n').at(-1) ?? ''
          expect(footer).toContain('sovrium changelog --list')
          const earlier = Number(footer.match(/(\d+) earlier releases?/)?.[1])
          expect(earlier).toBeGreaterThanOrEqual(65)
          expect(earlier).toBe(listed.length - 1)
        })

        await test.step('CLI-COMMANDS-CHANGELOG-003: prints one release, with or without its v', async () => {
          const [bare, tagged] = await Promise.all([run(['0.27.0']), run(['v0.27.0'])])
          expect(bare.exitCode, `stderr:\n${bare.stderr}`).toBe(0)
          for (const line of RELEASE_0_27_0_LINES) {
            expect(bare.stdout.split('\n')).toContain(line)
          }
          expect(releaseHeadings(bare.stdout)).toEqual(['## 0.27.0 (2026-09-23)'])
          expect(tagged.stdout).toBe(bare.stdout)
        })

        await test.step('CLI-COMMANDS-CHANGELOG-004: gathers breaking changes before the first entry', async () => {
          const { stdout, exitCode } = await run(['--since', '0.23.0'])
          expect(exitCode).toBe(0)
          const firstEntry = stdout.search(/^## \d+\.\d+\.\d+ \(/m)
          expect(firstEntry).toBeGreaterThan(0)
          const breakingBlock = stdout.slice(0, firstEntry).split('\n')
          expect(
            breakingBlock.find((line) => line.includes('split record read and list'))
          ).toContain('0.24.0')
          expect(
            breakingBlock.find((line) =>
              line.includes('refuse a KPI threshold colour the card cannot draw')
            )
          ).toContain('0.25.0')
          expect(stdout).not.toContain(
            'authenticate the MCP server with API keys instead of static tokens'
          )
        })

        await test.step('CLI-COMMANDS-CHANGELOG-005: prints unscoped and performance lines as published', async () => {
          const lines = (await run(['0.22.2'])).stdout.split('\n')
          expect(lines).toContain(
            '- serve the versioned stylesheet route and finish boot before the ready banner'
          )
          expect(lines.indexOf('### Performance Improvements')).toBeGreaterThan(
            lines.indexOf('### Bug Fixes')
          )
          expect(
            lines.indexOf('- cap the in-memory page cache to protect small-server deployments')
          ).toBeGreaterThan(lines.indexOf('### Performance Improvements'))
        })

        await test.step('CLI-COMMANDS-CHANGELOG-006: says a release has no user-facing changes', async () => {
          const { stdout, exitCode } = await run(['0.6.2'])
          expect(exitCode).toBe(0)
          expect(releaseHeadings(stdout)).toEqual(['## 0.6.2 (2026-05-23)'])
          expect(stdout).toMatch(/no user-facing changes/i)
        })

        await test.step('CLI-COMMANDS-CHANGELOG-007: refuses a version it does not carry', async () => {
          const missing = await run(['0.5.4'])
          expect(missing.exitCode).toBe(1)
          expect(missing.stdout).toBe('')
          expect(missing.stderr).toContain('0.5.3')
          expect(missing.stderr).toContain('0.6.0')
          expect(missing.stderr).toContain('sovrium changelog --list')
          const notAVersion = await run(['latest'])
          expect(notAVersion.exitCode).toBe(1)
          expect(notAVersion.stderr).toContain('latest')
        })

        await test.step('CLI-COMMANDS-CHANGELOG-008: lists every release, running one first', async () => {
          expect(list.exitCode, `stderr:\n${list.stderr}`).toBe(0)
          expect(listed.length).toBeGreaterThanOrEqual(66)
          expect(listed[0]).toContain(version)
          expect(listed[0]).toContain('current')
          expect(listed.at(-1)).toContain('0.0.2')
          const line0270 = listed.find((line) => /\b0\.27\.0\b/.test(line)) ?? ''
          expect(line0270).toContain('1 feature')
          expect(line0270).toContain('3 fixes')
        })

        await test.step('CLI-COMMANDS-CHANGELOG-009: prints every later release up to the running one', async () => {
          const { stdout, exitCode } = await run(['--since', '0.26.0'])
          expect(exitCode).toBe(0)
          const versions = releaseHeadings(stdout).map((heading) => heading.split(' ')[1] ?? '')
          expect(versions[0]).toBe(version)
          expect(versions.at(-1)).toBe('0.27.0')
          expect(versions).not.toContain('0.26.0')
          const ambiguous = await run(['0.27.0', '--since', '0.26.0'])
          expect(ambiguous.exitCode).toBe(1)
          expect(ambiguous.stderr).toContain('--since')
        })

        await test.step('CLI-COMMANDS-CHANGELOG-010: is already up to date since the running version', async () => {
          for (const since of [version, '99.0.0']) {
            const result = await run(['--since', since])
            expect(result.exitCode).toBe(0)
            expect(result.stdout).toContain('Already up to date')
            expect(releaseHeadings(result.stdout)).toHaveLength(0)
          }
        })

        await test.step('CLI-COMMANDS-CHANGELOG-011: prints one sovrium-changelog JSON document', async () => {
          const document = JSON.parse((await run(['0.27.0', '--format', 'json'])).stdout)
          expect(document).toMatchObject({
            format: 'sovrium-changelog',
            schemaVersion: 1,
            engine: version,
          })
          expect(document.releases[0]).toMatchObject({
            version: '0.27.0',
            date: '2026-09-23',
            compareUrl: 'https://github.com/sovrium/sovrium/compare/v0.26.0...v0.27.0',
            current: false,
          })
          expect(document.releases[0].sections[0].entries[0]).toEqual({
            scope: 'cli',
            text: 'add sovrium docs --export for documentation sites',
          })
          const listedJson = JSON.parse((await run(['--list', '--format', 'json'])).stdout).releases
          expect(listedJson).toHaveLength(listed.length)
          const unknown = await run(['--format', 'yaml'])
          expect(unknown.exitCode).toBe(1)
          expect(unknown.stderr).toContain('yaml')
        })

        await test.step('CLI-COMMANDS-CHANGELOG-012: writes the same bytes with --output', async () => {
          const destination = join(root, 'notes', 'upgrades', '0.27.0.md')
          const printed = await run(['0.27.0'])
          const written = await run(['0.27.0', '--output', destination])
          expect(written.exitCode, `stderr:\n${written.stderr}`).toBe(0)
          expect(await readFile(destination, 'utf-8')).toBe(printed.stdout)
          expect(written.stdout).not.toContain('add sovrium docs --export for documentation sites')
        })

        await test.step('CLI-COMMANDS-CHANGELOG-013: prints its usage and appears in the top-level help', async () => {
          const verbHelp = await run(['--help'])
          expect(verbHelp.exitCode).toBe(0)
          for (const flag of ['--list', '--since', '--format', '--output']) {
            expect(verbHelp.stdout).toContain(flag)
          }
          const topHelp = await captureCliCommand('--help')
          expect(topHelp.stdout).toMatch(/^\s+sovrium changelog\b/m)
        })

        await test.step('a reader that closes the pipe early ends the verb quietly, exit 0', async () => {
          const piped = await captureCliClosingStdoutEarly(
            'changelog',
            ['--list', '--format', 'json'],
            {
              cwd: root,
            }
          )
          expect(piped.received).toBeGreaterThan(0)
          expect(piped.stderr).toBe('')
          expect(piped.exitCode).toBe(0)
        })
      } finally {
        await rm(root, { recursive: true, force: true })
      }
    }
  )
})
