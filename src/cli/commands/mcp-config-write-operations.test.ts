/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { writeFileSync } from 'node:fs'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { listVersionNames } from './config-snapshot-history'
import { loadConfigGraph } from './mcp-config-graph'
import { runOperationIn } from './mcp-config-write-operations'
import type { ChangeVerdict, LiveWatch, RunningApp } from './mcp-config-write-await-live'

/**
 * The one answer an end-to-end test cannot reach: a running app that refuses a
 * change the writer's own checks let through. The writer's pre-flight refuses
 * what a running app would, so the refusal is played by the live watch seam.
 */

const APP = `name: atelier
version: 1.0.0
tables:
  - id: 1
    name: clients
    label: Client
    labelPlural: Clients
    fields:
      - { id: 1, name: company, label: Company, type: single-line-text, required: true }
`

const PHONE = { entity: 'Clients', name: 'Phone', kind: 'phone' } as const

const state: { dir: string; saved: Readonly<Record<string, string | undefined>> } = {
  dir: '',
  saved: {},
}

const ENV_KEYS = ['SOVRIUM_LOCK_DIR', 'SOVRIUM_DATA_DIR'] as const

beforeAll(() => {
  state.saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))
})

afterAll(() => {
  for (const key of ENV_KEYS) {
    const value = state.saved[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-op-unit-'))
  // No running instance is found by the writer's own checks, and the snapshot
  // history lands in this test's directory.
  process.env['SOVRIUM_LOCK_DIR'] = join(state.dir, 'lock')
  process.env['SOVRIUM_DATA_DIR'] = join(state.dir, 'data')
  await writeFile(join(state.dir, 'app.yaml'), APP, 'utf-8')
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

const context = () => ({
  appName: 'atelier',
  projectDir: state.dir,
  configPath: join(state.dir, 'app.yaml'),
})

const readApp = async (): Promise<string> => readFile(join(state.dir, 'app.yaml'), 'utf-8')

const RUNNING: RunningApp = {
  pid: process.pid,
  configPath: 'app.yaml',
  before: undefined,
  hashBefore: 'before',
  reloadsOnSave: true,
}

/** A running app whose verdict is `verdict`, after `meanwhile` ran. */
const liveWatch = (
  verdict: ChangeVerdict,
  running: RunningApp | undefined = RUNNING,
  meanwhile: () => Promise<void> = async () => {}
): LiveWatch => ({
  observe: async () => running,
  awaitTaken: async () => {
    await meanwhile()
    return verdict
  },
  askToReload: async () => undefined,
})

describe('an addition the person is asked about', () => {
  test('saves nothing while it is asked, and is written as it was shown', async () => {
    const open = APP.replace(
      'tables:\n',
      'auth:\n  allowSignUp: true\n  strategies:\n    - type: emailAndPassword\ntables:\n'
    )
    await writeFile(join(state.dir, 'app.yaml'), open, 'utf-8')
    // A version was saved before, so the number of an addition depends on the latest one.
    expect((await runOperationIn(context(), 'add_field', PHONE)).status).toBe('done')
    const history = join(state.dir, 'data', 'history')
    const [before, versions] = [await readApp(), await listVersionNames(history)]
    expect(versions).toHaveLength(1)

    const asking = { ...context(), desktop: true, askForNewKinds: true, askEvenWhenEmpty: true }
    const visits = { entities: [{ name: 'Visit' }] }
    const held = await runOperationIn(asking, 'add_entities', visits)
    expect(held.status).toBe('needs-consent')
    expect(await readApp()).toBe(before)
    expect(await listVersionNames(history)).toEqual(versions)

    const consentedPlanHash = 'planHash' in held ? String(held.planHash) : ''
    const done = await runOperationIn({ ...asking, consentedPlanHash }, 'add_entities', visits)
    expect(done.status).toBe('done')
    expect(await readApp()).toContain('./config/tables/visits.yaml')
  })
})

describe('a change the running app refuses', () => {
  test('is taken back, and the summary says nothing changed', async () => {
    const result = await runOperationIn(context(), 'add_field', PHONE, liveWatch('refused'))
    expect(result).toMatchObject({ status: 'refused', reason: 'would-break-app' })
    expect(result.summary).toBe(
      'The running app refused this change to the detail Phone of Clients, so it was taken back and nothing changed. It could not be made as asked.'
    )
    expect(result.summary).not.toContain('another way')
    expect(await readApp()).toBe(APP)
  })

  test('is not put back over an edit someone saved in between, and says it was left as saved', async () => {
    const theirs = APP.replace('label: Company', 'label: Company name')
    const result = await runOperationIn(
      context(),
      'add_field',
      PHONE,
      liveWatch('refused', RUNNING, async () => {
        await writeFile(join(state.dir, 'app.yaml'), theirs, 'utf-8')
      })
    )
    expect(result).toMatchObject({ status: 'refused', reason: 'would-break-app' })
    expect(result.summary).toBe(
      'The running app refused this change to the detail Phone of Clients. The file was saved again since, so it was left as saved, to be checked before another change.'
    )
    expect(result.summary).not.toContain('taken back')
    expect(await readApp()).toBe(theirs)
  })

  // A process running as root writes anywhere: the write back cannot be made to fail.
  test.skipIf(process.getuid?.() === 0)(
    'says the file still holds it when it could not be taken back',
    async () => {
      // The folder is made read-only once the change is written: the write back fails.
      const result = await runOperationIn(
        context(),
        'add_field',
        PHONE,
        liveWatch('refused', RUNNING, async () => {
          await chmod(state.dir, 0o500)
        })
      ).finally(async () => chmod(state.dir, 0o755))
      expect(result).toMatchObject({ status: 'refused', reason: 'would-break-app' })
      expect(result.summary).toBe(
        "The running app refused this change to the detail Phone of Clients and it could not be taken back: the app's file still holds it. The previous version can be restored from the app's history."
      )
      expect(await readApp()).toContain('name: phone')
    }
  )
})

describe('a change over several files the running app refuses', () => {
  const PARTS = {
    'app.yaml': `name: atelier
version: 1.0.0
tables:
  - $ref: ./clients.yaml
pages:
  - $ref: ./page.yaml
`,
    'clients.yaml': `# Who we work for.
id: 1
name: clients
label: Client
labelPlural: Clients
fields:
  - { id: 1, name: company, label: Company, type: single-line-text }
`,
    'page.yaml': `name: clients
path: /clients
components:
  - type: table
    dataSource: { table: clients }
    columns:
      - { field: company } # always first
`,
  }
  const partsNow = async () =>
    Object.fromEntries(
      await Promise.all(
        Object.keys(PARTS).map(async (path) => [
          path,
          await readFile(join(state.dir, path), 'utf-8'),
        ])
      )
    )

  beforeEach(async () => {
    for (const [path, text] of Object.entries(PARTS)) await writeFile(join(state.dir, path), text)
  })

  test('is written in the files that hold each part, then taken back from all of them', async () => {
    const taken = await runOperationIn(context(), 'add_field', PHONE, liveWatch('taken'))
    expect(taken).toMatchObject({ status: 'done', live: true })
    const written = await partsNow()
    expect(written['app.yaml']).toBe(PARTS['app.yaml'])
    expect(written['clients.yaml']).toContain('# Who we work for.')
    expect(written['clients.yaml']).toContain('phone')
    expect(written['page.yaml']).toContain('# always first')
    expect(written['page.yaml']).toContain('phone')

    for (const [path, text] of Object.entries(PARTS)) await writeFile(join(state.dir, path), text)
    const refused = await runOperationIn(context(), 'add_field', PHONE, liveWatch('refused'))
    expect(refused).toMatchObject({ status: 'refused', reason: 'would-break-app' })
    expect(await partsNow()).toEqual(PARTS)
  })
})

describe('a change the app would not start with', () => {
  test('names what it touched and the one next step, nothing written', async () => {
    const result = await runOperationIn(
      context(),
      'add_field',
      { entity: 'Clients', name: 'Stage', kind: 'choice', choices: ['Lead', 'Lead'] },
      liveWatch('taken', undefined)
    )
    expect(result).toMatchObject({ status: 'refused', reason: 'would-break-app' })
    expect(result.summary).toBe(
      'The app would not start with this change to the detail Stage of Clients, so nothing was written. It could not be made as asked.'
    )
    expect(await readApp()).toBe(APP)
  })

  test('a person detail in an app nobody signs in to is written as text, never refused', async () => {
    const result = await runOperationIn(
      context(),
      'add_field',
      { entity: 'Clients', name: 'Account manager', kind: 'person' },
      liveWatch('taken', undefined)
    )
    expect(result.status).toBe('done')
    expect(result.summary).toStartWith('Added Account manager to Clients as a text detail')
    expect(await readApp()).toContain('type: single-line-text')
  })
})

describe('what a change that is not live waits for', () => {
  test.each([
    ['a reload still running', 'silent'],
    ['a server that does not say what it read', 'unattributed'],
  ] as const)('%s: reload', async (_case, verdict) => {
    const result = await runOperationIn(context(), 'add_field', PHONE, liveWatch(verdict))
    expect(result).toMatchObject({ status: 'done', live: false, waitsFor: 'reload' })
    expect(result.summary).toBe(
      'Added Phone (phone) to Clients. The change is written, no need to make it again: it shows once the running app has reloaded.'
    )
    expect(await readApp()).toContain('name: phone')
  })

  test('the longest answer still says not to make it again', async () => {
    const page = { entity: 'Clients', page: 'list', who: 'signed-in' }
    const result = await runOperationIn(context(), 'add_page', page, liveWatch('silent'))
    expect(result).toMatchObject({ status: 'done', waitsFor: 'reload' })
    expect(result.summary).toEndWith(
      '… The change is written, no need to make it again: it shows once the running app has reloaded.'
    )
    expect(new TextEncoder().encode(result.summary).length).toBeLessThanOrEqual(500)
  })

  test('an app that does not reload on save: restart, without waiting for a verdict', async () => {
    const result = await runOperationIn(
      context(),
      'add_field',
      PHONE,
      liveWatch('taken', { ...RUNNING, reloadsOnSave: false }, async () => {
        throw new Error('waited for a reload that never comes')
      })
    )
    expect(result).toMatchObject({ status: 'done', live: false, waitsFor: 'restart' })
  })

  test('a running app that took it: live, waiting for nothing', async () => {
    const result = await runOperationIn(context(), 'add_field', PHONE, liveWatch('taken'))
    expect(result).toMatchObject({ status: 'done', live: true })
    expect(result).not.toHaveProperty('waitsFor')
  })
})

describe('the config an operation plans its change on', () => {
  test('is one reading of the file, though it is saved again while its partials are read', async () => {
    const configPath = join(state.dir, 'app.yaml')
    await writeFile(join(state.dir, 'pages.yaml'), '[]\n', 'utf-8')
    const text = `${APP}pages:\n  $ref: ./pages.yaml\n`
    await writeFile(configPath, text, 'utf-8')
    const graph = await loadConfigGraph(configPath, (named) => {
      if (named.endsWith('pages.yaml')) writeFileSync(configPath, 'name: saved-since\n')
      return undefined
    })
    expect(await readFile(configPath, 'utf-8')).toBe('name: saved-since\n')
    expect(graph.parsed).toMatchObject({ name: 'atelier' })
    expect(graph.rootText).toBe(text)
  })
})
