/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { buildConfigWriteOperations } from './mcp-config-write'
import { runOperationIn } from './mcp-config-write-operations'

/**
 * The rule on names starting with a dot, over a whole project: each config tool
 * and edit operation, on an app whose config points at such a file.
 */

const TABLES = `name: atelier
version: 1.0.0
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
`

const state = { dir: '', lockDir: process.env['SOVRIUM_LOCK_DIR'] }

const digest = (text: string): string => createHash('sha256').update(text, 'utf-8').digest('hex')

const context = (configPath = 'app.yaml') => ({
  appName: 'atelier',
  projectDir: state.dir,
  configPath: join(state.dir, configPath),
  env: { SOVRIUM_LOCK_DIR: join(state.dir, 'lock'), SOVRIUM_DATA_DIR: join(state.dir, 'data') },
})

const put = async (path: string, content: string) => {
  await mkdir(dirname(join(state.dir, path)), { recursive: true })
  await writeFile(join(state.dir, path), content)
}

const read = async (path: string) => readFile(join(state.dir, path), 'utf-8')

const write = async (path: string, content: string) => {
  const outcome = await buildConfigWriteOperations(context()).writeFile({
    path,
    content,
    expectedSha: digest(await read(path).catch(() => '')),
    acknowledgeDataLoss: false,
  })
  return outcome.kind === 'result' ? 'written' : outcome.message
}

const listed = async () =>
  (await buildConfigWriteOperations(context()).listFiles()).map(({ path }) => path)

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-hidden-unit-'))
  process.env['SOVRIUM_LOCK_DIR'] = join(state.dir, 'lock')
})

afterEach(async () => {
  if (state.lockDir === undefined) delete process.env['SOVRIUM_LOCK_DIR']
  else process.env['SOVRIUM_LOCK_DIR'] = state.lockDir
  await rm(state.dir, { recursive: true, force: true })
})

describe('the config tools, on a name starting with a dot', () => {
  test('read and write none, whichever form the path is given in', async () => {
    await put('app.yaml', TABLES)
    await put('.mcp.json', '{"mcpServers":{}}\n')
    for (const path of ['.mcp.json', './config/../.mcp.json', join(state.dir, '.mcp.json')]) {
      const outcome = await buildConfigWriteOperations(context()).readFile(path)
      expect(outcome.kind === 'result' ? 'read' : outcome.message).toContain('inside .mcp.json,')
      expect(await write(path, '{}\n')).toContain('inside .mcp.json,')
    }
    expect(await read('.mcp.json')).toBe('{"mcpServers":{}}\n')
  })

  test('list the files that can be read and leave the others out, parsable or not', async () => {
    await put('config/tables.yaml', '[]\n')
    await put('app.yaml', 'name: atelier\ntables:\n  $ref: ./config/tables.yaml\n')
    expect(await listed()).toEqual(['app.yaml', 'config/tables.yaml'])
    for (const content of ['[]\n', '[never closed\n']) {
      await put('config/.pages.yaml', content)
      await put(
        'app.yaml',
        'name: atelier\ntables:\n  $ref: ./config/tables.yaml\npages:\n  $ref: ./config/.pages.yaml\n'
      )
      expect(await listed()).toEqual(['app.yaml', 'config/tables.yaml'])
    }
  })

  test('leave a root config of such a name out of the list', async () => {
    await put('.apps/app.yaml', TABLES)
    expect(await buildConfigWriteOperations(context('.apps/app.yaml')).listFiles()).toEqual([])
  })

  test('take the write that removes a `$ref` to one, and refuse the one that keeps it', async () => {
    const pointing = `${TABLES}pages:\n  $ref: ./config/.pages.yaml\n`
    await put('config/.pages.yaml', '[]\n')
    await put('app.yaml', pointing)
    expect(await write('app.yaml', `${pointing}description: Clients\n`)).toContain(
      'the $ref config/.pages.yaml is inside .pages.yaml,'
    )
    expect(await write('app.yaml', TABLES)).toBe('written')
  })
})

const guardedPage = (name: string) =>
  `  - name: ${name}\n    path: /${name}\n    access: { $ref: ./.claude/${name}.yaml }\n    components: []\n`

describe('the edit operations, on an app pointing at a name starting with a dot', () => {
  const INVOICES = `id: 2
name: invoices
label: Invoice
labelPlural: Invoices
fields:
  - { id: 1, name: number, label: Number, type: single-line-text }
`

  const PAGE = `${TABLES}pages:\n  - name: about\n    path: /about\n`

  test('name what can be read, and nothing of the file', async () => {
    await put('config/.invoices.yaml', INVOICES)
    await put('app.yaml', `${TABLES}  - $ref: ./config/.invoices.yaml\n`)
    const clients = await runOperationIn(context(), 'where_is', { query: 'Clients' })
    expect(clients.status).toBe('found')
    const invoices = await runOperationIn(context(), 'where_is', { query: 'Invoices' })
    expect(JSON.stringify(invoices.status === 'found' ? invoices.places : [])).not.toMatch(
      /invoices/i
    )
    const removal = await runOperationIn(context(), 'remove', { thing: 'Invoice' })
    expect(removal).toMatchObject({ status: 'refused', reason: 'unknown-name' })
    expect(JSON.stringify(removal)).not.toContain('Number')
  })

  test('repeat no word of a hidden sign-in when the app needs it to decode', async () => {
    await put('config/.login.yaml', '/lumiere\n')
    await put('config/.strategies.yaml', '- type: emailAndPassword\n')
    await put(
      'app.yaml',
      `${TABLES}auth:\n  loginPage: { $ref: ./config/.login.yaml }\n  strategies: { $ref: ./config/.strategies.yaml }\n`
    )
    const page = await runOperationIn(context(), 'add_page', { pattern: 'login' })
    expect(page).toMatchObject({ status: 'found', showMe: '/login' })
    expect(JSON.stringify(page)).not.toContain('lumiere')
  })

  test('refuse a change that keeps the `$ref`', async () => {
    await put('config/.invoices.yaml', INVOICES)
    const before = `${TABLES}  - $ref: ./config/.invoices.yaml\n`
    await put('app.yaml', before)
    const phone = { entity: 'Clients', name: 'Phone', kind: 'phone' }
    expect(await runOperationIn(context(), 'add_field', phone)).toMatchObject({
      status: 'refused',
      reason: 'not-allowed-here',
    })
    expect(await read('app.yaml')).toBe(before)
  })

  describe('refuse every other change while a part is left out, naming where it is', () => {
    const PAGES = `pages:
  - name: about
    path: /about
    meta: { title: About us }
    access: { $ref: ./.claude/access.yaml }
    components:
      - type: text
        content: Our workshop
`
    const NOTIFY = `automations:
  - name: tell-partner
    trigger: { type: record, events: [create], table: clients }
    actions:
      - name: send
        type: http
        operator: post
        props:
          url: https://partner.example/hook
          headers: { $ref: ./.claude/headers.yaml }
`
    const REMEMBERED = `glossary:
  - $ref: ./.claude/term.yaml
  - { term: Regulars, table: clients }
  - { term: Contacts, table: clients }
`
    const NOTED = `      - { id: 2, name: phone, label: Phone, type: phone-number, description: { $ref: ./.claude/note.yaml } }
`

    test.each([
      [
        'a page',
        ['access.yaml', 'require: authenticated\n'],
        PAGES,
        ['change', { thing: '/about', setting: 'title', value: 'Our story' }],
      ],
      [
        'an automation',
        ['headers.yaml', 'x-key: lumiere\n'],
        NOTIFY,
        ['change', { thing: 'tell-partner', setting: 'on', value: false }],
      ],
      [
        'a detail',
        ['note.yaml', 'Mobile first\n'],
        NOTED,
        ['change', { thing: 'Phone', in: 'Clients', setting: 'kind', value: 'text' }],
      ],
      [
        'the glossary',
        ['term.yaml', '{ term: Patrons, table: clients }\n'],
        REMEMBERED,
        ['remember', { term: 'Regulars', forget: true }],
      ],
    ] as const)('%s', async (_what, [file, held], text, [operation, args]) => {
      await put(`.claude/${file}`, held)
      const before = `${TABLES}${text}`
      await put('app.yaml', before)
      const result = await runOperationIn(context(), operation, args)
      expect(await read('app.yaml')).toBe(before)
      expect(result).toMatchObject({ status: 'refused', reason: 'not-allowed-here' })
      expect(result.summary).toContain(`.claude/${file}`)
    })
  })

  test('refuse a change the same way when the part left out does not parse', async () => {
    await put('.claude/access.yaml', '[never closed\n')
    const before = `${TABLES}pages:
  - name: about
    path: /about
    access: { $ref: ./.claude/access.yaml }
    components: []
`
    await put('app.yaml', before)
    const change = { thing: '/about', setting: 'title', value: 'Our story' }
    const result = await runOperationIn(context(), 'change', change)
    expect(result).toMatchObject({ status: 'refused', reason: 'not-allowed-here' })
    expect(result.summary).toContain('.claude/access.yaml')
    expect(await read('app.yaml')).toBe(before)
    expect(await runOperationIn(context(), 'where_is', { query: 'Company' })).toMatchObject({
      status: 'found',
    })
  })

  test('take out no page beside a kind of thing while a part of the app is not read', async () => {
    await put('.claude/panel.yaml', '{ type: text, content: Orders }\n')
    const before = `${TABLES}pages:
  - name: board
    path: /board
    components:
      - { type: table, dataSource: { table: clients } }
      - $ref: ./.claude/panel.yaml
`
    await put('app.yaml', before)
    const result = await runOperationIn(context(), 'remove', { thing: 'Clients' })
    expect(result).toMatchObject({ status: 'refused', reason: 'not-allowed-here' })
    expect(result.summary).toContain('.claude/panel.yaml')
    expect(await read('app.yaml')).toBe(before)
  })

  test('leave the other `$ref`s where they are when a page holding one is removed', async () => {
    for (const name of ['about', 'team']) await put(`.claude/${name}.yaml`, 'all\n')
    const both = `${TABLES}pages:\n${guardedPage('about')}${guardedPage('team')}`
    await put('app.yaml', both)
    const refusedOne = await runOperationIn(context(), 'remove', { thing: '/about' })
    expect(refusedOne).toMatchObject({ status: 'refused', reason: 'not-allowed-here' })
    expect(refusedOne.summary).toContain('.claude/team.yaml')
    expect(await read('app.yaml')).toBe(both)
    await put('app.yaml', `${TABLES}pages:\n${guardedPage('about')}`)
    const removed = await runOperationIn(context(), 'remove', { thing: '/about' })
    expect(removed).toMatchObject({ status: 'done' })
  })

  test('make the change that removes the `$ref`, though the app does not decode without it', async () => {
    for (const components of [
      '    components:\n      - $ref: ./config/.about.yaml\n',
      '    components:\n      $ref: ./config/.about.yaml\n',
      '    components: []\n    meta:\n      title:\n        $ref: ./config/.about.yaml\n',
    ]) {
      const list = components.includes('- $ref') ? '' : '- '
      const content = components.includes('title')
        ? 'About us\n'
        : `${list}type: text\n${list === '' ? '' : '  '}content: Our workshop\n`
      await put('config/.about.yaml', content)
      await put('app.yaml', `${PAGE}${components}`)
      const removed = await runOperationIn(context(), 'remove', { thing: '/about' })
      expect(removed, `${components}${JSON.stringify(removed)}`).toMatchObject({ status: 'done' })
      expect(await read('app.yaml')).not.toContain('$ref')
    }
  })
})

const assets = (...paths: readonly string[]) =>
  `${TABLES}assets:\n${paths.map((path) => `  - path: ${path}\n`).join('')}`

describe('the config tools, on an asset', () => {
  const held = ['.kit/logo.svg', 'data/logo.svg', 'images/kit.svg', 'images/data.svg']
  const LOGO = '<svg xmlns="http://www.w3.org/2000/svg"></svg>\n'

  beforeEach(async () => {
    await put('.kit/logo.svg', LOGO)
    await put('data/logo.svg', LOGO)
    await put('images/logo.svg', LOGO)
    await symlink(join(state.dir, '.kit/logo.svg'), join(state.dir, 'images/kit.svg'))
    await symlink(join(state.dir, 'data/logo.svg'), join(state.dir, 'images/data.svg'))
  })

  test('take one that is an ordinary file, and refuse one a dot name or the data directory holds', async () => {
    await put('app.yaml', TABLES)
    for (const path of held) {
      expect(await write('app.yaml', assets(path)), path).toMatch(
        /the asset \S+ is inside (\.kit|data), which this tool never writes/
      )
    }
    expect(await read('app.yaml')).toBe(TABLES)
    expect(await write('app.yaml', assets('images/logo.svg'))).toBe('written')
  })

  test('name the asset before its content is read', async () => {
    await put('app.yaml', TABLES)
    await put('data/rates.json', 'never closed {')
    const refused = await write('app.yaml', assets('data/rates.json'))
    expect(refused).toContain('the asset data/rates.json is inside data,')
    expect(refused).not.toMatch(/JSON|closed/)
  })

  test('take an edit elsewhere in a config already holding one, by a file or by an operation', async () => {
    const holding = assets(...held)
    await put('app.yaml', holding)
    expect(await write('app.yaml', `${holding}description: Clients\n`)).toBe('written')
    const phone = { entity: 'Clients', name: 'Phone', kind: 'phone' }
    expect((await runOperationIn(context(), 'add_field', phone)).status).toBe('done')
    expect(await read('app.yaml')).toContain('.kit/logo.svg')
  })

  test('refuse a change to such an entry, and a write that would bring one back', async () => {
    await put('app.yaml', assets('.kit/logo.svg'))
    const described = `${assets('.kit/logo.svg')}    description: Our logo\n`
    expect(await write('app.yaml', described)).toContain('is inside .kit,')
    expect(await write('app.yaml', TABLES)).toBe('written')
    expect(await write('app.yaml', assets('.kit/logo.svg'))).toContain('is inside .kit,')
    expect(await read('app.yaml')).toBe(TABLES)
  })
})
