/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { templatePath } from '@/specs/fixtures/templates'
import { projectNotes } from '@/specs/helpers/project-notes'

/**
 * E2E Tests for the "Coming from <tool>" section of a template
 *
 * Source: docs/user-stories/as-developer/cli/template-migrate-section.md
 *
 * A template made to take in a tool's data declares, in the `migrate` block of
 * its `template.yaml`, how to bring it in. The block is rendered as a
 * `## Coming from <tool>` section into the notes `sovrium init` writes (the
 * brief an assistant reads first, then `PRODUCT.md`). A template that takes in
 * several tools lists one entry per tool, and each gets a section of its own.
 *
 * The expected steps, notes and fetch source are read from the templates'
 * manifests on disk, never restated here, so a change to a manifest's wording
 * cannot redden this file. Airtable names a `fetch` source; Microsoft Forms,
 * read from the workbook it exports, names none; the `SEVERAL_TOOLS` template
 * lists two tools.
 */

interface MigrateBlock {
  readonly tool: string
  readonly fetch?: string
  readonly steps: readonly string[]
  readonly notes?: string
}

/** A template whose `migrate` lists several tools: a rename or a merge is a change here. */
const SEVERAL_TOOLS = 'registrations'

/** The tools a template's manifest says how to come from: one mapping, or a list of them. */
function migrateBlocks(slug: string): readonly MigrateBlock[] {
  const { migrate } = Bun.YAML.parse(
    readFileSync(templatePath(slug, 'template.yaml'), 'utf-8')
  ) as { readonly migrate?: MigrateBlock | readonly MigrateBlock[] }
  expect(migrate, `${slug}/template.yaml declares no migrate block`).toBeDefined()
  return [migrate!].flat()
}

/** The one `migrate` block of a template that takes in one tool. */
function migrateBlock(slug: string): MigrateBlock {
  const blocks = migrateBlocks(slug)
  expect(blocks, `${slug}/template.yaml lists several tools`).toHaveLength(1)
  return blocks[0]!
}

/** Runs of whitespace as one space, so a reflowed paragraph still matches its source. */
function squash(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** A temporary directory, removed by the returned cleanup. */
async function scratch(label: string): Promise<{
  readonly dir: string
  readonly cleanup: () => Promise<void>
}> {
  const dir = await mkdtemp(join(tmpdir(), `sovrium-migrate-${label}-`))
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

/**
 * The notes `sovrium init <dir> --template <slug>` writes: the brief an AI
 * client loads, then `PRODUCT.md`.
 */
async function scaffoldedNotes(slug: string): Promise<string> {
  const target = await scratch(slug)
  try {
    const dir = join(target.dir, 'app')
    const { stdout, stderr, exitCode } = await captureCliCommand('init', [dir, '--template', slug])
    expect(exitCode, `${stdout}\n${stderr}`).toBe(0)
    return await projectNotes(dir)
  } finally {
    await target.cleanup()
  }
}

/** The body of a `## Coming from <tool>` section, up to the next `## ` heading, or undefined. */
function comingFromSection(document: string, tool: string): string | undefined {
  const heading = `## Coming from ${tool}`
  const start = document.split('\n').findIndex((line) => line.trim() === heading)
  if (start === -1) return undefined
  const lines = document.split('\n').slice(start + 1)
  const end = lines.findIndex((line) => line.startsWith('## '))
  return (end === -1 ? lines : lines.slice(0, end)).join('\n')
}

/**
 * CLI-TEMPLATE-MIGRATE-001 / -003: the section exists, carries every step in
 * the manifest's order, and the notes after the last step.
 */
function expectStepsThenNotes(document: string, block: MigrateBlock, label: string): void {
  const section = comingFromSection(document, block.tool)
  expect(section, `${label} has no "## Coming from ${block.tool}" section`).toBeDefined()
  const body = squash(section!)

  const positions = block.steps.map((step) => body.indexOf(squash(step)))
  block.steps.forEach((step, index) => {
    expect(positions[index], `${label}: step ${index + 1} missing: ${step}`).toBeGreaterThan(-1)
  })
  expect(positions, `${label}: the steps are out of the manifest's order`).toEqual(
    positions.toSorted((a, b) => a - b)
  )

  if (block.notes !== undefined) {
    const notesAt = body.indexOf(squash(block.notes))
    expect(notesAt, `${label}: the notes are missing`).toBeGreaterThan(-1)
    expect(notesAt, `${label}: the notes come before the last step`).toBeGreaterThan(
      positions.at(-1)!
    )
  }
}

/**
 * CLI-TEMPLATE-MIGRATE-003: with no fetch source, no line of the section offers
 * the one-command start. A step may still name `--from`, an option of
 * `sovrium import` too, so the whole command is what must be absent.
 */
function expectNoFromLine(document: string, block: MigrateBlock, label: string): void {
  expect(block.fetch, `${block.tool}'s migrate block names a fetch source`).toBeUndefined()
  const section = comingFromSection(document, block.tool)
  expect(section, `${label} has no "## Coming from ${block.tool}" section`).toBeDefined()
  expect(section!, `${label}: a fetch-less section offers a one-command start`).not.toContain(
    'sovrium init <dir> --from'
  )
}

/** CLI-TEMPLATE-MIGRATE-004: the section's last line names `sovrium init <dir> --from <fetch>`. */
function expectClosingFromLine(document: string, block: MigrateBlock, label: string): void {
  expect(block.fetch, `${block.tool}'s migrate block names no fetch source`).toBeDefined()
  const section = comingFromSection(document, block.tool)
  expect(section, `${label} has no "## Coming from ${block.tool}" section`).toBeDefined()
  const lastLine = section!
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .at(-1)
  expect(lastLine, `${label}: the section's last line`).toContain(
    `sovrium init <dir> --from ${block.fetch!}`
  )
}

/** CLI-TEMPLATE-MIGRATE-002: no section without a migrate block, and one with it. */
function expectSectionOnlyWithMigrate(withoutMigrate: string, withMigrate: string): void {
  expect(withoutMigrate.split('\n').some((line) => line.startsWith('## Coming from'))).toBe(false)
  // The control: the same renderer writes the section when the block is there
  expect(comingFromSection(withMigrate, migrateBlock('crm').tool)).toBeDefined()
}

/**
 * CLI-TEMPLATE-MIGRATE-005: one section per tool, in the manifest's order, each
 * complete on its own: its steps, its notes, its own one-command start, and
 * nothing of another tool's.
 */
function expectOneSectionPerTool(document: string, blocks: readonly MigrateBlock[]): void {
  expect(blocks.length, 'the template lists a single tool, so this proves nothing').toBeGreaterThan(
    1
  )
  const headings = document
    .split('\n')
    .filter((line) => line.startsWith('## Coming from '))
    .map((line) => line.trim())
  expect(headings, 'one section per tool, in the order of the manifest').toEqual(
    blocks.map(({ tool }) => `## Coming from ${tool}`)
  )

  for (const block of blocks) {
    const label = `the ${block.tool} section`
    expectStepsThenNotes(document, block, label)
    if (block.fetch === undefined) expectNoFromLine(document, block, label)
    else expectClosingFromLine(document, block, label)
    const body = squash(comingFromSection(document, block.tool)!)
    for (const other of blocks.filter(({ tool }) => tool !== block.tool)) {
      for (const step of other.steps) {
        expect(body, `${label} holds a step of ${other.tool}`).not.toContain(squash(step))
      }
    }
  }
}

test.describe('US-CLI-TEMPLATE-MIGRATE-SECTION: the "Coming from <tool>" section', () => {
  // ── @spec tests ────────────────────────────────────────────────────────────

  test(
    'CLI-TEMPLATE-MIGRATE-001: init --template crm writes notes whose "Coming from Airtable" section carries the steps in order, then the notes',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the crm template, whose template.yaml declares a migrate block
      const block = migrateBlock('crm')
      // WHEN: a project is scaffolded from it
      const notes = await scaffoldedNotes('crm')
      // THEN: its notes have the section, every step in order, then the notes
      expectStepsThenNotes(notes, block, 'the notes')
    }
  )

  test(
    'CLI-TEMPLATE-MIGRATE-002: a template without a migrate block writes no "Coming from" section',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: hello-world, which declares no migrate block, and crm, which does
      // WHEN: a project is scaffolded from each
      const helloWorld = await scaffoldedNotes('hello-world')
      const crm = await scaffoldedNotes('crm')
      // THEN: hello-world's notes have no "Coming from" section, crm's has one
      expectSectionOnlyWithMigrate(helloWorld, crm)
    }
  )

  test(
    'CLI-TEMPLATE-MIGRATE-003: a template read from a file export (staff-requests) writes the steps, then the notes, and no one-command start',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the staff-requests template, whose migrate block names no fetch source
      const block = migrateBlock('staff-requests')
      // WHEN: a project is scaffolded from it
      const notes = await scaffoldedNotes('staff-requests')
      // THEN: its section carries every step in order, then the notes
      expectStepsThenNotes(notes, block, 'the notes')
      // AND: it offers no one-command start, since there is nothing to fetch
      expectNoFromLine(notes, block, 'the notes')
    }
  )

  test(
    'CLI-TEMPLATE-MIGRATE-004: with a fetch source, the section ends with sovrium init <dir> --from <fetch>',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: the crm migrate block, which names a fetch source
      const block = migrateBlock('crm')
      // WHEN: a project is scaffolded from it
      const notes = await scaffoldedNotes('crm')
      // THEN: the section's last line names the one-command start
      expectClosingFromLine(notes, block, 'the notes')
    }
  )

  test(
    'CLI-TEMPLATE-MIGRATE-005: a template that takes in several tools writes one "Coming from" section per tool, each with its own steps, notes and --from start',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)
      // GIVEN: a template whose migrate lists two tools
      const blocks = migrateBlocks(SEVERAL_TOOLS)
      // WHEN: a project is scaffolded from it
      const notes = await scaffoldedNotes(SEVERAL_TOOLS)
      // THEN: its notes have one section per tool, in order, each complete on
      // its own and holding no step of the other
      expectOneSectionPerTool(notes, blocks)
    }
  )

  // ── @regression test ───────────────────────────────────────────────────────

  test(
    'CLI-TEMPLATE-MIGRATE-REGRESSION: a developer leaving Airtable or Microsoft Forms reads, in the scaffolded project, how to bring their data in',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(300_000)
      const block = migrateBlock('crm')
      const notes = await scaffoldedNotes('crm')

      await test.step('CLI-TEMPLATE-MIGRATE-001: the section in the notes carries the steps in order, then the notes', async () => {
        expectStepsThenNotes(notes, block, 'the notes')
      })

      await test.step('CLI-TEMPLATE-MIGRATE-002: a template without a migrate block has no section', async () => {
        expectSectionOnlyWithMigrate(await scaffoldedNotes('hello-world'), notes)
      })

      await test.step('CLI-TEMPLATE-MIGRATE-003: a fetch-less template has the steps, the notes and no one-command start', async () => {
        const forms = migrateBlock('staff-requests')
        const formsNotes = await scaffoldedNotes('staff-requests')
        expectStepsThenNotes(formsNotes, forms, 'the notes')
        expectNoFromLine(formsNotes, forms, 'the notes')
      })

      await test.step('CLI-TEMPLATE-MIGRATE-004: the section ends with the --from one-command start', async () => {
        expectClosingFromLine(notes, block, 'the notes')
      })

      await test.step('CLI-TEMPLATE-MIGRATE-005: a template that takes in several tools has one complete section per tool', async () => {
        expectOneSectionPerTool(await scaffoldedNotes(SEVERAL_TOOLS), migrateBlocks(SEVERAL_TOOLS))
      })
    }
  )
})
