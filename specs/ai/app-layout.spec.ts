/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  legacyInitializeRequest,
  runMcpStdioSession,
} from '@/specs/fixtures/cli'
import { templatesDir } from '@/specs/fixtures/templates'
import { appOf, faultsOf, otherFaultsOf } from '@/specs/helpers/app-layout'
import {
  readProject,
  runOp,
  withProject,
  type ProjectFiles,
} from '@/specs/helpers/edit-operation-project'

/**
 * E2E Tests for the files an app is written in, whichever way it began
 *
 * Source: docs/user-stories/as-business-owner/ai/app-layout.md (US-AI-APP-LAYOUT)
 * What an operation does to those files: specs/ai/edit-operations-files.spec.ts
 */

test.use({ serverMode: 'inprocess' })

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** A studio's companies, their page and a form to ask for a visit, in one file. */
const STUDIO: ProjectFiles = {
  'app.yaml': `# Atelier Lune, by Lise.
name: atelier
description: What the studio keeps
auth:
  strategies:
    - type: emailAndPassword
languages:
  default: en
  supported:
    - { code: en, locale: en-GB, label: English }
design:
  colors: { primary: '#0f766e' }
tables:
  - id: 1
    name: companies # the ones we work for
    label: Company
    labelPlural: Companies
    fields:
      - { id: 1, name: name, label: Name, type: single-line-text, required: true }
pages:
  - name: companies
    path: /companies
    access: authenticated
    components:
      - type: table
        dataSource: { table: companies }
        columns: [{ field: name }]
forms:
  - id: 1
    name: tell-us
    title: Tell us
    path: /tell-us
    submitTo: { table: companies }
    fields:
      - { kind: table-field, column: name }
`,
}

const CONTACTS_CSV = `Full name,Email
Inès Moreau,ines@northwind.example
Ahmed Benali,ahmed@harbour-logistics.example
`

/** An n8n workflow that tells Slack about a new company: it needs a connection and a variable. */
const NEW_COMPANY_WORKFLOW = {
  name: 'New company',
  nodes: [
    {
      id: 'a1',
      name: 'Every morning',
      type: 'n8n-nodes-base.scheduleTrigger',
      typeVersion: 1.2,
      position: [0, 0],
      parameters: { rule: { interval: [{ field: 'cronExpression', expression: '0 8 * * 1-5' }] } },
    },
    {
      id: 'a2',
      name: 'Tell the studio',
      type: 'n8n-nodes-base.slack',
      typeVersion: 2.2,
      position: [220, 0],
      parameters: {
        select: 'channel',
        channelId: { __rl: true, value: '#studio', mode: 'name' },
        text: 'Look at the new companies',
        otherOptions: {},
      },
    },
  ],
  connections: {
    'Every morning': { main: [[{ node: 'Tell the studio', type: 'main', index: 0 }]] },
  },
  active: true,
  settings: {},
}

/** Run a command of the engine that must succeed. */
async function sovrium(command: string, ...args: readonly string[]): Promise<string> {
  const run = await captureCliCommand(command, args, { timeout: 90_000 })
  expect(run.exitCode, `${command}: ${run.stdout}\n${run.stderr}`).toBe(0)
  return run.stdout
}

/** Run `use` in a folder that holds nothing yet. */
async function inEmptyFolder(use: (root: string) => Promise<void>): Promise<void> {
  await withProject('', async (root) => {
    await rm(join(root, 'app.yaml'))
    await use(root)
  })
}

const expectValid = (root: string): Promise<string> => sovrium('validate', join(root, 'app.yaml'))

/** Every part of the app is in the file the layout names. */
const expectLaidOut = async (root: string): Promise<void> => {
  const files = await readProject(root)
  expect([...faultsOf(files), ...otherFaultsOf(files)]).toEqual([])
}

/** An app begun empty, as "describe your business" begins it, then built by requests. */
async function buildByRequests(root: string): Promise<void> {
  await sovrium('init', root, '--name', 'atelier')
  for (const [name, args] of [
    ['add_entities', { entities: [{ name: 'Site visits' }, { name: 'Clients' }] }],
    ['add_field', { entity: 'Site visits', name: 'Visited on', kind: 'date' }],
    ['add_page', { entity: 'Site visits', pattern: 'calendar' }],
    ['add_page', { entity: 'Clients', pattern: 'form', who: 'anyone' }],
    [
      'add_automation',
      {
        name: 'Welcome a client',
        entity: 'Clients',
        when: 'added',
        do: 'email',
        to: 'lise@atelier-lune.example',
        subject: 'A new client',
        message: 'See the list.',
      },
    ],
    ['change', { thing: 'app', setting: 'colour', value: '#0f766e' }],
  ] as const) {
    const result = await runOp(root, name, args)
    expect(result.status, `${name}: ${result.summary}`).toBe('done')
  }
}

// ---------------------------------------------------------------------------
// The behaviours
// ---------------------------------------------------------------------------

async function expectEmptyAppLaidOut(): Promise<void> {
  // GIVEN: an empty folder
  await inEmptyFolder(async (root) => {
    // WHEN: an app is begun in French
    await sovrium('init', root, '--name', 'atelier', '--language', 'fr')

    // THEN: the root file holds its name, its description and the list of its files
    const files = await readProject(root)
    expect(Bun.YAML.parse(files['app.yaml'] ?? '')).toEqual({
      name: 'atelier',
      description: expect.any(String),
      languages: { $ref: './config/languages.yaml' },
      auth: { $ref: './config/auth.yaml' },
    })
    expect(Object.keys(files)).toEqual(['app.yaml', 'config/auth.yaml', 'config/languages.yaml'])
    expect(appOf(files)['languages']).toMatchObject({ default: 'fr' })
    await expectValid(root)
  })
}

async function expectBuiltAppLaidOut(): Promise<void> {
  // GIVEN: an app begun empty
  await inEmptyFolder(async (root) => {
    // WHEN: two kinds of thing, a page, a form, an automation and a colour are asked for
    await buildByRequests(root)

    // THEN: each is in the file the layout names, and nothing of them is in the root file
    await expectLaidOut(root)
    const files = await readProject(root)
    expect(Object.keys(files)).toEqual([
      'app.yaml',
      'config/auth.yaml',
      'config/automations/welcome-a-client.yaml',
      'config/design.yaml',
      'config/forms/clients-2.yaml',
      'config/languages.yaml',
      'config/pages/clients.yaml',
      'config/pages/site-visits-calendar.yaml',
      'config/pages/site-visits.yaml',
      'config/tables/clients.yaml',
      'config/tables/site_visits.yaml',
    ])
    await expectValid(root)
  })
}

async function expectTemplatesLaidOut(): Promise<void> {
  // GIVEN: the templates of the catalogue
  const folder = templatesDir()
  const slugs = readdirSync(folder).filter((slug) => existsSync(join(folder, slug, 'app.yaml')))
  expect(slugs.length).toBeGreaterThan(10)

  // WHEN: their files are read
  const faults = await Promise.all(
    slugs.map(async (slug) =>
      faultsOf(await readProject(join(folder, slug))).map((fault) => `${slug}: ${fault}`)
    )
  )

  // THEN: every part is in the file the layout names, under its own name
  expect(faults.flat()).toEqual([])
}

/** The studio with its companies in a file its own hand placed, elsewhere than the layout does. */
const studioInManyFiles = (): ProjectFiles => {
  const [head = '', tail = ''] = STUDIO['app.yaml'].split('  - id: 1\n    name: companies')
  const [companies = '', rest = ''] = tail.split('pages:\n')
  const table = `id: 1\nname: companies${companies}`.replaceAll('\n    ', '\n')
  return {
    ...STUDIO,
    'app.yaml': `${head}  - $ref: ./data-model/our-clients.yaml\npages:\n${rest}`,
    'data-model/our-clients.yaml': table,
  }
}

async function expectBundleOpenedLaidOut(): Promise<void> {
  for (const files of [STUDIO, studioInManyFiles()]) await expectOpenedLaidOut(files)
}

async function expectOpenedLaidOut(project: ProjectFiles): Promise<void> {
  // GIVEN: an app made into a bundle
  await withProject(project, async (source) => {
    const archive = join(source, 'atelier.tar.gz')
    await sovrium('bundle', join(source, 'app.yaml'), '--output', archive)
    await inEmptyFolder(async (root) => {
      // WHEN: an app is begun from it
      await sovrium('init', '--from-bundle', archive, root)

      // THEN: it has the files of the layout, and holds the same app
      await expectLaidOut(root)
      const files = await readProject(root)
      expect(Object.keys(files)).toContain('config/tables/companies.yaml')
      expect(appOf(files)).toMatchObject(appOf(await readProject(source)))
      await expectValid(root)
    })
  })
}

async function expectImportedTableInItsFile(): Promise<void> {
  // GIVEN: an app, and a table exported from another tool
  await withProject(STUDIO, async (root) => {
    const csv = join(root, 'contacts.csv')
    await writeFile(csv, CONTACTS_CSV, 'utf-8')

    // WHEN: it is imported
    await sovrium('import', csv, '--config', join(root, 'app.yaml'), '--write')

    // THEN: the table has a file of its own, and the app keeps every line it had
    const files = await readProject(root)
    expect(Bun.YAML.parse(files['config/tables/contacts.yaml'] ?? '')).toMatchObject({
      name: 'contacts',
    })
    const lines = (files['app.yaml'] ?? '').split('\n')
    for (const line of STUDIO['app.yaml'].split('\n')) expect(lines).toContain(line)
    expect(lines.map((line) => line.trim())).toContain('- $ref: ./config/tables/contacts.yaml')
    expect(appOf(files)['tables']).toHaveLength(2)
    await expectValid(root)
  })
}

/** Draw a page the app does not have: the companies' board, under another name. */
async function drawOpeningHours(canvas: string): Promise<void> {
  const entries = readdirSync(canvas, { recursive: true }).map(String)
  const boards = entries.filter((path) => path.endsWith('.dc.html'))
  const texts = await Promise.all(boards.map((path) => readFile(join(canvas, path), 'utf-8')))
  const source = texts.find((text) => text.includes('data-sovrium-page="companies"'))
  expect(source, 'the companies page was not drawn').toBeDefined()
  const file = 'hours/Hours.dc.html'
  await mkdir(join(canvas, 'hours'), { recursive: true })
  await writeFile(
    join(canvas, file),
    (source ?? '')
      .replace('data-sovrium-page="companies"', 'data-sovrium-page="opening-hours"')
      .replace(/(<main[^>]*>)[\s\S]*(<\/main>)/, '$1<h1 data-kit="text">Opening hours</h1>$2')
  )
  const index = join(canvas, 'canvas.json')
  const listed = JSON.parse(await readFile(index, 'utf-8')) as {
    readonly boards: Record<string, unknown>
    readonly order: readonly string[]
  }
  await writeFile(
    index,
    JSON.stringify({
      ...listed,
      boards: { ...listed.boards, [file]: { page: 'public', title: 'Opening hours' } },
      order: [...listed.order, file],
    })
  )
}

async function expectDrawnPageInItsFile(): Promise<void> {
  // GIVEN: a page drawn that the app does not have
  await withProject(STUDIO, async (root) => {
    const config = join(root, 'app.yaml')
    const bundle = join(root, 'drawing')
    await sovrium('design-system', config, '--format', 'bundle', '--pages', '--output', bundle)
    const canvas = join(bundle, 'adapters', 'claude-design', 'canvas')
    await drawOpeningHours(canvas)

    // WHEN: the drawing is imported
    await sovrium(
      ...(['design-system', 'import', canvas] as const),
      ...['--pages', '--config', config, '--new-pages', '--write']
    )

    // THEN: that page has a file of its own, and the root file gains one line
    const files = await readProject(root)
    expect(Bun.YAML.parse(files['config/pages/opening-hours.yaml'] ?? '')).toMatchObject({
      name: 'opening-hours',
      path: '/opening-hours',
    })
    const before = new Set(STUDIO['app.yaml'].split('\n'))
    const added = (files['app.yaml'] ?? '').split('\n').filter((line) => !before.has(line))
    expect(added.map((line) => line.trim())).toEqual(['- $ref: ./config/pages/opening-hours.yaml'])
  })
}

/** Import the design colours of a stylesheet whose main colour is `primary`. */
async function importColours(root: string, primary: string): Promise<void> {
  const css = join(root, 'brand.css')
  await writeFile(css, `:root {\n  --primary: ${primary};\n}\n`, 'utf-8')
  await sovrium(
    ...(['design-system', 'import', css, '--from', 'css'] as const),
    ...['--config', join(root, 'app.yaml'), '--write']
  )
}

async function expectImportedColoursInTheirFile(): Promise<void> {
  // GIVEN: an app that has no design of its own
  const plain = STUDIO['app.yaml'].replace(/design:\n {2}colors: .*\n/, '')
  expect(plain).not.toContain('design')
  await withProject(plain, async (root) => {
    // WHEN: the colours of a stylesheet are imported
    await importColours(root, '#7c2d12')

    // THEN: they are in the design's own file, and the root file gains the line naming it
    const first = await readProject(root)
    expect(first['config/design.yaml']).toMatch(/primary: ['"]?#7c2d12/i)
    const lines = (first['app.yaml'] ?? '').split('\n')
    const before = plain.split('\n')
    for (const line of before) expect(lines).toContain(line)
    expect(first['app.yaml']).toContain('./config/design.yaml')
    expect(first['app.yaml']).not.toContain('7c2d12')
    await expectValid(root)

    // AND: colours imported again change that file alone
    await importColours(root, '#1d4ed8')
    const second = await readProject(root)
    expect(second['config/design.yaml']).toMatch(/primary: ['"]?#1d4ed8/i)
    expect(second['app.yaml']).toBe(first['app.yaml'])
    await expectValid(root)
  })
}

async function expectResetPutsEveryFileBack(): Promise<void> {
  await inEmptyFolder(async (fresh) => {
    await sovrium('init', fresh, '--template', 'crm')
    const template = await readProject(fresh)

    // GIVEN: an app from that template, with a record
    await inEmptyFolder(async (root) => {
      await sovrium('init', root, '--template', 'crm')
      await mkdir(join(root, '.sovrium'), { recursive: true })
      await writeFile(join(root, '.sovrium', 'database.db'), 'Halden, first met in March')

      // AND: a table changed, a page removed and a table added
      const table = join(root, 'config', 'tables', 'companies.yaml')
      await writeFile(table, `${await readFile(table, 'utf-8')}# changed since\n`)
      await rm(join(root, 'config', 'pages', 'companies.yaml'))
      await writeFile(
        join(root, 'config', 'tables', 'suppliers.yaml'),
        'id: 90\nname: suppliers\nfields:\n  - { id: 1, name: name, type: single-line-text }\n'
      )
      await writeFile(
        join(root, 'app.yaml'),
        (template['app.yaml'] ?? '').replace(
          '  - $ref: ./config/tables/companies.yaml\n',
          '  - $ref: ./config/tables/companies.yaml\n  - $ref: ./config/tables/suppliers.yaml\n'
        )
      )

      // WHEN: it is reset to the template
      await sovrium('init', root, '--template', 'crm', '--force')

      // THEN: every file of the template is what the template holds
      const after = await readProject(root)
      expect(Object.keys(template).filter((path) => after[path] !== template[path])).toEqual([])
      // AND: the app shows no more than the template, and the records are still there
      expect(appOf(after)).toEqual(appOf(template))
      expect(await readFile(join(root, '.sovrium', 'database.db'), 'utf-8')).toContain('Halden')
    })
  })
}

async function expectOutsideWriteToldThePlace(): Promise<void> {
  // GIVEN: an outside AI tool
  await withProject(STUDIO, async (root) => {
    const before = STUDIO['app.yaml']
    const content = before.replace(
      'pages:\n',
      `  - id: 2
    name: rooms
    label: Room
    labelPlural: Rooms
    fields:
      - { id: 1, name: name, label: Name, type: single-line-text, required: true }
pages:
`
    )

    // WHEN: it writes the root file with a second table inside it
    const session = await runMcpStdioSession({
      args: ['--project', root],
      env: { MCP_CONFIG_WRITE: '1' },
      send: [
        legacyInitializeRequest(1),
        {
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'atelier_config_write_file',
            arguments: {
              path: 'app.yaml',
              content,
              expectedSha: createHash('sha256').update(before, 'utf-8').digest('hex'),
            },
          },
        },
      ],
    })

    // THEN: the file is written as it was sent
    expect(await readFile(join(root, 'app.yaml'), 'utf-8')).toBe(content)
    // AND: the answer names the file where that table belongs, and not the ones that were there
    const answer = JSON.stringify(session.messages.find((message) => message.id === 2))
    expect(answer).toContain('config/tables/rooms.yaml')
    expect(answer).not.toContain('config/tables/companies.yaml')
  })
}

async function expectWordsInTheirFile(): Promise<void> {
  // GIVEN: an app written in one file, with no word of its own yet
  await withProject(STUDIO, async (root) => {
    // WHEN: a word and then a rule of the business are remembered
    const word = await runOp(root, 'remember', {
      term: 'Account',
      meaning: 'A company we work for',
      for: 'Companies',
    })
    expect(word.status, word.summary).toBe('done')
    const begun = await readFile(join(root, 'app.yaml'), 'utf-8')
    const rule = await runOp(root, 'remember', {
      rule: 'A company is called back within two days',
      for: 'Companies',
    })
    expect(rule.status, rule.summary).toBe('done')

    // THEN: both are in the one file of the glossary, that the root file names
    const files = await readProject(root)
    expect(Bun.YAML.parse(files['config/glossary.yaml'] ?? '')).toHaveLength(2)
    expect(files['app.yaml']).toContain('./config/glossary.yaml')
    // AND: the second changed that file alone, and the first kept every line of the app
    expect(files['app.yaml']).toBe(begun)
    for (const line of STUDIO['app.yaml'].split('\n')) expect(begun.split('\n')).toContain(line)
    await expectValid(root)
  })
}

async function expectImportedVariablesInTheirFile(): Promise<void> {
  const importInto = async (root: string): Promise<void> => {
    const workflow = join(root, 'new-company.json')
    await writeFile(workflow, JSON.stringify(NEW_COMPANY_WORKFLOW), 'utf-8')
    await sovrium('import', workflow, '--config', join(root, 'app.yaml'), '--write')
  }

  // GIVEN: an app that declares no variable
  await withProject(STUDIO, async (root) => {
    // WHEN: an automation that needs one is imported
    await importInto(root)

    // THEN: the variables are in one file, and nothing the import added is in the root file
    const files = await readProject(root)
    expect(JSON.stringify(Bun.YAML.parse(files['config/env.yaml'] ?? ''))).toContain('SLACK_')
    expect(files['app.yaml']).toContain('./config/env.yaml')
    expect(files['app.yaml']).not.toContain('SLACK_')
    await expectValid(root)
  })

  // GIVEN: an app whose variables are written in the root file already
  const own = `env:
  - { key: STUDIO_NAME, description: The name on the door } # asked by Lise
`
  await withProject({ 'app.yaml': `${STUDIO['app.yaml']}${own}` }, async (root) => {
    // WHEN: the same automation is imported
    await importInto(root)

    // THEN: the new variable joins the others where they are, and no file takes them away
    const files = await readProject(root)
    expect(files['app.yaml']).toContain(own.trimEnd())
    expect(files['app.yaml']).toContain('SLACK_')
    expect(Object.keys(files)).not.toContain('config/env.yaml')
    await expectValid(root)
  })
}

async function expectTemplatesFullyLaidOut(): Promise<void> {
  // GIVEN: the templates of the catalogue
  const folder = templatesDir()
  const slugs = readdirSync(folder).filter((slug) => existsSync(join(folder, slug, 'app.yaml')))
  expect(slugs.length).toBeGreaterThan(10)

  // WHEN: their other first keys are read
  const faults = await Promise.all(
    slugs.map(async (slug) =>
      otherFaultsOf(await readProject(join(folder, slug))).map((fault) => `${slug}: ${fault}`)
    )
  )

  // THEN: each is in the file the layout names
  expect(faults.flat()).toEqual([])
}

// ---------------------------------------------------------------------------

test.describe('US-AI-APP-LAYOUT: every app has the same files', () => {
  test(
    'CLI-LAYOUT-001: should begin an empty app with a root file that lists its files, the sign-in and the languages each in theirs',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an empty folder
      // WHEN: an app is begun in French
      // THEN: it has the files of the layout
      await expectEmptyAppLaidOut()
    }
  )

  test(
    'CLI-LAYOUT-002: should put two kinds of thing, a page, a form, an automation and a colour asked for each in the file the layout names, in an app begun empty',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app begun empty
      // WHEN: its parts are asked for one by one
      // THEN: each is in the file the layout names
      await expectBuiltAppLaidOut()
    }
  )

  test(
    'CLI-LAYOUT-003: should ship every template of the catalogue in the files of the layout',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the templates of the catalogue
      // WHEN: their files are read
      // THEN: every part is in the file the layout names
      await expectTemplatesLaidOut()
    }
  )

  test(
    'CLI-LAYOUT-004: should open a bundle as an app in the files of the layout, holding the same app',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app in one file, then the same in many, made into a bundle
      // WHEN: an app is begun from it
      // THEN: it has the files of the layout
      await expectBundleOpenedLaidOut()
    }
  )

  test(
    'CLI-LAYOUT-005: should write a table an import adds in a file of its own, the app keeping every line',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a table exported from another tool
      // WHEN: it is imported
      // THEN: it has a file of its own
      await expectImportedTableInItsFile()
    }
  )

  test(
    'CLI-LAYOUT-006: should write a page a drawing adds in a file of its own, the root file gaining one line',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: a page drawn that the app does not have
      // WHEN: the drawing is imported
      // THEN: it has a file of its own
      await expectDrawnPageInItsFile()
    }
  )

  test(
    'CLI-LAYOUT-007: should put back every file of the template on a reset, the records still there',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app from a template, changed in several files
      // WHEN: it is reset to the template
      // THEN: every file is what the template holds
      await expectResetPutsEveryFileBack()
    }
  )

  test(
    'CLI-LAYOUT-008: should write a file as an outside AI sent it, and say in which file a new table belongs',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an outside AI tool
      // WHEN: it writes the root file with a second table inside it
      // THEN: written as sent, and the answer names the table's place
      await expectOutsideWriteToldThePlace()
    }
  )

  test(
    'CLI-LAYOUT-009: should keep the design colours an import brings in a file of their own, and change that file when they are imported again',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app with no design of its own
      // WHEN: design colours are imported, then imported again
      // THEN: they are in the design's own file, which the second import changes
      await expectImportedColoursInTheirFile()
    }
  )

  test(
    'CLI-LAYOUT-010: should keep the words and the rules remembered in one file of their own',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app written in one file
      // WHEN: a word and then a rule are remembered
      // THEN: both are in config/glossary.yaml, and the second changed that file alone
      await expectWordsInTheirFile()
    }
  )

  test(
    'CLI-LAYOUT-011: should write the variables an import adds in one file of their own, or beside the ones the root file holds already',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: an app with no variable, and one with its variables in the root file
      // WHEN: an automation that needs a variable is imported
      // THEN: it is in config/env.yaml, or beside the others in the root file
      await expectImportedVariablesInTheirFile()
    }
  )

  test(
    'CLI-LAYOUT-012: should ship every template with each first key of the app in the file the layout names',
    { tag: ['@spec', '@domain:ai'] },
    async () => {
      // GIVEN: the templates of the catalogue
      // WHEN: their first keys are read
      // THEN: each is in the file the layout names
      await expectTemplatesFullyLaidOut()
    }
  )

  test(
    'CLI-LAYOUT-REGRESSION: every road an app begins or grows by writes the files of the layout',
    { tag: ['@regression', '@domain:ai'] },
    async () => {
      test.setTimeout(300_000)

      await test.step('CLI-LAYOUT-001: an empty app', async () => {
        await expectEmptyAppLaidOut()
      })

      await test.step('CLI-LAYOUT-002: an app built by requests', async () => {
        await expectBuiltAppLaidOut()
      })

      await test.step('CLI-LAYOUT-003: the templates', async () => {
        await expectTemplatesLaidOut()
      })

      await test.step('CLI-LAYOUT-004: an app from a bundle', async () => {
        await expectBundleOpenedLaidOut()
      })

      await test.step('CLI-LAYOUT-005: a table an import adds', async () => {
        await expectImportedTableInItsFile()
      })

      await test.step('CLI-LAYOUT-006: a page a drawing adds', async () => {
        await expectDrawnPageInItsFile()
      })

      await test.step('CLI-LAYOUT-007: a reset to the template', async () => {
        await expectResetPutsEveryFileBack()
      })

      await test.step('CLI-LAYOUT-008: a file an outside AI writes', async () => {
        await expectOutsideWriteToldThePlace()
      })

      await test.step('CLI-LAYOUT-009: the design colours an import brings', async () => {
        await expectImportedColoursInTheirFile()
      })

      await test.step('CLI-LAYOUT-010: the words of the business', async () => {
        await expectWordsInTheirFile()
      })

      await test.step('CLI-LAYOUT-011: the variables an import adds', async () => {
        await expectImportedVariablesInTheirFile()
      })

      await test.step('CLI-LAYOUT-012: each first key of the templates', async () => {
        await expectTemplatesFullyLaidOut()
      })
    }
  )
})
