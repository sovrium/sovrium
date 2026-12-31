/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for Import Source Contract Drift, proven on a FIXTURE tree written
 * to a temporary root (every clause by injection), plus one run on the real tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { sha256 } from './check-design-adapter-contract-drift'
import {
  IMPORT_SOURCES_DIR,
  PAGE_CONTRACTS_DIR,
  REQUIRED_TOOLS,
  collectImportSourcesInput,
  evaluateImportSourceContractDrift,
  parseFacts,
  parseImportSourceManifest,
  pinnedPathsIn,
} from './check-import-source-contract-drift'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const FACTS = [
  '# Example',
  '',
  '| # | Fact | Verdict | Source |',
  '| --- | --- | --- | --- |',
  '| a1 | Records page by offset | VERIFIED | https://example.com/api |',
  '| a2 | The sample has three records | UNVERIFIED | samples/list.json |',
  '',
].join('\n')

const LIST = '{"records":[{"id":"r1"},{"id":"r2"},{"id":"r3"}],"offset":"x"}\n'

interface Options {
  readonly files?: Readonly<Record<string, string>>
  readonly origins?: Readonly<Record<string, string>>
  readonly manifest?: Readonly<Record<string, unknown>>
  readonly licence?: string
  readonly tamper?: string
  readonly unlisted?: boolean
  readonly stray?: boolean
  readonly tools?: readonly string[]
  readonly pageContract?: boolean
}

const write = (path: string, body: string): void => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, body)
}

const fixture = (options: Options = {}): string => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-import-source-contracts-'))
  roots.push(root)
  const base = join(root, IMPORT_SOURCES_DIR)
  write(join(base, 'README.md'), '# contracts\n')
  write(join(root, PAGE_CONTRACTS_DIR, 'webflow', '2.2.2', 'facts.md'), '# pages\n')
  for (const tool of options.tools ?? REQUIRED_TOOLS) {
    const dir = join(base, tool, '2026-10-19')
    const files: Record<string, string> = options.files ?? {
      'README.md': `# ${tool}\n\nSee design-system-adapters/webflow/2.2.2.\n`,
      'facts.md': FACTS,
      'samples/list.json': LIST,
    }
    for (const [path, body] of Object.entries(files)) write(join(dir, path), body)
    const manifest = {
      tool,
      kinds: ['tables'],
      version: '2026-10-19',
      retrieved: '2026-10-19',
      pins: 'A sample.',
      pageContract: options.pageContract === true ? 'webflow/2.2.2' : null,
      account: 'none',
      repull: 'Fetch it again.',
      sources: [{ url: 'https://example.com/api', what: 'the docs' }],
      files: Object.entries(files).map(([path, body]) => ({
        path,
        origin: options.origins?.[path] ?? (path.startsWith('samples/') ? 'derived' : 'authored'),
        bytes: Buffer.byteLength(body),
        sha256: sha256(body),
        licence: options.licence ?? 'MIT',
        licenceNotice: 'the header of the file',
      })),
      fake: {
        realBaseUrl: 'https://api.example.com',
        auth: { header: 'Authorization', prefix: 'Bearer ' },
        routes: [
          {
            method: 'GET',
            path: '/v0/{base}/{table}',
            sample: 'samples/list.json',
            paginate: { style: 'token', in: 'query', itemsKey: 'records', cursorParam: 'offset' },
          },
        ],
      },
      ...options.manifest,
    }
    write(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2))
    if (options.tamper !== undefined) write(join(dir, options.tamper), 'tampered\n')
    if (options.unlisted === true) write(join(dir, 'samples', 'extra.json'), '{}\n')
  }
  if (options.stray === true) write(join(base, 'notes.md'), 'stray\n')
  return root
}

const run = (options: Options = {}) =>
  evaluateImportSourceContractDrift(collectImportSourcesInput(fixture(options)))

const fakeRoute = (sample: string, itemsKey: string) => ({
  fake: {
    realBaseUrl: 'https://api.example.com',
    auth: { query: 'apiKey' },
    routes: [
      {
        method: 'GET',
        path: '/x',
        sample,
        paginate: { style: 'offset', in: 'query', itemsKey, cursorParam: 'offset' },
      },
    ],
  },
})

describe('Import Source Contract Drift', () => {
  test('a complete tree agrees with its manifests', () => {
    const outcome = run()
    expect(outcome.ok).toBe(true)
    expect(outcome.report).toContain(`${REQUIRED_TOOLS.length} tool(s)`)
  })

  test('a copied sample whose row states no licence is a finding', () => {
    const outcome = run({ licence: '' })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('(11) LICENCE')
    expect(outcome.report).toContain('samples/list.json is derived')
    expect(outcome.report).not.toContain('facts.md is')
  })

  test('fails closed when the tree is missing', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-import-source-contracts-'))
    roots.push(root)
    const outcome = evaluateImportSourceContractDrift(collectImportSourcesInput(root))
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('is missing')
  })

  test('(1) a missing required tool and an undeclared one both fail', () => {
    const missing = run({ tools: REQUIRED_TOOLS.slice(1) })
    expect(missing.report).toContain(`(1) TOOLS: no ${IMPORT_SOURCES_DIR}/${REQUIRED_TOOLS[0]}/`)
    const extra = run({ tools: [...REQUIRED_TOOLS, 'pipedream'] })
    expect(extra.report).toContain('pipedream/ is not in REQUIRED_TOOLS')
  })

  test('(2) a manifest naming another tool fails', () => {
    expect(run({ manifest: { tool: 'other' } }).report).toContain('(2) MANIFEST')
  })

  test('(3) an edited pinned file fails', () => {
    expect(run({ tamper: 'samples/list.json' }).report).toContain('(3) BYTES')
  })

  test('(4) an unlisted file fails', () => {
    expect(run({ unlisted: true }).report).toContain('(4) LISTED')
  })

  test('(5) a stray root file fails', () => {
    expect(run({ stray: true }).report).toContain('(5) PLACED')
  })

  test('(6) a folder without facts.md or samples fails', () => {
    const outcome = run({ files: { 'README.md': '# x\n' }, manifest: { fake: undefined } })
    expect(outcome.report).toContain('(6) REQUIRED')
    expect(outcome.report).toContain('lists no samples/ file')
  })

  test('(7) origin and the .synthetic. name are held together, both ways', () => {
    const unlabelled = run({ origins: { 'samples/list.json': 'synthetic' } })
    expect(unlabelled.report).toContain('lacks ".synthetic."')
    const mislabelled = run({
      files: {
        'README.md': '# x\n',
        'facts.md': '| a1 | x | VERIFIED | https://e.com |\n',
        'samples/a.synthetic.json': '{}',
      },
      manifest: { fake: undefined },
    })
    expect(mislabelled.report).toContain('carries ".synthetic."')
  })

  test('(7) origin captured and the .real. name are held together, both ways', () => {
    const unlabelled = run({ origins: { 'samples/list.json': 'captured' } })
    expect(unlabelled.report).toContain('lacks ".real."')
    const mislabelled = run({
      files: {
        'README.md': '# x\n',
        'facts.md': '| a1 | x | VERIFIED | https://e.com |\n',
        'samples/a.real.json': '{}',
      },
      manifest: { fake: undefined },
    })
    expect(mislabelled.report).toContain('carries ".real."')
  })

  test('(8) a bad verdict, a sourceless row and an unpinned citation fail', () => {
    const facts = [
      '| a1 | x | PARTIAL | https://e.com |',
      '| a2 | y | VERIFIED | the docs |',
      '| a3 | z | DISPROVED | samples/missing.json |',
      '| a4 | w | VERIFIED |',
      '',
    ].join('\n')
    const outcome = run({
      files: { 'README.md': '# x\n', 'facts.md': facts, 'samples/list.json': LIST },
    })
    expect(outcome.report).toContain('row a1 has verdict "PARTIAL"')
    expect(outcome.report).toContain('row a2 names no source')
    expect(outcome.report).toContain('row a3 cites samples/missing.json')
    expect(outcome.report).toContain('(a4) has 3 cells')
  })

  test('(9) a page contract must exist and be linked from the README', () => {
    expect(run({ pageContract: true }).ok).toBe(true)
    const unlinked = run({
      pageContract: true,
      files: { 'README.md': '# x\n', 'facts.md': FACTS, 'samples/list.json': LIST },
    })
    expect(unlinked.report).toContain('does not link design-system-adapters/webflow/2.2.2')
    expect(run({ manifest: { pageContract: 'figma/9' } }).report).toContain('absent from')
  })

  test('(10) a route must answer from a listed JSON sample whose itemsKey is an array', () => {
    expect(run({ manifest: fakeRoute('samples/nope.json', 'records') }).report).toContain(
      'not a listed JSON'
    )
    expect(run({ manifest: fakeRoute('samples/list.json', 'rows') }).report).toContain(
      '"rows", which is not an array'
    )
  })
})

const appendRoute = (extra: Record<string, unknown>) => ({
  method: 'GET',
  path: '/v0/{base}/{table}',
  sample: 'samples/list.json',
  paginate: { style: 'token', in: 'query', itemsKey: 'records', cursorParam: 'offset' },
  ...extra,
})
const appendFake = (routes: readonly unknown[], errorSamples?: Record<string, string>) => ({
  fake: {
    realBaseUrl: 'https://api.example.com',
    auth: { header: 'Authorization', prefix: 'Bearer ' },
    ...(errorSamples === undefined ? {} : { errorSamples }),
    routes,
  },
})

describe('(10) appended pages, error bodies and repeated routes', () => {
  test('an appended page must be a listed sample with the same list', () => {
    expect(
      run({ manifest: appendFake([appendRoute({ appendSamples: ['samples/list.json'] })]) }).ok
    ).toBe(true)
    const missing = run({
      manifest: appendFake([appendRoute({ appendSamples: ['samples/page-2.json'] })]),
    })
    expect(missing.report).toContain('answers from samples/page-2.json, not a listed JSON file')
  })

  test('an error body must be a listed sample', () => {
    expect(
      run({ manifest: appendFake([appendRoute({})], { '401': 'samples/list.json' }) }).ok
    ).toBe(true)
    expect(
      run({ manifest: appendFake([appendRoute({})], { '401': 'samples/nope.json' }) }).report
    ).toContain('fake.errorSamples[401]')
  })

  test('a repeated method and template is unreachable, so it fails', () => {
    expect(run({ manifest: appendFake([appendRoute({}), appendRoute({})]) }).report).toContain(
      'repeats an earlier route'
    )
  })

  test('appendSamples without paginate is refused by the parser', () => {
    const outcome = run({
      manifest: appendFake([
        appendRoute({ paginate: undefined, appendSamples: ['samples/list.json'] }),
      ]),
    })
    expect(outcome.report).toContain('appendSamples needs `paginate`')
  })
})

describe('(2) route behaviours', () => {
  test('an unknown behaviour kind, and a Notion window without paginate or limit, are refused', () => {
    expect(
      run({
        manifest: appendFake([
          appendRoute({ behaviour: { kind: 'notion-created-time-window', limit: 2 } }),
        ]),
      }).ok
    ).toBe(true)
    expect(
      run({ manifest: appendFake([appendRoute({ behaviour: { kind: 'magic' } })]) }).report
    ).toContain('behaviour.kind is not one of')
    expect(
      run({
        manifest: appendFake([appendRoute({ behaviour: { kind: 'notion-created-time-window' } })]),
      }).report
    ).toContain('needs `paginate` and an integer `limit`')
  })
})

describe('parsers', () => {
  test('the manifest parser refuses an unknown paginate key and an unknown kind', () => {
    const base = {
      tool: 't',
      kinds: ['tables'],
      version: '1',
      retrieved: '2026-10-19',
      pins: 'p',
      account: 'none',
      repull: 'r',
      pageContract: null,
      sources: [{ url: 'https://e.com' }],
      files: [{ path: 'a', origin: 'authored', bytes: 1, sha256: 'a'.repeat(64) }],
    }
    expect(() => parseImportSourceManifest({ ...base, kinds: ['pages'] })).toThrow('kinds')
    expect(() =>
      parseImportSourceManifest({
        ...base,
        fake: {
          realBaseUrl: 'https://e.com',
          auth: { query: 'k' },
          routes: [
            {
              method: 'GET',
              path: '/x',
              sample: 's.json',
              paginate: { style: 'token', in: 'query', itemsKey: 'i', cursorParam: 'c', cursor: 1 },
            },
          ],
        },
      })
    ).toThrow('unknown key')
  })

  test('facts rows and pinned-path citations', () => {
    expect(parseFacts(FACTS).rows.map((row) => row.id)).toEqual(['a1', 'a2'])
    expect(pinnedPathsIn('see `samples/a.json` and reference/b.md.')).toEqual([
      'samples/a.json',
      'reference/b.md',
    ])
    expect(pinnedPathsIn('https://e.com/samples/x.json')).toEqual([])
  })
})

describe('the real tree', () => {
  test('agrees with its manifests', () => {
    const outcome = evaluateImportSourceContractDrift(
      collectImportSourcesInput(resolve(import.meta.dir, '..', '..'))
    )
    expect(outcome.report).toStartWith('Import source contracts agree')
    expect(outcome.ok).toBe(true)
  })
})
