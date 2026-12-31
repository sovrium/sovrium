/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliClosingStdoutEarly, captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for `sovrium licenses` — the third-party notices the binary carries
 *
 * Source: docs/user-stories/as-developer/cli/commands/licenses.md
 * US: US-CLI-COMMANDS-LICENSES
 *
 * Every run happens in an empty temporary directory, so nothing in the working
 * directory (the repository's own `licenses/` folder in particular) can stand
 * in for the embedded copy.
 *
 * Versions are read from the output, never written here: a dependency bump
 * must not redden the suite. The components named are the ones the platform's
 * own choices put in the binary — the image renderer, the CSS compiler, the
 * runtime and the fonts.
 */

const NOTICES_HEADING = '## Components with a notice of their own'
const OTHERS_HEADING = '## Other open-source components'
const MPL_TITLE = 'Mozilla Public License Version 2.0'
/** The last heading of the MPL-2.0 text: present only when the text is printed in full. */
const MPL_LAST_HEADING = 'Exhibit B - "Incompatible With Secondary Licenses" Notice'

type CliResult = { stdout: string; stderr: string; exitCode: number | null }

/** Run `sovrium licenses …` from a fresh empty directory, then remove it. */
async function runLicenses(args: readonly string[]): Promise<CliResult> {
  const cwd = await mkdtemp(join(tmpdir(), 'sovrium-licenses-'))
  try {
    return await captureCliCommand('licenses', args, { cwd })
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

/** The text between two level-2 headings of the markdown document. */
function part(markdown: string, from: string, to?: string): string {
  const start = markdown.indexOf(from)
  if (start === -1) return ''
  const end = to === undefined ? -1 : markdown.indexOf(to, start)
  return end === -1 ? markdown.slice(start) : markdown.slice(start, end)
}

/** One `### …` notice, from its heading to the next `### ` heading (or the end). */
function noticeBlock(notices: string, heading: RegExp): string {
  const lines = notices.split('\n')
  const first = lines.findIndex((line) => heading.test(line))
  if (first === -1) return ''
  const next = lines.findIndex((line, index) => index > first && line.startsWith('### '))
  return lines.slice(first, next === -1 ? undefined : next).join('\n')
}

/** Assert one MPL-2.0 component's notice: version, source, and the license text in full. */
function expectMplNotice(notices: string, name: string, sourceHost: string): void {
  const escaped = name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  const block = noticeBlock(notices, new RegExp(`^### ${escaped} \\d+\\.\\d+\\.\\d+ — MPL-2\\.0$`))
  expect(block, `a "### ${name} <version> — MPL-2.0" notice`).not.toBe('')
  expect(block).toMatch(new RegExp(`^Source: .*https://github\\.com/${sourceHost}`, 'm'))
  expect(block).toContain(MPL_TITLE)
  expect(block).toContain(MPL_LAST_HEADING)
}

/** Assert the parsed JSON document: its marker, its MPL notices, and that no textId dangles. */
function expectLicensesJson(stdout: string): void {
  const document = JSON.parse(stdout) as {
    format: string
    notices: readonly { name: string; license: string; text: string }[]
    components: readonly { name: string; version: string; textId: string }[]
    texts: readonly { id: string; text: string }[]
  }
  expect(document.format).toBe('sovrium-licenses')

  const mpl = document.notices.filter((notice) => notice.license === 'MPL-2.0')
  expect(mpl.map((notice) => notice.name).toSorted()).toEqual(['@resvg/resvg-wasm', 'lightningcss'])
  for (const notice of mpl) {
    expect(notice.text).toContain(MPL_TITLE)
    expect(notice.text).toContain(MPL_LAST_HEADING)
  }

  expect(document.components.map((component) => component.name)).toContain('effect')
  const textIds = new Set(document.texts.map((text) => text.id))
  const dangling = document.components.filter((component) => !textIds.has(component.textId))
  expect(dangling, 'components whose textId names no text').toEqual([])
}

test.describe('US-CLI-COMMANDS-LICENSES: `sovrium licenses`', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-LICENSES-001: prints both MPL-2.0 components with their version, source and full license text',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty working directory — no config, no licenses/ folder
      // WHEN: `sovrium licenses` is run with no flag
      const { stdout, exitCode } = await runLicenses([])

      // THEN: It exits 0 and the notices part holds both MPL-2.0 packages,
      // each with its version, a source pointer, and the MPL text through to
      // its final Exhibit B (the text in full, not a summary or a link)
      expect(exitCode).toBe(0)
      expect(stdout).toMatch(/^# Third-party licenses$/m)
      const notices = part(stdout, NOTICES_HEADING, OTHERS_HEADING)
      expect(notices).not.toBe('')
      expectMplNotice(notices, '@resvg/resvg-wasm', 'yisibl/resvg-js')
      expectMplNotice(notices, 'lightningcss', 'parcel-bundler/lightningcss')
    }
  )

  test(
    'CLI-COMMANDS-LICENSES-002: prints the PSF, OFL and Bun runtime notices, then every other package grouped under its license text',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty working directory
      // WHEN: `sovrium licenses` is run
      const { stdout, exitCode } = await runLicenses([])
      expect(exitCode).toBe(0)

      // THEN: The notices part also carries argparse (PSF), the embedded
      // Geist faces (OFL) and the Bun runtime, each with its own heading
      const notices = part(stdout, NOTICES_HEADING, OTHERS_HEADING)
      expect(notices).toMatch(/^### argparse \d+\.\d+\.\d+ — PSF-2\.0$/m)
      expect(notices).toMatch(/^### Geist and Geist Mono \(fonts\) — OFL-1\.1$/m)
      expect(notices).toMatch(/^### bun \d+\.\d+\.\d+ — MIT$/m)

      // AND: The second part lists the other packages under numbered text
      // groups — one heading per distinct text, as many as it announces —
      // with the engine's own dependencies among the listed packages
      const others = part(stdout, OTHERS_HEADING)
      const groups = others.split('\n').filter((line) => /^### Text \d+ of \d+ — /.test(line))
      expect(groups.length).toBeGreaterThan(0)
      const announced = Number(/^### Text 1 of (\d+) — /.exec(groups[0] ?? '')?.[1])
      expect(groups).toHaveLength(announced)
      expect(others).toMatch(/^- effect \d+\.\d+\.\d+/m)
      expect(others).toMatch(/^- hono \d+\.\d+\.\d+/m)
    }
  )

  test(
    'CLI-COMMANDS-LICENSES-003: --format json is one parseable document whose every component points to an existing text',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty working directory
      // WHEN: `sovrium licenses --format json` is run
      const { stdout, exitCode } = await runLicenses(['--format', 'json'])

      // THEN: It exits 0 with one sovrium-licenses document: both MPL-2.0
      // notices carry the full text, and no component's textId dangles
      expect(exitCode).toBe(0)
      expectLicensesJson(stdout)
    }
  )

  test(
    'CLI-COMMANDS-LICENSES-004: --output writes exactly the printed document to the file, creating parent directories',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty working directory and a target whose parents do not exist
      const cwd = await mkdtemp(join(tmpdir(), 'sovrium-licenses-output-'))
      try {
        const target = join(cwd, 'dist', 'notices', 'THIRD-PARTY-LICENSES.md')

        // WHEN: The document is printed once to stdout, then written with --output
        const printed = await captureCliCommand('licenses', [], { cwd })
        const written = await captureCliCommand('licenses', ['--output', target], { cwd })

        // THEN: Both exit 0, the file holds exactly the printed bytes, and the
        // --output run prints a short notice rather than the notices themselves
        expect(printed.exitCode).toBe(0)
        expect(written.exitCode).toBe(0)
        expect(await readFile(target, 'utf-8')).toBe(printed.stdout)
        expect(written.stdout).not.toContain(MPL_TITLE)
        expect(written.stdout).toContain(target)
      } finally {
        await rm(cwd, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-LICENSES-005: an unknown --format exits 1, prints no notices and names the accepted values',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: An empty working directory; the `markdown` alias is accepted
      // (positive control: the verb exists and an unknown subcommand is not
      // what makes the refusal below exit non-zero)
      const control = await runLicenses(['--format', 'markdown'])
      expect(control.exitCode).toBe(0)
      expect(control.stdout).toContain(MPL_TITLE)

      // WHEN: `sovrium licenses --format yaml` is run
      const { stdout, stderr, exitCode } = await runLicenses(['--format', 'yaml'])

      // THEN: It exits 1, stdout is empty, and the message names the value
      // asked for and the accepted md and json
      expect(exitCode).toBe(1)
      expect(stdout.trim()).toBe('')
      expect(stderr).toContain('"yaml"')
      expect(stderr).toMatch(/Accepted values:.*\bmd\b.*\bjson\b/)
    }
  )

  test(
    'CLI-COMMANDS-LICENSES-006: licenses --help names --format and --output, and sovrium --help lists the verb',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: The CLI is available
      // WHEN: `sovrium licenses --help` and `sovrium --help` are run
      const verbHelp = await runLicenses(['--help'])
      const topHelp = await captureCliCommand('--help')

      // THEN: The verb's help prints its usage with both flags and exits 0,
      // and the top-level help lists `sovrium licenses`
      expect(verbHelp.exitCode).toBe(0)
      expect(verbHelp.stdout).toContain('Usage: sovrium licenses')
      expect(verbHelp.stdout).toContain('--format')
      expect(verbHelp.stdout).toContain('--output')
      expect(topHelp.exitCode).toBe(0)
      expect(topHelp.stdout).toMatch(/sovrium licenses\s/)
    }
  )

  // ─── @regression test (consolidates all @spec behaviors) ──────────────────

  test(
    'CLI-COMMANDS-LICENSES-REGRESSION: print the notices as markdown and JSON, write them to a file, refuse an unknown format',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      const cwd = await mkdtemp(join(tmpdir(), 'sovrium-licenses-regression-'))
      try {
        const printed = await captureCliCommand('licenses', [], { cwd })

        await test.step('CLI-COMMANDS-LICENSES-001: both MPL-2.0 components with their full text', async () => {
          expect(printed.exitCode).toBe(0)
          const notices = part(printed.stdout, NOTICES_HEADING, OTHERS_HEADING)
          expectMplNotice(notices, '@resvg/resvg-wasm', 'yisibl/resvg-js')
          expectMplNotice(notices, 'lightningcss', 'parcel-bundler/lightningcss')
        })

        await test.step('CLI-COMMANDS-LICENSES-002: the other notices, then the grouped packages', async () => {
          const notices = part(printed.stdout, NOTICES_HEADING, OTHERS_HEADING)
          expect(notices).toMatch(/^### argparse \d+\.\d+\.\d+ — PSF-2\.0$/m)
          expect(notices).toMatch(/^### Geist and Geist Mono \(fonts\) — OFL-1\.1$/m)
          expect(notices).toMatch(/^### bun \d+\.\d+\.\d+ — MIT$/m)
          const others = part(printed.stdout, OTHERS_HEADING)
          expect(others).toMatch(/^### Text 1 of \d+ — /m)
          expect(others).toMatch(/^- effect \d+\.\d+\.\d+/m)
        })

        await test.step('CLI-COMMANDS-LICENSES-003: the JSON document and its text ids', async () => {
          const json = await captureCliCommand('licenses', ['--format', 'json'], { cwd })
          expect(json.exitCode).toBe(0)
          expectLicensesJson(json.stdout)
        })

        await test.step('CLI-COMMANDS-LICENSES-004: --output writes the same bytes', async () => {
          const target = join(cwd, 'dist', 'notices', 'THIRD-PARTY-LICENSES.md')
          const written = await captureCliCommand('licenses', ['--output', target], { cwd })
          expect(written.exitCode).toBe(0)
          expect(await readFile(target, 'utf-8')).toBe(printed.stdout)
          expect(written.stdout).not.toContain(MPL_TITLE)
        })

        await test.step('CLI-COMMANDS-LICENSES-005: an unknown --format is refused', async () => {
          const refused = await captureCliCommand('licenses', ['--format', 'yaml'], { cwd })
          expect(refused.exitCode).toBe(1)
          expect(refused.stdout.trim()).toBe('')
          expect(refused.stderr).toContain('"yaml"')
          expect(refused.stderr).toMatch(/Accepted values:.*\bmd\b.*\bjson\b/)
        })

        await test.step('CLI-COMMANDS-LICENSES-006: the help names the verb and its flags', async () => {
          const verbHelp = await captureCliCommand('licenses', ['--help'], { cwd })
          expect(verbHelp.exitCode).toBe(0)
          expect(verbHelp.stdout).toContain('--format')
          expect(verbHelp.stdout).toContain('--output')
          const topHelp = await captureCliCommand('--help')
          expect(topHelp.stdout).toMatch(/sovrium licenses\s/)
        })

        await test.step('a reader that closes the pipe early ends the verb quietly, exit 0', async () => {
          const piped = await captureCliClosingStdoutEarly('licenses', [], { cwd })
          expect(piped.received).toBeGreaterThan(0)
          expect(piped.stderr).toBe('')
          expect(piped.exitCode).toBe(0)
        })
      } finally {
        await rm(cwd, { recursive: true, force: true })
      }
    }
  )
})
