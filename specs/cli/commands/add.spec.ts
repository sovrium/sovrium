/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readdirSync, statSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for `sovrium add`, the verb that installs one optional resource
 * (a design critic, a copy editor, a browser the AI can drive) into a project.
 *
 * Source: docs/user-stories/as-developer/cli/commands/add.md
 *
 * Every test runs the CLI against a temporary folder; nothing boots a server.
 * The download of a skill resource is not asserted here (no network to its
 * publisher in an E2E run): it is unit-tested against an injected fetch.
 */

/** The four resources the catalogue starts with. */
const FIRST_RESOURCES = ['impeccable', 'humanizer', 'playwright', 'chrome-devtools'] as const

/** The config of a small field-visit log: enough for a folder to be a Sovrium project. */
const FIELDNOTES_APP_YAML = `name: fieldnotes
description: A visit log for a small field team.
tables:
  - id: 1
    name: visits
    fields:
      - id: 1
        name: site
        type: single-line-text
      - id: 2
        name: visited_on
        type: date
`

/** The `.mcp.json` a scaffold carries: one server, Sovrium's own. */
const SOVRIUM_ONLY_MCP_JSON = `${JSON.stringify(
  { mcpServers: { sovrium: { command: 'sovrium', args: ['mcp', '--project', '.'] } } },
  null,
  2
)}\n`

/** One catalogue row, as `sovrium add --list --json` prints it. */
interface ResourceRow {
  readonly id: string
  readonly name: string
  readonly kind: string
  readonly reason: string
  readonly licence: string
  readonly homepage: string
  readonly publisher: string
  readonly requires: unknown
  readonly install: Readonly<Record<string, unknown>>
}

/** A Sovrium project in a fresh temporary folder: its config and, by default, the scaffold's `.mcp.json`. */
async function makeProject(options: { readonly mcpJson?: string | false } = {}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-add-'))
  await writeFile(join(dir, 'app.yaml'), FIELDNOTES_APP_YAML)
  const mcpJson = options.mcpJson ?? SOVRIUM_ONLY_MCP_JSON
  if (mcpJson !== false) await writeFile(join(dir, '.mcp.json'), mcpJson)
  return dir
}

/** Every file under `root`, relative and sorted, with its size: what "writes nothing" is checked against. */
function filesUnder(root: string): ReadonlyArray<string> {
  const walk = (dir: string): ReadonlyArray<string> =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name)
      return entry.isDirectory() ? walk(path) : [`${relative(root, path)}:${statSync(path).size}`]
    })
  return walk(root).toSorted()
}

/** The catalogue, read the way the desktop app and an AI read it. */
async function catalogueRows(cwd: string): Promise<ReadonlyArray<ResourceRow>> {
  const { stdout, stderr, exitCode } = await captureCliCommand('add', ['--list', '--json'], { cwd })
  expect(exitCode, `sovrium add --list --json failed:\n${stderr}`).toBe(0)
  return JSON.parse(stdout) as ReadonlyArray<ResourceRow>
}

test.describe('US-CLI-COMMANDS-ADD: `sovrium add` Command Surface', () => {
  // ─── @spec tests ──────────────────────────────────────────────────────────

  test(
    'CLI-COMMANDS-ADD-001: should list the four optional resources with their reason and licence, write nothing, and print the same list when no name is given',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a field-visit log project, nothing optional installed yet
      const project = await makeProject()
      const before = filesUnder(project)
      try {
        // WHEN: the person asks which optional tools exist
        const listed = await captureCliCommand('add', ['--list'], { cwd: project })

        // THEN: the command succeeds and names each resource with its licence
        expect(listed.exitCode, listed.stderr).toBe(0)
        for (const id of FIRST_RESOURCES) {
          const line = listed.stdout.split('\n').find((candidate) => candidate.includes(id))
          expect(line, `${id} is not listed:\n${listed.stdout}`).toBeDefined()
        }
        expect(listed.stdout).toContain('Apache-2.0')
        expect(listed.stdout).toContain('MIT')

        // AND: each row carries its reason, the sentence the catalogue gives it
        const rows = await catalogueRows(project)
        for (const row of rows) {
          expect(listed.stdout, `${row.id}'s reason is not printed`).toContain(row.reason)
        }

        // AND: listing wrote nothing into the project
        expect(filesUnder(project)).toEqual(before)

        // WHEN: the command is called with no name at all
        const bare = await captureCliCommand('add', [], { cwd: project })

        // THEN: it prints the same list instead of an error
        expect(bare.exitCode, bare.stderr).toBe(0)
        expect(bare.stdout).toBe(listed.stdout)
        expect(filesUnder(project)).toEqual(before)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-ADD-002: should print the catalogue as JSON rows carrying every field, an exact package pin for an mcp row and an https address with a sha256 for a skill row',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project the desktop app has opened
      const project = await makeProject()
      try {
        // WHEN: the desktop app reads the catalogue
        const rows = await catalogueRows(project)

        // THEN: the four first resources are there, once each
        const ids = rows.map((row) => row.id)
        expect(ids.toSorted()).toEqual([...FIRST_RESOURCES].toSorted())
        expect(new Set(ids).size).toBe(ids.length)

        for (const row of rows) {
          // AND: every row carries every field the readers rely on
          expect(row.name.length, row.id).toBeGreaterThan(0)
          expect(['skill', 'mcp'], row.id).toContain(row.kind)
          expect(row.reason.length, row.id).toBeGreaterThan(20)
          expect(row.reason.length, row.id).toBeLessThanOrEqual(160)
          expect(row.licence, row.id).toMatch(/^(Apache-2\.0|MIT)$/)
          expect(row.homepage, row.id).toMatch(/^https:\/\//)
          expect(row.publisher.length, row.id).toBeGreaterThan(0)
          expect(row.requires, row.id).toBeDefined()

          if (row.kind === 'mcp') {
            // AND: an mcp row is the server entry, its package pinned exactly
            const server = row.install['server'] as { command?: unknown; args?: unknown }
            expect(typeof server?.command, row.id).toBe('string')
            const spelled = JSON.stringify(server)
            expect(spelled, `${row.id} is not pinned`).toMatch(/@\d+\.\d+\.\d+(?![\w.])/)
            expect(spelled, row.id).not.toContain('@latest')
            expect(spelled, row.id).not.toMatch(/@[\^~]/)
          } else {
            // AND: a skill row is an https archive, its checksum and its folder
            expect(row.install['url'], row.id).toMatch(/^https:\/\//)
            expect(row.install['sha256'], row.id).toMatch(/^[0-9a-f]{64}$/)
            expect(row.install['folder'], row.id).toMatch(/^[a-z0-9-]+$/)
          }
        }

        // AND: the kinds are the ones the catalogue promises
        expect(rows.find((row) => row.id === 'impeccable')?.kind).toBe('skill')
        expect(rows.find((row) => row.id === 'humanizer')?.kind).toBe('skill')
        expect(rows.find((row) => row.id === 'playwright')?.kind).toBe('mcp')
        expect(rows.find((row) => row.id === 'chrome-devtools')?.kind).toBe('mcp')
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-ADD-003: should add the playwright server to .mcp.json beside sovrium with its licence, and say it is already there on a second run without touching the file',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a scaffolded project whose .mcp.json holds Sovrium's own server
      const project = await makeProject()
      try {
        const playwright = (await catalogueRows(project)).find((row) => row.id === 'playwright')
        expect(playwright, 'the catalogue has no playwright row').toBeDefined()

        // WHEN: the person accepts the browser the AI proposed
        const added = await captureCliCommand('add', ['playwright'], { cwd: project })

        // THEN: it succeeds and prints the resource's licence
        expect(added.exitCode, added.stderr).toBe(0)
        expect(`${added.stdout}\n${added.stderr}`).toContain('Apache-2.0')

        // AND: .mcp.json gains the catalogue's entry and keeps Sovrium's
        const config = JSON.parse(await readFile(join(project, '.mcp.json'), 'utf-8')) as {
          readonly mcpServers: Readonly<Record<string, unknown>>
        }
        expect(Object.keys(config.mcpServers).toSorted()).toEqual(['playwright', 'sovrium'])
        expect(config.mcpServers['playwright']).toEqual(playwright?.install['server'])
        expect(config.mcpServers['sovrium']).toEqual({
          command: 'sovrium',
          args: ['mcp', '--project', '.'],
        })

        // WHEN: the same command runs again
        const written = await readFile(join(project, '.mcp.json'), 'utf-8')
        const again = await captureCliCommand('add', ['playwright'], { cwd: project })

        // THEN: it succeeds, says so, and the file is byte for byte what it was
        expect(again.exitCode, again.stderr).toBe(0)
        expect(`${again.stdout}\n${again.stderr}`).toMatch(/already/i)
        expect(await readFile(join(project, '.mcp.json'), 'utf-8')).toBe(written)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-ADD-004: should keep a playwright server the person wrote with another entry byte for byte and exit 1 naming it',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose owner wired Playwright by hand, in headless mode
      const handWritten = `${JSON.stringify(
        {
          mcpServers: {
            sovrium: { command: 'sovrium', args: ['mcp', '--project', '.'] },
            playwright: { command: 'npx', args: ['@playwright/mcp@0.0.30', '--headless'] },
          },
        },
        null,
        2
      )}\n`
      const project = await makeProject({ mcpJson: handWritten })
      try {
        // WHEN: the AI asks to add the catalogue's playwright on top of it
        const { exitCode, stdout, stderr } = await captureCliCommand('add', ['playwright'], {
          cwd: project,
        })

        // THEN: the command refuses, naming the server that is already the person's
        expect(exitCode).toBe(1)
        expect(`${stdout}\n${stderr}`).toContain('playwright')
        expect(`${stdout}\n${stderr}`).toContain('.mcp.json')

        // AND: the hand-written file is untouched
        expect(await readFile(join(project, '.mcp.json'), 'utf-8')).toBe(handWritten)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-ADD-005: should refuse an unknown name in plain words with the closest id, and send a library entry name to sovrium library add, writing nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project, and a model that misspells a resource
      const project = await makeProject()
      const before = filesUnder(project)
      try {
        // WHEN: it asks for "playwrite"
        const typo = await captureCliCommand('add', ['playwrite'], { cwd: project })

        // THEN: exit 1, a plain sentence, the closest id and the list command
        expect(typo.exitCode).toBe(1)
        const typoText = `${typo.stdout}\n${typo.stderr}`
        expect(typoText).toContain('playwrite')
        expect(typoText).toMatch(/no optional resource/i)
        expect(typoText).toMatch(/did you mean playwright/i)
        expect(typoText).toContain('sovrium add --list')
        expect(typoText).not.toMatch(/\bat [\w/.-]+:\d+/)

        // AND: nothing was written
        expect(filesUnder(project)).toEqual(before)

        // WHEN: it asks for a library connection by its name
        const library = await captureCliCommand('add', ['brevo'], { cwd: project })

        // THEN: exit 1, and the answer is the library's own verb (its exact
        //       wording, the full library id, is CLI-COMMANDS-ADD-008)
        expect(library.exitCode).toBe(1)
        expect(`${library.stdout}\n${library.stderr}`).toContain('sovrium library add ')

        // AND: still nothing was written
        expect(filesUnder(project)).toEqual(before)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-ADD-008: should answer a library entry asked by its short name with the one command that installs it, its full library id',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project, and a person who asks for "brevo", the short name of the
      //        library connection connection/brevo
      const project = await makeProject()
      const before = filesUnder(project)
      try {
        // WHEN: they ask `sovrium add` for it
        const asked = await captureCliCommand('add', ['brevo'], { cwd: project })
        const text = `${asked.stdout}\n${asked.stderr}`

        // THEN: exit 1, and the command offered is the one the library accepts
        expect(asked.exitCode).toBe(1)
        expect(text).toContain('`sovrium library add connection/brevo`')

        // AND: no command the library refuses is offered. Control: the library
        //      itself refuses the short name, so offering it would send the
        //      person to a second error
        const shortName = await captureCliCommand('library', ['add', 'brevo', '--dry-run'], {
          cwd: project,
        })
        expect(shortName.exitCode).toBe(1)
        expect(`${shortName.stdout}\n${shortName.stderr}`).toMatch(/no library entry "brevo"/i)
        expect(text).not.toContain('`sovrium library add brevo`')

        // AND: nothing was written
        expect(filesUnder(project)).toEqual(before)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-ADD-006: should describe the impeccable install under --dry-run, address, sha256, both skills folders, licence and the DESIGN.md next step, writing nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a project whose owner wants to see before accepting a design critic
      const project = await makeProject()
      const before = filesUnder(project)
      try {
        const impeccable = (await catalogueRows(project)).find((row) => row.id === 'impeccable')
        expect(impeccable, 'the catalogue has no impeccable row').toBeDefined()

        // WHEN: the dry run is asked for
        const { exitCode, stdout, stderr } = await captureCliCommand(
          'add',
          ['impeccable', '--dry-run'],
          { cwd: project }
        )

        // THEN: it succeeds and states where it would download from, and the checksum
        expect(exitCode, stderr).toBe(0)
        expect(stdout).toContain(String(impeccable?.install['url']))
        expect(stdout).toContain(String(impeccable?.install['sha256']))

        // AND: both skills folders it would write, and the licence
        expect(stdout).toContain('.agents/skills/')
        expect(stdout).toContain('.claude/skills/')
        expect(stdout).toContain('Apache-2.0')

        // AND: the command that writes the records Impeccable reads
        expect(stdout).toContain('sovrium design-system')
        expect(stdout).toContain('--format design-md --output DESIGN.md')

        // AND: nothing was written
        expect(filesUnder(project)).toEqual(before)
        expect(existsSync(join(project, '.agents'))).toBe(false)
        expect(existsSync(join(project, '.claude'))).toBe(false)
      } finally {
        await rm(project, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-ADD-007: should refuse outside a Sovrium project, saying to run sovrium init first, and write nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: an ordinary folder with a note in it and no Sovrium config
      const folder = await mkdtemp(join(tmpdir(), 'sovrium-add-outside-'))
      await writeFile(join(folder, 'notes.txt'), 'Ideas for the field team.\n')
      const before = filesUnder(folder)
      try {
        // WHEN: someone runs the install there
        const { exitCode, stdout, stderr } = await captureCliCommand('add', ['playwright'], {
          cwd: folder,
        })

        // THEN: exit 1, pointing at init
        expect(exitCode).toBe(1)
        expect(`${stdout}\n${stderr}`).toContain('sovrium init')

        // AND: no .mcp.json appeared, nothing else either
        expect(existsSync(join(folder, '.mcp.json'))).toBe(false)
        expect(filesUnder(folder)).toEqual(before)
      } finally {
        await rm(folder, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE test replaying each @spec of the file as a test.step(). No server boots.
  // ==========================================================================

  test(
    'CLI-COMMANDS-ADD-REGRESSION: the sovrium add workflow lists, installs an MCP resource and refuses an unknown name',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      const project = await makeProject()
      const outside = await mkdtemp(join(tmpdir(), 'sovrium-add-reg-outside-'))
      try {
        const rows = await catalogueRows(project)

        await test.step('CLI-COMMANDS-ADD-001: List the resources and write nothing', async () => {
          const before = filesUnder(project)
          const listed = await captureCliCommand('add', ['--list'], { cwd: project })
          expect(listed.exitCode, listed.stderr).toBe(0)
          for (const row of rows) expect(listed.stdout).toContain(row.reason)
          const bare = await captureCliCommand('add', [], { cwd: project })
          expect(bare.stdout).toBe(listed.stdout)
          expect(filesUnder(project)).toEqual(before)
        })

        await test.step('CLI-COMMANDS-ADD-002: Print the catalogue as pinned JSON rows', async () => {
          expect(rows.map((row) => row.id).toSorted()).toEqual([...FIRST_RESOURCES].toSorted())
          for (const row of rows) {
            if (row.kind === 'mcp') {
              expect(JSON.stringify(row.install['server']), row.id).toMatch(
                /@\d+\.\d+\.\d+(?![\w.])/
              )
            } else {
              expect(row.install['sha256'], row.id).toMatch(/^[0-9a-f]{64}$/)
            }
          }
        })

        await test.step('CLI-COMMANDS-ADD-006: Describe the impeccable install under --dry-run', async () => {
          const before = filesUnder(project)
          const dry = await captureCliCommand('add', ['impeccable', '--dry-run'], { cwd: project })
          expect(dry.exitCode, dry.stderr).toBe(0)
          expect(dry.stdout).toContain('.agents/skills/')
          expect(dry.stdout).toContain('--format design-md --output DESIGN.md')
          expect(filesUnder(project)).toEqual(before)
        })

        await test.step('CLI-COMMANDS-ADD-003: Add playwright, then say it is already there', async () => {
          const added = await captureCliCommand('add', ['playwright'], { cwd: project })
          expect(added.exitCode, added.stderr).toBe(0)
          const config = JSON.parse(await readFile(join(project, '.mcp.json'), 'utf-8')) as {
            readonly mcpServers: Readonly<Record<string, unknown>>
          }
          expect(Object.keys(config.mcpServers).toSorted()).toEqual(['playwright', 'sovrium'])
          const written = await readFile(join(project, '.mcp.json'), 'utf-8')
          const again = await captureCliCommand('add', ['playwright'], { cwd: project })
          expect(again.exitCode).toBe(0)
          expect(await readFile(join(project, '.mcp.json'), 'utf-8')).toBe(written)
        })

        await test.step('CLI-COMMANDS-ADD-004: Keep a hand-written playwright server', async () => {
          const handWritten = `${JSON.stringify(
            { mcpServers: { playwright: { command: 'npx', args: ['@playwright/mcp@0.0.30'] } } },
            null,
            2
          )}\n`
          await writeFile(join(project, '.mcp.json'), handWritten)
          const refused = await captureCliCommand('add', ['playwright'], { cwd: project })
          expect(refused.exitCode).toBe(1)
          expect(await readFile(join(project, '.mcp.json'), 'utf-8')).toBe(handWritten)
        })

        await test.step('CLI-COMMANDS-ADD-005: Refuse an unknown name with the closest id', async () => {
          const typo = await captureCliCommand('add', ['playwrite'], { cwd: project })
          expect(typo.exitCode).toBe(1)
          expect(`${typo.stdout}\n${typo.stderr}`).toMatch(/did you mean playwright/i)
          const library = await captureCliCommand('add', ['brevo'], { cwd: project })
          expect(library.exitCode).toBe(1)
          expect(`${library.stdout}\n${library.stderr}`).toContain('sovrium library add ')
        })

        await test.step('CLI-COMMANDS-ADD-008: Answer a library short name with its full id', async () => {
          const asked = await captureCliCommand('add', ['brevo'], { cwd: project })
          const text = `${asked.stdout}\n${asked.stderr}`
          expect(asked.exitCode).toBe(1)
          expect(text).toContain('`sovrium library add connection/brevo`')
          expect(text).not.toContain('`sovrium library add brevo`')
        })

        await test.step('CLI-COMMANDS-ADD-007: Refuse outside a Sovrium project', async () => {
          const outsideRun = await captureCliCommand('add', ['playwright'], { cwd: outside })
          expect(outsideRun.exitCode).toBe(1)
          expect(`${outsideRun.stdout}\n${outsideRun.stderr}`).toContain('sovrium init')
          expect(existsSync(join(outside, '.mcp.json'))).toBe(false)
        })
      } finally {
        await rm(project, { recursive: true, force: true })
        await rm(outside, { recursive: true, force: true })
      }
    }
  )
})
