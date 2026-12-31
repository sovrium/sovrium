/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { expectedTables } from '@/library/manifest/define'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  auditLibraryEntries,
  evaluateLibraryEntries,
  probeApp,
  probeParams,
  STALENESS_DAYS,
  strayFiles,
} from './check-library-entries'
import type { LibraryEntry } from '@/library/manifest/define'

const catalogue = {
  LIBRARY_KINDS: ['block', 'connection', 'recipe'] as const,
  LIBRARY_TARGET_KEY: {
    block: 'components',
    connection: 'connections',
    recipe: 'automations',
  } as const,
  libraryEntryId: (entry: Pick<LibraryEntry, 'kind' | 'slug'>): string =>
    `${entry.kind}/${entry.slug}`,
  expectedTables,
}

const NOW = new Date('2026-09-23T00:00:00Z')

const connection: LibraryEntry = {
  kind: 'connection',
  slug: 'acme',
  title: 'Acme API',
  category: 'testing',
  tags: ['acme'],
  description: 'Authenticated calls to the Acme API.',
  notes: ['Call `https://api.example.com/v1/...` from an `http` action.'],
  params: [],
  env: ['ACME_KEY'],
  requires: [],
  provider: { name: 'Acme', docsUrl: 'https://docs.example.com', verifiedOn: '2026-09-01' },
  build: ({ name }) => ({
    name,
    type: 'apiKey',
    label: 'Acme',
    baseUrl: 'https://api.example.com',
    props: { key: '$env.ACME_KEY', header: 'X-Api-Key' },
  }),
}

const recipe: LibraryEntry = {
  kind: 'recipe',
  slug: 'form-to-acme',
  title: 'Form to Acme',
  category: 'testing',
  tags: ['acme'],
  description: 'Sends each submission to Acme.',
  notes: ['Runs when the form named by `form` is submitted.'],
  params: [{ name: 'form', description: 'The form.', type: 'string', required: true }],
  env: [],
  requires: ['connection/acme'],
  provider: { name: 'Acme', docsUrl: 'https://docs.example.com', verifiedOn: '2026-09-01' },
  build: ({ name, params }) => ({
    name,
    trigger: { type: 'form', form: String(params['form'] ?? '') },
    actions: [
      {
        name: 'send',
        type: 'http',
        operator: 'post',
        props: { url: 'https://api.example.com/v1/contacts', connection: 'acme', body: {} },
      },
    ],
  }),
}

const loose = (entry: LibraryEntry, patch: Readonly<Record<string, unknown>>): LibraryEntry =>
  ({ ...entry, ...patch }) as unknown as LibraryEntry

const audit = (entries: readonly LibraryEntry[]) =>
  auditLibraryEntries({ catalogue, entries, now: NOW })

const rulesOf = (entries: readonly LibraryEntry[]): readonly string[] =>
  audit(entries).findings.map((finding) => finding.rule)

describe('probeParams', () => {
  test('uses defaults, and a placeholder only for a required parameter without one', () => {
    expect(probeParams(recipe)).toEqual({ form: 'library-probe' })
  })
})

describe('probeApp', () => {
  test('installs the requirement beside the entry and stands in the form it names', () => {
    const app = probeApp(catalogue, recipe, [connection, recipe]) as Record<string, unknown>
    expect((app['connections'] as readonly { name: string }[]).map((c) => c.name)).toEqual(['acme'])
    expect((app['forms'] as readonly { name: string }[]).map((f) => f.name)).toEqual([
      'library-probe',
    ])
  })

  test('defines each declared table as this install names it, beside the form stand-in', () => {
    const bound = {
      ...recipe,
      params: [
        ...recipe.params,
        { name: 'table', description: 'The table.', type: 'string', default: 'posts' },
      ],
      tables: [
        {
          param: 'table',
          fields: [
            { name: 'title', type: 'single-line-text' },
            { name: 'email', type: 'email' },
          ],
        },
      ],
    } as LibraryEntry
    const app = probeApp(catalogue, bound, [connection, bound]) as Record<string, unknown>
    const tables = app['tables'] as readonly {
      id: number
      name: string
      fields: readonly { name: string }[]
    }[]
    expect(tables.map((t) => [t.id, t.name])).toEqual([
      [1, 'library_probe_submissions'],
      [2, 'posts'],
    ])
    expect(tables[1]?.fields.map((f) => f.name)).toEqual(['title', 'email'])
  })

  test('a data-bound block decodes only with its table declared', () => {
    const block = {
      kind: 'block',
      slug: 'post-list',
      title: 'Post list',
      category: 'testing',
      tags: ['list'],
      description: 'The records of one table.',
      notes: ['Lists the records.'],
      params: [{ name: 'table', description: 'The table.', type: 'string', default: 'posts' }],
      env: [],
      requires: [],
      tables: [{ param: 'table', fields: [{ name: 'title', type: 'single-line-text' }] }],
      build: ({ name, params }: { name: string; params: Record<string, unknown> }) => ({
        name,
        type: 'list',
        dataSource: { table: String(params['table']) },
      }),
    } as unknown as LibraryEntry
    expect(rulesOf([block])).toEqual([])
    expect(rulesOf([loose(block, { tables: undefined })])).toContain('decodes')
  })
})

describe('auditLibraryEntries', () => {
  test('a healthy connection and the recipe requiring it pass', () => {
    const result = audit([connection, recipe])
    expect(result.findings).toEqual([])
    expect(result.walked).toBe(2)
    expect(result.envReads).toBe(1)
  })

  test('a recipe whose requirement is not catalogued is flagged, not crashed on', () => {
    expect(rulesOf([recipe])).toContain('requires')
  })

  test('a fragment the schema refuses fails the decode', () => {
    expect(
      rulesOf([
        loose(connection, { build: ({ name }: { name: string }) => ({ name, type: 'nope' }) }),
      ])
    ).toContain('decodes')
  })

  test('env is reconciled in both directions', () => {
    expect(rulesOf([loose(connection, { env: [] })])).toEqual(['env-unlisted'])
    expect(rulesOf([loose(connection, { env: ['ACME_KEY', 'SPARE'] })])).toEqual(['env-unread'])
  })

  test('internal references are refused in prose and in the fragment', () => {
    expect(rulesOf([loose(connection, { notes: ['See DEC-157.'] })])).toEqual(['public-prose'])
    expect(rulesOf([loose(connection, { description: ['Per GD', '080.'].join('-') })])).toEqual([
      'public-prose',
    ])
    expect(
      rulesOf([
        loose(connection, {
          build: ({ name }: { name: string }) => ({
            name,
            type: 'apiKey',
            label: ['Acme — https://git', 'zz-canary', 'com/x'].join('.'),
            props: { key: '$env.ACME_KEY', header: 'X-Api-Key' },
          }),
        }),
      ])
    ).toContain('public-prose')
  })

  test('a provider entry carrying artwork is flagged', () => {
    expect(
      rulesOf([loose(connection, { notes: ['Logo: https://cdn.example.com/acme.png'] })])
    ).toEqual(['names-only'])
  })

  test('provenance is demanded of connections and recipes only', () => {
    expect(rulesOf([loose(connection, { provider: undefined })])).toContain('provenance')
    expect(
      rulesOf([
        loose(connection, {
          provider: { name: 'Acme', docsUrl: 'https://docs.example.com', verifiedOn: '2026-02-30' },
        }),
      ])
    ).toEqual(['provenance'])
  })

  test('a stale verification date is reported and never a finding', () => {
    const result = audit([
      loose(connection, {
        provider: { name: 'Acme', docsUrl: 'https://docs.example.com', verifiedOn: '2024-01-01' },
      }),
    ])
    expect(result.findings).toEqual([])
    expect(result.stale.map((stale) => stale.entry)).toEqual(['connection/acme'])
    expect(result.stale[0]?.days).toBeGreaterThan(STALENESS_DAYS)
  })

  test('an id catalogued twice is flagged', () => {
    expect(rulesOf([connection, connection])).toContain('requires')
  })
})

describe('strayFiles', () => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-library-stray-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  test('flags anything under the library tree that is not TypeScript or a doc fragment', () => {
    mkdirSync(join(root, 'connection'), { recursive: true })
    writeFileSync(join(root, 'connection', 'acme.ts'), '')
    writeFileSync(join(root, 'connection', 'acme.docs.md'), '')
    writeFileSync(join(root, 'connection', 'acme-logo.svg'), '')
    expect(strayFiles(root, root).map((finding) => finding.entry)).toEqual([
      'connection/acme-logo.svg',
    ])
  })

  test('admits a generated operation set, and only in generated/', () => {
    const tree = mkdtempSync(join(tmpdir(), 'sovrium-library-stray-generated-'))
    mkdirSync(join(tree, 'generated'), { recursive: true })
    mkdirSync(join(tree, 'connection'), { recursive: true })
    writeFileSync(join(tree, 'generated', 'acme.json.gz'), '')
    writeFileSync(join(tree, 'connection', 'acme.json.gz'), '')
    writeFileSync(join(tree, 'generated', 'acme.png'), '')
    expect(
      strayFiles(tree, tree)
        .map((finding) => finding.entry)
        .toSorted()
    ).toEqual(['connection/acme.json.gz', 'generated/acme.png'])
    rmSync(tree, { recursive: true, force: true })
  })
})

describe('the shipped catalogue', () => {
  test(
    'passes the gate, and the census counts every entry',
    async () => {
      const { outcome, walked } = await evaluateLibraryEntries(NOW)
      expect(outcome.report).toBe('')
      expect(outcome.ok).toBe(true)
      const { loadCatalogue } = await import('@/library/manifest/catalogue')
      expect(walked).toBe((await loadCatalogue()).length)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
