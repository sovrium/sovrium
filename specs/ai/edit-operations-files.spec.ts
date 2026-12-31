/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { cp, mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { appOf } from '@/specs/helpers/app-layout'
import {
  expectStarts,
  inWindow,
  readProject,
  runOp,
  whileRunning,
  withProject,
  type ProjectFiles,
} from '@/specs/helpers/edit-operation-project'

/**
 * E2E Tests for the file an edit operation writes to, and how the whole project
 * is put back
 *
 * Source: docs/user-stories/as-business-owner/ai/edit-operations-files.md
 *         (US-AI-EDIT-OPERATIONS-FILES)
 * The same operations on one file: specs/ai/edit-operations-coverage.spec.ts
 *
 * The app is written in many files joined by `$ref`, with comments, a list
 * inside a page's file, and a record sheet two pages share. Files are compared
 * whole: what a change did not reach is byte for byte what it was.
 */

test.use({ serverMode: 'inprocess' })

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** A studio's companies and tasks, one part to a file. */
const STUDIO: ProjectFiles = {
  'app.yaml': `# Atelier Lune. Every part is in a file of its own, under config/.
name: atelier
version: 1.0.0
design:
  $ref: ./config/design.yaml
auth:
  strategies:
    - type: emailAndPassword
tables:
  - $ref: ./config/tables/companies.yaml
  - $ref: ./config/tables/tasks.yaml
pages:
  - $ref: ./config/pages/companies.yaml
  - $ref: ./config/pages/tasks.yaml
  - $ref: ./config/pages/archive.yaml
automations:
  - $ref: ./config/automations/monday-list.yaml
`,
  'config/design.yaml': `# The colours of the studio.
baseline: extend
colorScheme: light
`,
  'config/tables/companies.yaml': `# The companies the studio works for.
id: 1
name: companies
label: Company
labelPlural: Companies
fields:
  # The name comes first: every list shows it.
  - { id: 1, name: name, label: Name, type: single-line-text, required: true }
  - id: 2
    name: size
    label: Size
    type: single-select
    options: [Small, Large] # as the studio says it
permissions:
  read: authenticated
  create: authenticated
  update: authenticated
  delete: [admin]
`,
  'config/tables/tasks.yaml': `# What is left to do.
id: 2
name: tasks
label: Task
labelPlural: Tasks
fields:
  - { id: 1, name: title, label: Title, type: single-line-text, required: true }
  - { id: 2, name: status, label: Status, type: single-select, options: [To do, Done] }
permissions:
  read: authenticated
  create: authenticated
  update: authenticated
  delete: [admin]
`,
  'config/pages/companies.yaml': `# The companies, and the sheet that opens on each.
name: companies
path: /companies
access: authenticated
components:
  - $ref: ./_companies-list.yaml
  - $ref: ./_company-record.yaml
`,
  'config/pages/_companies-list.yaml': `# The companies as rows.
type: table
dataSource: { table: companies }
columns:
  - { field: name } # always first
  - { field: size }
onRowClick: { action: openSheet, component: company-record }
`,
  'config/pages/_company-record.yaml': `# One company, on the companies page and on the tasks page.
type: sheet
id: company-record
dataSource: { table: companies }
recordFields:
  - { name: name, type: single-line-text }
  - { name: size, type: single-select }
`,
  'config/pages/tasks.yaml': `name: tasks
path: /tasks
access: authenticated
components:
  - type: table
    dataSource: { table: tasks }
    columns:
      - { field: title }
      - { field: status }
  - $ref: ./_company-record.yaml
`,
  'config/pages/archive.yaml': `name: archive
path: /archive
access: authenticated
components:
  - type: table
    dataSource: { table: tasks }
    columns:
      - { field: title }
`,
  'config/automations/monday-list.yaml': `# Every Monday, what is left to do.
name: monday-list
trigger: { type: cron, expression: '0 9 * * 1' }
actions:
  - name: records
    type: record
    operator: list
    props:
      table: tasks
      filter:
        conditions:
          - { field: status, operator: equals, value: To do }
`,
}

/** The same studio, with a page whose whole content is the archive page's too. */
const SHARED_CONTENT: ProjectFiles = {
  ...STUDIO,
  'config/pages/archive.yaml': `name: archive
path: /archive
access: authenticated
components:
  $ref: ./_task-rows.yaml
`,
  'config/pages/tasks.yaml': `name: tasks
path: /tasks
access: authenticated
components:
  $ref: ./_task-rows.yaml
`,
  'config/pages/_task-rows.yaml': `- type: table
  dataSource: { table: tasks }
  columns:
    - { field: title }
    - { field: status }
`,
}

/** A studio's tasks, written in one file by a person who comments. */
const ONE_FILE = `# Atelier Lune, by Lise.
name: atelier
auth:
  strategies:
    - type: emailAndPassword # nobody signs up alone
tables:
  # What is left to do.
  - id: 1
    name: tasks
    label: Task
    labelPlural: Tasks
    fields:
      - { id: 1, name: title, label: Title, type: single-line-text, required: true }
pages:
  - name: tasks # opened every morning
    path: /tasks
    access: authenticated
    components:
      - type: table
        dataSource: { table: tasks }
        columns: [{ field: title }]
`

/** The studio, its kinds of thing kept together in one other file. */
const LIST_ELSEWHERE: ProjectFiles = {
  'app.yaml': `name: atelier
auth:
  strategies:
    - type: emailAndPassword
tables:
  $ref: ./things.yaml
`,
  'things.yaml': `# Everything the studio keeps.
- id: 1
  name: tasks # what is left to do
  label: Task
  labelPlural: Tasks
  fields:
    - { id: 1, name: title, label: Title, type: single-line-text, required: true }
`,
}

/** The studio, with a companies page that also shows the tasks, as the tasks page does. */
const OWN_AND_SHARED: ProjectFiles = {
  ...STUDIO,
  'config/pages/companies.yaml': `name: companies
path: /companies
access: authenticated
components:
  - $ref: ./_companies-list.yaml
  - $ref: ./_task-rows.yaml
`,
  'config/pages/_companies-list.yaml': `# The companies as rows.
type: table
dataSource: { table: companies }
columns:
  - { field: name }
`,
  'config/pages/tasks.yaml': `name: tasks
path: /tasks
access: authenticated
components:
  - $ref: ./_task-rows.yaml
`,
  'config/pages/_task-rows.yaml': `type: table
dataSource: { table: tasks }
columns:
  - { field: title }
`,
}

const SUPPLIERS = { entities: [{ name: 'Suppliers' }] } as const
const SUPPLIERS_FILE = 'config/tables/suppliers.yaml'
const WELCOME = {
  name: 'Welcome a company',
  entity: 'Companies',
  when: 'added',
  do: 'email',
  to: 'lise@atelier-lune.example',
  subject: 'A new company',
  message: 'It is in the list.',
} as const

const VAT_NUMBER = { entity: 'Companies', name: 'VAT number', kind: 'text' } as const
const COMPANIES = 'config/tables/companies.yaml'
const LIST = 'config/pages/_companies-list.yaml'
const SHEET = 'config/pages/_company-record.yaml'

/** The files that differ between two readings of a project. */
const changedBetween = (
  before: Readonly<Record<string, string>>,
  after: Readonly<Record<string, string>>
): readonly string[] =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((path) => before[path] !== after[path])
    .toSorted()

/** `after` holds every line of `before`, in order, and names the new detail once. */
function expectOnlyAdded(before: string | undefined, after: string | undefined): void {
  const lines = (after ?? '').split('\n')
  const kept = (before ?? '').split('\n').reduce((from, line) => {
    const at = lines.indexOf(line, from)
    expect(at, `a line was changed or lost: ${line}`).toBeGreaterThanOrEqual(from)
    return at + 1
  }, 0)
  expect(kept).toBeGreaterThan(1)
  expect(lines.filter((line) => /vat_number/.test(line))).toHaveLength(1)
}

/** Every line of `before` is still in `after`, in order; answers the lines added. */
function addedLines(before: string | undefined, after: string | undefined): readonly string[] {
  const lines = (after ?? '').split('\n')
  const kept = new Set<number>()
  for (const line of (before ?? '').split('\n')) {
    const at = lines.indexOf(line, Math.max(-1, ...kept) + 1)
    expect(at, `a line was changed or lost: ${line}`).toBeGreaterThanOrEqual(0)
    kept.add(at)
  }
  return lines.filter((line, index) => !kept.has(index) && line.trim() !== '')
}

// ---------------------------------------------------------------------------
// The behaviours
// ---------------------------------------------------------------------------

async function expectWrittenWhereItLives(): Promise<void> {
  // GIVEN: companies in a file of their own, with comments
  await withProject(STUDIO, async (root) => {
    const before = await readProject(root)

    // WHEN: a VAT number is added
    const result = await runOp(root, 'add_field', VAT_NUMBER)

    // THEN: done; that file holds it, its comments kept, and the root file is untouched
    expect(result.status, result.summary).toBe('done')
    const after = await readProject(root)
    expect(after['app.yaml']).toBe(before['app.yaml'])
    expect(after[COMPANIES]).toContain('VAT number')
    expect(after[COMPANIES]).toContain('# The name comes first: every list shows it.')
    expect(after[COMPANIES]).toContain('options: [Small, Large] # as the studio says it')
    await expectStarts(root, 'a detail was added in a file of its own')
  })
}

async function expectEveryKindOfChange(): Promise<void> {
  // GIVEN: an app in many files
  await withProject(STUDIO, async (root) => {
    // WHEN: a choice is added, a word renamed, a rule set, an automation rescheduled, a page removed
    const calls: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
      [
        'change',
        { thing: 'Size', in: 'Companies', setting: 'choices', value: ['Small', 'Large', 'Huge'] },
      ],
      ['rename_label', { from: 'Tasks', to: 'Errands' }],
      ['set_access', { entity: 'Companies', can: 'delete', who: 'signed-in' }],
      ['change', { thing: 'monday-list', setting: 'schedule', value: 'every friday at 9:00' }],
      ['remove', { thing: '/archive' }],
    ]
    for (const [name, args] of calls) {
      const result = await runOp(root, name, args)
      // THEN: each is done
      expect(result.status, `${name}: ${result.summary}`).toBe('done')
    }

    // AND: each is in its own file, and the app starts
    const after = await readProject(root)
    expect(after[COMPANIES]).toContain('Huge')
    expect(after['config/tables/tasks.yaml']).toContain('Errands')
    expect(after['config/automations/monday-list.yaml']).toMatch(/friday|\* \* 5/i)
    expect(after['app.yaml']).not.toContain('archive.yaml')
    await expectStarts(root, 'five changes in many files')
  })
}

async function expectInnermostFileWritten(): Promise<void> {
  // GIVEN: a list written in a file inside the page's file
  await withProject(STUDIO, async (root) => {
    const before = await readProject(root)

    // WHEN: a detail is added to its kind of thing
    const result = await runOp(root, 'add_field', VAT_NUMBER)

    // THEN: the innermost file holds the new column, its comments kept, and the page's file is untouched
    expect(result.status, result.summary).toBe('done')
    const after = await readProject(root)
    expectOnlyAdded(before[LIST], after[LIST])
    expect(after['config/pages/companies.yaml']).toBe(before['config/pages/companies.yaml'])
  })
}

/** Move a file of the project out of it, and leave a link where it was. */
async function linkElsewhere(root: string, path: string): Promise<string> {
  const elsewhere = await mkdtemp(join(tmpdir(), 'sovrium-elsewhere-'))
  await rename(join(root, path), join(elsewhere, 'moved.yaml'))
  await symlink(join(elsewhere, 'moved.yaml'), join(root, path))
  return elsewhere
}

async function expectAllFilesOrNone(): Promise<void> {
  // GIVEN: companies in a plain file, their list in a file that is a link to elsewhere
  await withProject(STUDIO, async (root) => {
    const elsewhere = await linkElsewhere(root, LIST)
    try {
      const before = await readProject(root)
      const list = await Bun.file(join(elsewhere, 'moved.yaml')).text()

      // WHEN: a detail that both must hold is added
      const result = await runOp(root, 'add_field', VAT_NUMBER)

      // THEN: refused, naming the file, and neither is touched
      expect(result.status).toBe('refused')
      expect(result.summary).toContain('_companies-list.yaml')
      expect(changedBetween(before, await readProject(root))).toEqual([])
      expect(await Bun.file(join(elsewhere, 'moved.yaml')).text()).toBe(list)
      // AND: a change of the plain file alone is made, so the link is what stopped it
      const alone = await runOp(root, 'change', {
        thing: 'Size',
        in: 'Companies',
        setting: 'choices',
        value: ['Small', 'Large', 'Huge'],
      })
      expect(alone.status, alone.summary).toBe('done')
    } finally {
      await rm(elsewhere, { recursive: true, force: true })
    }
  })
}

async function expectSharedSheetWrittenOnce(): Promise<void> {
  // GIVEN: a record sheet written once and used by two pages
  await withProject(STUDIO, async (root) => {
    const before = await readProject(root)

    // WHEN: a detail is added
    const result = await runOp(root, 'add_field', VAT_NUMBER)

    // THEN: the sheet's file holds it once; neither page's file changed
    expect(result.status, result.summary).toBe('done')
    const after = await readProject(root)
    expectOnlyAdded(before[SHEET], after[SHEET])
    expect(changedBetween(before, after)).toEqual([LIST, SHEET, COMPANIES].toSorted())
  })
}

async function expectSharedContentRefused(): Promise<void> {
  // GIVEN: a content written once and used by the tasks page and the archive page
  await withProject(SHARED_CONTENT, async (root) => {
    const before = await readProject(root)

    // WHEN: a number is asked at the top of the tasks page alone
    const result = await runOp(root, 'add_summary', {
      entity: 'Tasks',
      page: '/tasks',
      show: 'count',
    })

    // THEN: nothing is written, and the answer names the other page
    expect(result.status).toBe('refused')
    expect(result.summary).toMatch(/archive/i)
    expect(changedBetween(before, await readProject(root))).toEqual([])
  })
}

async function expectColourInItsFile(): Promise<void> {
  // GIVEN: a design in a file of its own
  await withProject(STUDIO, async (root) => {
    const before = await readProject(root)

    // WHEN: the colour of the app is changed
    const result = await runOp(root, 'change', {
      thing: 'app',
      setting: 'colour',
      value: '#0f766e',
    })

    // THEN: done, in that file, and the app starts with that colour
    expect(result.status, result.summary).toBe('done')
    const after = await readProject(root)
    expect(changedBetween(before, after)).toEqual(['config/design.yaml'])
    expect(after['config/design.yaml']).toContain('# The colours of the studio.')
    await whileRunning(root, async (url) => {
      const page = await (await fetch(url)).text()
      const sheets = [...page.matchAll(/href="([^"]+\.css[^"]*)"/g)].map((match) => match[1] ?? '')
      const styles = await Promise.all(
        sheets.map(async (sheet) => (await fetch(new URL(sheet, url))).text())
      )
      expect(`${page}${styles.join('')}`.toLowerCase()).toContain('#0f766e')
    })
  })
}

async function expectElsewhereNeverWritten(): Promise<void> {
  // GIVEN: companies reached through a link to a file outside the project
  await withProject(STUDIO, async (root) => {
    const elsewhere = await linkElsewhere(root, COMPANIES)
    try {
      const outside = await Bun.file(join(elsewhere, 'moved.yaml')).text()

      // WHEN: a detail is added to them
      const result = await runOp(root, 'add_field', VAT_NUMBER)

      // THEN: refused, naming the file and what can still be asked, and nothing is written
      expect(result.status).toBe('refused')
      expect(result.summary).toContain('companies.yaml')
      expect(result.summary).not.toMatch(/by hand/i)
      expect(await Bun.file(join(elsewhere, 'moved.yaml')).text()).toBe(outside)

      // AND: tasks, inside the folder, are still changed
      const inside = await runOp(root, 'add_field', { entity: 'Tasks', name: 'Due', kind: 'date' })
      expect(inside.status, inside.summary).toBe('done')
    } finally {
      await rm(elsewhere, { recursive: true, force: true })
    }
  })

  // GIVEN: companies named by a path that leads out of the project folder
  await withProject(STUDIO, async (root) => {
    const elsewhere = `${root}-shared`
    await cp(join(root, 'config', 'tables'), elsewhere, { recursive: true })
    try {
      const outside = await Bun.file(join(elsewhere, 'companies.yaml')).text()
      await writeFile(
        join(root, 'app.yaml'),
        (STUDIO['app.yaml'] ?? '').replace(
          './config/tables/companies.yaml',
          join(elsewhere, 'companies.yaml')
        )
      )
      const before = await readProject(root)

      // WHEN: a detail is added to them
      const result = await runOp(root, 'add_field', VAT_NUMBER)

      // THEN: refused, and nothing is written on either side
      expect(result.status).toBe('refused')
      expect(changedBetween(before, await readProject(root))).toEqual([])
      expect(await Bun.file(join(elsewhere, 'companies.yaml')).text()).toBe(outside)
    } finally {
      await rm(elsewhere, { recursive: true, force: true })
    }
  })
}

const THREE_REQUESTS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ['add_field', VAT_NUMBER],
  ['rename_label', { from: 'Tasks', to: 'Errands' }],
  ['change', { thing: 'app', setting: 'colour', value: '#0f766e' }],
]

async function expectGoingBackOverThree(): Promise<void> {
  // GIVEN: three requests made on an app in many files
  await withProject(STUDIO, async (root) => {
    const before = await readProject(root)
    await inWindow(root, async (window) => {
      for (const [name, args] of THREE_REQUESTS) {
        const { change } = await window.ask(name, args)
        expect(change, `${name} was not made`).toBeDefined()
      }

      // WHEN: the person goes back to before the first
      const card = await window.goBack(0)

      // THEN: no record is counted as lost
      expect(card?.kind).not.toBe('data-loss')
      expect(card?.losses ?? []).toEqual([])
      if (card !== undefined) await window.yes(card)
    })

    // AND: every file is byte for byte what it was then
    expect(await readProject(root)).toEqual(before)
  })
}

async function expectGoingBackInALaterWindow(): Promise<void> {
  // GIVEN: a request made on an app in many files, in a window closed since
  await withProject(STUDIO, async (root) => {
    const before = await readProject(root)
    await inWindow(root, async (window) => {
      const { change } = await window.ask('add_field', VAT_NUMBER)
      expect(change, 'the detail was not added').toBeDefined()
    })

    // WHEN: the window is opened again and the person goes back to before it
    await inWindow(root, async (window) => {
      const card = await window.goBack(0)
      expect(card?.type).not.toBe('error')
      if (card !== undefined) await window.yes(card)
    })

    // THEN: every file is byte for byte what it was
    expect(await readProject(root)).toEqual(before)
  })
}

async function expectNewPartsInTheirFiles(): Promise<void> {
  // GIVEN: an app in many files
  await withProject(STUDIO, async (root) => {
    const before = await readProject(root)

    // WHEN: a kind of thing, with its page, and an automation are added
    for (const [name, args] of [
      ['add_entities', SUPPLIERS],
      ['add_automation', WELCOME],
    ] as const) {
      const result = await runOp(root, name, args)
      expect(result.status, `${name}: ${result.summary}`).toBe('done')
    }

    // THEN: each has a file of its own, under its key
    const after = await readProject(root)
    expect(changedBetween(before, after)).toEqual(
      [
        'app.yaml',
        SUPPLIERS_FILE,
        'config/pages/suppliers.yaml',
        'config/automations/welcome-a-company.yaml',
      ].toSorted()
    )
    // AND: the root file gained one line for each, and kept every other
    expect(
      addedLines(before['app.yaml'], after['app.yaml'])
        .map((line) => line.trim())
        .toSorted()
    ).toEqual([
      '- $ref: ./config/automations/welcome-a-company.yaml',
      '- $ref: ./config/pages/suppliers.yaml',
      '- $ref: ./config/tables/suppliers.yaml',
    ])
    await expectStarts(root, 'three parts were added to an app in many files')
  })
}

async function expectOneFileAppGrows(): Promise<void> {
  // GIVEN: an app written in one file, with comments
  await withProject(ONE_FILE, async (root) => {
    // WHEN: a kind of thing is added
    const result = await runOp(root, 'add_entities', SUPPLIERS)

    // THEN: it has a file of its own, and the root file keeps every line it had
    expect(result.status, result.summary).toBe('done')
    const after = await readProject(root)
    expect(after[SUPPLIERS_FILE]).toContain('name: suppliers')
    const added = addedLines(ONE_FILE, after['app.yaml'])
    expect(added.map((line) => line.trim())).toContain('- $ref: ./config/tables/suppliers.yaml')
    expect(added.join('\n')).not.toContain('name: suppliers')
    await expectStarts(root, 'a kind of thing was added to an app in one file')
  })
}

async function expectListElsewhereGainsTheName(): Promise<void> {
  // GIVEN: an app whose kinds of thing are all in one other file
  await withProject(LIST_ELSEWHERE, async (root) => {
    const before = await readProject(root)

    // WHEN: one is added
    const result = await runOp(root, 'add_entities', SUPPLIERS)

    // THEN: it has a file of its own, that list names it, and what it held is unchanged
    expect(result.status, result.summary).toBe('done')
    const after = await readProject(root)
    expect(after[SUPPLIERS_FILE]).toContain('name: suppliers')
    expect(
      addedLines(before['things.yaml'], after['things.yaml']).map((line) => line.trim())
    ).toEqual(['- $ref: ./config/tables/suppliers.yaml'])
    expect(after['app.yaml']).toContain('$ref: ./things.yaml')
    await expectStarts(root, 'a kind of thing was added to a list kept in another file')
  })
}

async function expectGoingBackRemovesTheNewFile(): Promise<void> {
  // GIVEN: a kind of thing added by a request
  await withProject(STUDIO, async (root) => {
    const before = await readProject(root)
    await inWindow(root, async (window) => {
      const { change } = await window.ask('add_entities', SUPPLIERS)
      expect(change, 'the kind of thing was not added').toBeDefined()
      expect(Object.keys(await readProject(root))).toContain(SUPPLIERS_FILE)

      // WHEN: the person goes back to before it, saying yes to what the card asks
      const card = await window.goBack(0)
      expect(card?.type).not.toBe('error')
      if (card !== undefined) await window.yes(card)
    })

    // THEN: its file is gone, and every other is byte for byte what it was
    expect(await readProject(root)).toEqual(before)
  })
}

async function expectRemovedPageTakesItsFiles(): Promise<void> {
  // GIVEN: a page with a piece of its own and a piece another page uses
  await withProject(OWN_AND_SHARED, async (root) => {
    const before = await readProject(root)
    await inWindow(root, async (window) => {
      // WHEN: it is removed
      const { card, change } = await window.ask('remove', { thing: '/companies' })
      const made = card === undefined ? change : await window.yes(card)
      expect(made, 'the page was not removed').toBeDefined()

      // THEN: its file and its own piece are gone, and the shared piece stays
      expect(changedBetween(before, await readProject(root))).toEqual(
        ['app.yaml', 'config/pages/companies.yaml', LIST].toSorted()
      )
      const left = Object.keys(await readProject(root))
      expect(left).not.toContain('config/pages/companies.yaml')
      expect(left).not.toContain(LIST)
      expect(left).toContain('config/pages/_task-rows.yaml')

      // AND: going back gives every file back
      const back = await window.goBack(0)
      expect(back?.type).not.toBe('error')
      if (back !== undefined) await window.yes(back)
    })
    expect(await readProject(root)).toEqual(before)
  })
}

async function expectStandingFileLeftAlone(): Promise<void> {
  // GIVEN: a file the app does not use where the new kind of thing would be written
  const draft = '# My own notes on suppliers, not in the app yet.\nname: suppliers\n'
  await withProject({ ...STUDIO, [SUPPLIERS_FILE]: draft }, async (root) => {
    // WHEN: that kind of thing is added
    const result = await runOp(root, 'add_entities', SUPPLIERS)

    // THEN: that file is the same, and the new one has a file beside it
    expect(result.status, result.summary).toBe('done')
    const after = await readProject(root)
    expect(after[SUPPLIERS_FILE]).toBe(draft)
    const beside = Object.keys(after).filter((path) => /^config\/tables\/suppliers.+/.test(path))
    expect(beside.filter((path) => path !== SUPPLIERS_FILE)).toHaveLength(1)
    await expectStarts(root, 'a kind of thing was added beside a file of the same name')
  })
}

async function expectRenameKeepsFileNames(): Promise<void> {
  // GIVEN: an app in many files
  await withProject(STUDIO, async (root) => {
    const before = await readProject(root)

    // WHEN: a word is renamed
    const result = await runOp(root, 'rename_label', { from: 'Tasks', to: 'Errands' })

    // THEN: the word is changed, and every file keeps its name and its place
    expect(result.status, result.summary).toBe('done')
    const after = await readProject(root)
    expect(after['config/tables/tasks.yaml']).toContain('Errands')
    expect(Object.keys(after)).toEqual(Object.keys(before))
  })
}

async function expectNewDesignInItsFile(): Promise<void> {
  // GIVEN: an app with no design
  await withProject(ONE_FILE, async (root) => {
    // WHEN: its colour is changed
    const result = await runOp(root, 'change', {
      thing: 'app',
      setting: 'colour',
      value: '#0f766e',
    })

    // THEN: the design has a file of its own, which the root file names
    expect(result.status, result.summary).toBe('done')
    const after = await readProject(root)
    expect(after['config/design.yaml']).toContain('#0f766e')
    expect(addedLines(ONE_FILE, after['app.yaml']).map((line) => line.trim())).toEqual([
      'design:',
      '$ref: ./config/design.yaml',
    ])
    expect(appOf(after)['design']).toMatchObject({ colors: { primary: '#0f766e' } })
    await expectStarts(root, 'a design was added in a file of its own')
  })
}

async function expectGoingBackKeepsHerFiles(): Promise<void> {
  // GIVEN: a kind of thing added by a request
  await withProject(STUDIO, async (root) => {
    const before = await readProject(root)
    const hers = 'config/tables/ideas.yaml'
    await inWindow(root, async (window) => {
      const { change } = await window.ask('add_entities', SUPPLIERS)
      expect(change, 'the kind of thing was not added').toBeDefined()
      expect(Object.keys(await readProject(root))).toContain(SUPPLIERS_FILE)

      // AND: a file the person puts in the folder herself
      await mkdir(join(root, 'config', 'tables'), { recursive: true })
      await writeFile(join(root, hers), '# Ideas for later.\n')

      // WHEN: she goes back to before the request
      const card = await window.goBack(0)
      expect(card?.type).not.toBe('error')
      if (card !== undefined) await window.yes(card)
    })

    // THEN: the first file is gone, and hers is still there
    expect(await readProject(root)).toEqual({ ...before, [hers]: '# Ideas for later.\n' })
  })
}

// ---------------------------------------------------------------------------

test.describe('US-AI-EDIT-OPERATIONS-FILES: my app changes the same way in one file or in many', () => {
  test(
    'CLI-OP-FILES-001: should write a VAT number in the file that holds companies, with its comments, and leave the root file the same',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: companies in a file of their own
      // WHEN: a VAT number is added
      // THEN: that file holds it
      await expectWrittenWhereItLives()
    }
  )

  test(
    'CLI-OP-FILES-002: should make each kind of change on an app in many files',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app in many files
      // WHEN: a choice, a word, a rule, a schedule and a page are changed
      // THEN: each is done and the app starts
      await expectEveryKindOfChange()
    }
  )

  test(
    'CLI-OP-FILES-003: should write in the innermost file when a file holds another',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a list in a file inside the page's file
      // WHEN: a detail is added
      // THEN: the list's file holds the column
      await expectInnermostFileWritten()
    }
  )

  test(
    'CLI-OP-FILES-004: should refuse a change that reaches two files when one is a link to elsewhere, both files the same',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a change that reaches a plain file and a link to elsewhere
      // WHEN: it is made
      // THEN: refused, both files untouched
      await expectAllFilesOrNone()
    }
  )

  test(
    'CLI-OP-FILES-005: should write once a detail shown by a sheet two pages use',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a record sheet used by two pages
      // WHEN: a detail is added
      // THEN: its file holds it once
      await expectSharedSheetWrittenOnce()
    }
  )

  test(
    'CLI-OP-FILES-006: should refuse to change for one page a content another page uses, naming it',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a content used by two pages
      // WHEN: a number is asked at the top of one
      // THEN: nothing is written and the other is named
      await expectSharedContentRefused()
    }
  )

  test(
    'CLI-OP-FILES-007: should change the colour in the file the design is written in',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a design in a file of its own
      // WHEN: the colour is changed
      // THEN: that file holds it and the app wears it
      await expectColourInItsFile()
    }
  )

  test(
    'CLI-OP-FILES-008: should never write a file outside the project folder, by a path or by a link',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: companies outside the folder
      // WHEN: they are changed
      // THEN: refused, nothing written
      await expectElsewhereNeverWritten()
    }
  )

  test(
    'CLI-OP-FILES-010: should go back over three requests in many files, counting no record as lost',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: three requests made
      // WHEN: the person goes back to before the first
      // THEN: every file is what it was and no loss is named
      await expectGoingBackOverThree()
    }
  )

  test(
    'CLI-OP-FILES-011: should go back over a request made in a window closed since',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a request made in a window closed since
      // WHEN: the window is opened again and the person goes back
      // THEN: every file is what it was
      await expectGoingBackInALaterWindow()
    }
  )

  test(
    'CLI-OP-FILES-014: should give each new part of an app in many files a file of its own, and the root file one line for each',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app in many files
      // WHEN: a kind of thing, its page and an automation are added
      // THEN: each has its file
      await expectNewPartsInTheirFiles()
    }
  )

  test(
    'CLI-OP-FILES-015: should give a new part of an app in one file a file of its own, the root file keeping every line',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app written in one file, with comments
      // WHEN: a kind of thing is added
      // THEN: it has its file and no line is lost
      await expectOneFileAppGrows()
    }
  )

  test(
    'CLI-OP-FILES-016: should give an added kind of thing a file of its own, named by the list in the other file that holds them all, what it held unchanged',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: kinds of thing kept in one other file
      // WHEN: one is added
      // THEN: that list names it
      await expectListElsewhereGainsTheName()
    }
  )

  test(
    'CLI-OP-FILES-017: should take away the file of an added part when the person goes back, every other byte for byte the same',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a kind of thing added by a request
      // WHEN: the person goes back to before it
      // THEN: its file is gone
      await expectGoingBackRemovesTheNewFile()
    }
  )

  test(
    'CLI-OP-FILES-018: should take the file and the own piece of a removed page, leave the shared piece, and give all back when the person goes back',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a page with a piece of its own and a shared piece
      // WHEN: it is removed, then the person goes back
      // THEN: only its own files go, and they come back
      await expectRemovedPageTakesItsFiles()
    }
  )

  test(
    'CLI-OP-FILES-019: should leave alone a file that already stands where a new part would be written',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a file the app does not use
      // WHEN: a part of that name is added
      // THEN: that file is the same
      await expectStandingFileLeftAlone()
    }
  )

  test(
    'CLI-OP-FILES-020: should keep the name and the place of every file when a word is renamed',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app in many files
      // WHEN: a word is renamed
      // THEN: no file moves
      await expectRenameKeepsFileNames()
    }
  )

  test(
    'CLI-OP-FILES-021: should write the design of an app that had none in a file of its own',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app with no design
      // WHEN: its colour is changed
      // THEN: the design has its file
      await expectNewDesignInItsFile()
    }
  )

  test(
    'CLI-OP-FILES-022: should take away the files requests added when the person goes back, and keep the one she put there',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a file a request added and one she added
      // WHEN: she goes back to before the request
      // THEN: hers alone stays
      await expectGoingBackKeepsHerFiles()
    }
  )

  test(
    'CLI-OP-FILES-REGRESSION: an app in many files changes where each part lives, and comes back whole',
    { tag: ['@regression', '@domain:ai'] },
    async () => {
      test.setTimeout(420_000)

      await test.step('CLI-OP-FILES-001: written where it lives', async () => {
        await expectWrittenWhereItLives()
      })

      await test.step('CLI-OP-FILES-002: each kind of change is made', async () => {
        await expectEveryKindOfChange()
      })

      await test.step('CLI-OP-FILES-003: the innermost file is written', async () => {
        await expectInnermostFileWritten()
      })

      await test.step('CLI-OP-FILES-004: every file or none', async () => {
        await expectAllFilesOrNone()
      })

      await test.step('CLI-OP-FILES-005: a shared sheet is written once', async () => {
        await expectSharedSheetWrittenOnce()
      })

      await test.step('CLI-OP-FILES-006: a shared content is not changed for one page', async () => {
        await expectSharedContentRefused()
      })

      await test.step('CLI-OP-FILES-007: the colour goes in the design file', async () => {
        await expectColourInItsFile()
      })

      await test.step('CLI-OP-FILES-008: nothing outside the folder is written', async () => {
        await expectElsewhereNeverWritten()
      })

      await test.step('CLI-OP-FILES-010: going back over three requests', async () => {
        await expectGoingBackOverThree()
      })

      await test.step('CLI-OP-FILES-011: going back in a later window', async () => {
        await expectGoingBackInALaterWindow()
      })

      await test.step('CLI-OP-FILES-014: each new part has its file', async () => {
        await expectNewPartsInTheirFiles()
      })

      await test.step('CLI-OP-FILES-015: an app in one file grows into files', async () => {
        await expectOneFileAppGrows()
      })

      await test.step('CLI-OP-FILES-016: a list in another file names the new part', async () => {
        await expectListElsewhereGainsTheName()
      })

      await test.step('CLI-OP-FILES-017: going back takes the new file away', async () => {
        await expectGoingBackRemovesTheNewFile()
      })

      await test.step('CLI-OP-FILES-018: a removed page takes its files', async () => {
        await expectRemovedPageTakesItsFiles()
      })

      await test.step('CLI-OP-FILES-019: a standing file is left alone', async () => {
        await expectStandingFileLeftAlone()
      })

      await test.step('CLI-OP-FILES-020: a rename moves no file', async () => {
        await expectRenameKeepsFileNames()
      })

      await test.step('CLI-OP-FILES-021: a new design has its file', async () => {
        await expectNewDesignInItsFile()
      })

      await test.step('CLI-OP-FILES-022: going back keeps her own file', async () => {
        await expectGoingBackKeepsHerFiles()
      })
    }
  )
})
