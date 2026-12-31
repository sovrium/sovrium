/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The four point lookups, asserted on fixtures.
 *
 * Each one exists to REFUSE where it finds nothing, so every describe below
 * carries the refusal beside the hit: a lookup that answered an unknown name
 * with an empty document would let a reader conclude their key was
 * undocumented rather than misspelled, and that is the failure these four are
 * written against.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  adminRouteInventory,
  envTemplateLines,
  findCliArticle,
  lookupAdminPage,
  lookupConfigOption,
  lookupEnvVariable,
  renderAdminPage,
  renderCliVerb,
  renderConfigOption,
  renderEnvVariable,
} from '@/application/use-cases/admin/docs-lookup'
import { AppSchema } from '@/domain/models/app'
import { AutomationSchema } from '@/domain/models/app/automations'
import { astOf } from '@/domain/models/app/design/type-introspection'
import { LlmsSchema } from '@/domain/models/app/llms/llms'
import { readEmbeddedDoc } from '@/infrastructure/assets/embedded-docs'
import type { DocsCorpusEntry } from '@/application/use-cases/admin/docs-lookup'
import type { SchemaNode } from '@/domain/models/app/design/type-introspection'

const entry = (overrides: Partial<DocsCorpusEntry> & { readonly address: string }) => ({
  title: overrides.address,
  body: '',
  documents: [],
  ...overrides,
})

describe('config <path> answers with the row its article prints', () => {
  const corpus: readonly DocsCorpusEntry[] = [
    entry({ address: 'app-schema/schema-overview', documents: [AppSchema] }),
    entry({ address: 'app-schema/llms-txt', documents: [LlmsSchema] }),
  ]
  const root = astOf(AppSchema) as SchemaNode

  test('the NARROWEST article claiming a schema on the path wins', () => {
    // `AppSchema` is on every path there is, so a first-match search from the
    // root would attribute every option in the manual to the overview page.
    const answer = lookupConfigOption(root, 'llms.full', corpus, astOf)
    expect(answer?.owner).toBe('app-schema/llms-txt')
  })

  test('the rendered answer carries the kind, the default and the prose', () => {
    // Three facts from three different annotations on one node — which is what
    // proves the lookup read the node rather than a name index.
    const answer = lookupConfigOption(root, 'llms.full', corpus, astOf)
    const rendered = renderConfigOption(answer!)
    expect(rendered).toMatch(/boolean/i)
    expect(rendered).toMatch(/\btrue\b/)
    expect(rendered).toMatch(/llms-full\.txt/)
  })

  test('an option no article claims still answers, without an owner', () => {
    const answer = lookupConfigOption(root, 'llms.title', [], astOf)
    expect(answer?.option.path).toBe('title')
    expect(answer?.owner).toBeUndefined()
  })

  test('a pass-through option is not claimed by an unrelated schema sharing its keyword node', () => {
    // `pages[].meta.schema` is a bare `Schema.Unknown`, and so is the written
    // side of every `preprocessed` request schema. Matched by identity, the
    // records upsert article would claim the structured-data option.
    const withUnrelated = [
      ...corpus,
      entry({ address: 'records/records-upsert-delete', documents: [Schema.Unknown] }),
    ]
    const answer = lookupConfigOption(root, 'pages[].meta.schema', withUnrelated, astOf)
    expect(answer).toBeDefined()
    expect(answer?.owner).toBe('app-schema/schema-overview')
  })

  test('an unknown path refuses', () => {
    expect(lookupConfigOption(root, 'llms.nope', corpus, astOf)).toBeUndefined()
  })

  test('a key that exists only as the config WRITES it is found, and attributed', () => {
    // `trigger` is an input-side key: decoding turns it into a one-entry
    // `triggers`. A lookup on the decoded side would refuse it while the
    // article documenting automations lists it.
    const withAutomations = [
      ...corpus,
      entry({ address: 'automations/automations-overview', documents: [AutomationSchema] }),
    ]
    const answer = lookupConfigOption(root, 'automations[].trigger', withAutomations, astOf)
    expect(answer?.option.description).toMatch(/either `trigger` or `triggers`/)
    expect(answer?.owner).toBe('automations/automations-overview')
    expect(lookupConfigOption(root, 'automations[].triggers', withAutomations, astOf)).toBeDefined()
  })
})

describe('env <NAME> reads the hand-written prose, never a directory walk', () => {
  const corpus: readonly DocsCorpusEntry[] = [
    entry({
      address: 'configuration/env-vars',
      title: 'Environment Variables',
      body: [
        '| `DATABASE_URL` | unset (SQLite) | Connection string |',
        'Unrelated prose.',
        '`DATABASE_POOL_MAX` is ignored by SQLite.',
      ].join('\n'),
    }),
    entry({ address: 'cli-api/cli', body: 'Nothing about the database here.' }),
  ]

  test('only the lines NAMING the variable come back, grouped by article', () => {
    const [mention, ...rest] = lookupEnvVariable(corpus, 'DATABASE_URL')
    expect(rest).toEqual([])
    expect(mention?.address).toBe('configuration/env-vars')
    expect(mention?.lines).toEqual(['| `DATABASE_URL` | unset (SQLite) | Connection string |'])
  })

  test('a variable that is a PREFIX of another does not drag it in', () => {
    // `DATABASE_URL` and `DATABASE_POOL_MAX` share a prefix and nothing else;
    // a substring match would answer each question with both rows.
    expect(lookupEnvVariable(corpus, 'DATABASE_POOL_MAX')[0]?.lines).toEqual([
      '`DATABASE_POOL_MAX` is ignored by SQLite.',
    ])
  })

  test('a name that is not UPPER_SNAKE_CASE matches nothing', () => {
    expect(lookupEnvVariable(corpus, 'database_url')).toEqual([])
  })

  test('the .env.example line is found and keeps its comment marker', () => {
    // The template line is what a reader pastes, and the `#` is what tells them
    // the variable is optional — stripping it would publish a config change.
    expect(
      envTemplateLines(
        '# PORT=3000\n# DATABASE_URL=postgres://…   # omit → SQLite\n',
        'DATABASE_URL'
      )
    ).toEqual(['# DATABASE_URL=postgres://…   # omit → SQLite'])
  })

  test('the rendered answer leads with the template, then the prose', () => {
    const rendered = renderEnvVariable({
      variable: 'DATABASE_URL',
      templateLines: ['# DATABASE_URL=postgres://…'],
      mentions: lookupEnvVariable(corpus, 'DATABASE_URL'),
    })
    expect(rendered.indexOf('.env.example')).toBeLessThan(rendered.indexOf('Environment Variables'))
    expect(rendered).toMatch(/sqlite/i)
  })
})

describe('cli <verb> finds the article that DOCUMENTS the command', () => {
  const corpus: readonly DocsCorpusEntry[] = [
    entry({
      address: 'get-started/quickstart',
      body: 'Then run `sovrium migrate` and you are done.',
    }),
    entry({
      address: 'cli-api/cli-migrate',
      title: 'Migrating',
      body: 'Usage: `sovrium migrate`.',
    }),
  ]

  test('a CLI-section article outranks any other quoting the verb', () => {
    // A verb is quoted all over the manual — `sovrium start` appears in most
    // get-started prose — so without the preference the answer would depend on
    // section order.
    expect(findCliArticle(corpus, 'migrate')?.address).toBe('cli-api/cli-migrate')
  })

  test('an article in a CLI group split out of cli-api outranks the same way', () => {
    const split: readonly DocsCorpusEntry[] = [
      entry({ address: 'get-started/quickstart', body: 'Ship with `sovrium deploy`.' }),
      entry({ address: 'cli-ship/deploy', title: 'Deploy', body: 'Usage: `sovrium deploy`.' }),
    ]
    expect(findCliArticle(split, 'deploy')?.address).toBe('cli-ship/deploy')
  })

  test('a verb nobody names answers undefined', () => {
    expect(findCliArticle(corpus, 'teleport')).toBeUndefined()
  })

  test('a longer verb sharing a prefix is not matched', () => {
    expect(
      findCliArticle([entry({ address: 'x', body: '`sovrium migrated`' })], 'migrate')
    ).toBeUndefined()
  })

  test('the help text is printed ABOVE the prose', () => {
    // Help first because it is the authoritative option list: the flags live in
    // the CLI's allowlist and their text in its string table, neither of which
    // is a schema the option walk could address.
    const rendered = renderCliVerb({
      verb: 'migrate',
      help: 'Usage: sovrium migrate',
      article: 'The prose.',
    })
    expect(rendered.indexOf('Usage: sovrium migrate')).toBeLessThan(rendered.indexOf('The prose.'))
  })
})

describe('admin <page> resolves a page name to the route the router matches', () => {
  const table = [
    '| Route | What it is |',
    '| ----- | ---------- |',
    '| `/_admin` | Dashboard overview — KPI tiles and the shared activity trend. |',
    '| `/_admin/tables` | Records: every table’s rows, with counts and write series. |',
    '| `/_admin/tables/{table}` | One table’s records — sort, filter, open a row. |',
    '| `/_admin/**` | The subtree the mount owns. |',
  ].join('\n')

  const corpus: readonly DocsCorpusEntry[] = [
    entry({ address: 'admin/admin-dashboard', body: table }),
    entry({
      address: 'admin/design-system-console',
      body: '| `/_admin/design-system/voice` | The rules a writer follows here. |',
    }),
  ]
  const inventory = adminRouteInventory(corpus)

  test('a row yields its route, its summary and the article that carries it', () => {
    const row = inventory.find((candidate) => candidate.route === '/_admin/tables')
    expect(row?.summary).toMatch(/^Records:/)
    expect(row?.article).toBe('admin/admin-dashboard')
  })

  test('a parameter is normalised to the spelling the router matches', () => {
    // An article may address a route the way a reader types it. Printing
    // `{table}` where the router matches `:table` is the same "now guess the
    // other one" failure this lookup exists to remove.
    expect(inventory.map((row) => row.route)).toContain('/_admin/tables/:table')
  })

  test('a prefix span naming a subtree is not a page', () => {
    expect(inventory.map((row) => row.route)).not.toContain('/_admin/**')
  })

  test('the name on the sidebar finds the route on the router', () => {
    // THE WHOLE POINT. The sidebar says Records, the router says `/tables`,
    // and the query here is neither of the other's spelling — so this passes
    // only because the summary is matched as well as the route.
    const hits = lookupAdminPage(inventory, 'records')
    expect(hits.map((row) => row.route)).toContain('/_admin/tables')
  })

  test('the four spellings of one page agree', () => {
    // `records`, `/records`, `/tables`, `/_admin/tables` — a reader holds
    // whichever one the sidebar, the address bar or a colleague gave them.
    for (const page of ['records', '/records', '/tables', '/_admin/tables'])
      expect(
        lookupAdminPage(inventory, page).map((row) => row.route),
        page
      ).toContain('/_admin/tables')
  })

  test('it FILTERS — a match is not the whole inventory', () => {
    // A lookup that returned everything would satisfy every assertion above.
    expect(lookupAdminPage(inventory, 'records').map((row) => row.route)).not.toContain(
      '/_admin/design-system/voice'
    )
  })

  test('the console root is the root page rather than every route', () => {
    // `/_admin` normalises to the empty string, which is a substring of every
    // route there is — so a plain `includes` would answer it with the whole
    // inventory, a filter that has silently stopped filtering.
    expect(lookupAdminPage(inventory, '/_admin').map((row) => row.route)).toEqual(['/_admin'])
  })

  test('an unknown page matches nothing, so the command can refuse by name', () => {
    expect(lookupAdminPage(inventory, 'not-a-page')).toEqual([])
  })

  test('the rendered answer names the route, the summary and the article', () => {
    const rendered = renderAdminPage({
      page: 'records',
      routes: lookupAdminPage(inventory, 'records'),
    })
    expect(rendered).toContain('/_admin/tables')
    expect(rendered).toMatch(/^Records:/m)
    expect(rendered).toContain('sovrium docs admin/admin-dashboard')
  })

  test('the real console fragments still parse', async () => {
    // THE FIXTURES ABOVE CANNOT CATCH A REFORMAT. They assert the parser reads
    // the shape it was written for; this asserts the shipped fragments still
    // HAVE that shape, which is the way this rots — a prettier pass over the
    // tables, or a column added, and the lookup answers nothing while every
    // fixture stays green.
    const real = await Promise.all(
      [
        ['admin/admin-console-pages', 'src/admin/config/pages/admin-console-pages.docs.md'],
        [
          'admin/design-system-console',
          'src/admin/config/pages/design-system/design-system-console.docs.md',
        ],
      ].map(async ([address, path]) =>
        entry({ address: address ?? '', body: await readEmbeddedDoc(path ?? '') })
      )
    )
    const routes = adminRouteInventory(real).map((row) => row.route)
    expect(
      routes.length,
      'the console fragments name no routes — has the row shape moved?'
    ).toBeGreaterThan(30)
    expect(routes).toContain('/_admin/records')
    expect(routes).toContain('/_admin/design-system/voice')
  })
})
