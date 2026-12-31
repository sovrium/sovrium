/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { isSlug } from '../../eslint/layout'
import {
  NON_HTTP_WIRE_CONTRACTS,
  validateApiSchemaRootFiles,
  validateApiSchemaTree,
  type ApiSchemaDir,
  type ApiSchemaTree,
} from './api-schema-structure'

/** A directory: `files` are stems; `reexports` defaults to every file but `index`. */
const dir = (files: readonly string[], dirs: readonly string[] = [], reexports?: string[]) =>
  ({
    files,
    dirs,
    reexports: files.includes('index')
      ? new Set(reexports ?? files.filter((stem) => stem !== 'index'))
      : undefined,
  }) satisfies ApiSchemaDir

const tree = (entries: Record<string, ApiSchemaDir>): ApiSchemaTree =>
  new Map(Object.entries(entries))

const routes = (entries: Record<string, readonly string[]>) =>
  new Map(Object.entries(entries).map(([domain, subs]) => [domain, new Set(subs)]))

const messages = (issues: readonly { readonly message: string }[]) => issues.map((i) => i.message)

/** The check with no non-HTTP row, so a literal tree need not carry the real ones. */
const validate = (
  routeStructure: ReadonlyMap<string, ReadonlySet<string>>,
  apiTree: ApiSchemaTree,
  nonHttp: ReadonlyMap<string, string> = new Map()
) => validateApiSchemaTree(routeStructure, apiTree, nonHttp)

describe('validateApiSchemaTree — route groups folded into a slug (API_ROUTE_FOLDS)', () => {
  test('/api/account and /api/scim are satisfied by their homes inside auth/', () => {
    const folded = tree({
      '': dir(['index'], ['auth']),
      auth: dir(['index', 'auth', 'scim'], ['account']),
      'auth/account': dir(['index', 'account']),
    })
    expect(
      validate(routes({ auth: ['token'], account: ['export'], scim: ['v2'] }), folded)
    ).toEqual([])
  })

  test('a slug directory a fold lands in is not an orphan (server/, search/)', () => {
    const folded = tree({
      '': dir(['index'], ['server', 'search']),
      server: dir(['index', 'health', 'speech-health']),
      search: dir(['index', 'command-search']),
    })
    expect(validate(routes({ health: [], 'command-search': [] }), folded)).toEqual([])
  })

  test('the fold does not make the check vacuous: auth/ existing is not a scim contract', () => {
    // `auth/` exists for /api/auth. Were the fold satisfied by the directory
    // alone, a story naming /api/scim with no contract anywhere would pass.
    const issues = validate(
      routes({ auth: [], scim: [] }),
      tree({ '': dir(['index'], ['auth']), auth: dir(['index', 'auth']) })
    )
    expect(messages(issues)).toEqual([
      'API route domain "scim" has no wire contract: expected src/domain/models/api/auth/scim.ts or scim/index.ts — /api/scim folds into the `auth` slug (API_ROUTE_FOLDS in eslint/layout.ts)',
    ])
    expect(issues[0]?.severity).toBe('error')
  })

  test('a missing slug directory names the fold', () => {
    const issues = validate(routes({ health: [] }), tree({ '': dir(['index']) }))
    expect(messages(issues)[0]).toContain('no matching directory src/domain/models/api/server/')
    expect(messages(issues)[0]).toContain('/api/health folds into the `server` slug')
  })

  test('a group still in its own URL-segment directory passes: placement is Layout Drift’s question', () => {
    // This is what lets the fold land as plain moves with Tier 2 green before
    // and after; `unknown-api-slug` is the gate that refuses the old directory.
    const unfolded = tree({
      '': dir(['index'], ['scim', 'health']),
      scim: dir(['index', 'scim']),
      health: dir(['index', 'health']),
    })
    expect(validate(routes({ scim: [], health: [] }), unfolded)).toEqual([])
  })

  test('a home inside a slug that has its own routes is neither a sub-resource nor an orphan', () => {
    // automations/ deep-checks its own sub-resources; notifications.ts is the
    // /api/notifications contract and must not switch that check on or be
    // reported as matching none of automations' routes.
    const folded = tree({
      '': dir(['index'], ['automations']),
      automations: dir(['index', 'automations', 'notifications']),
    })
    expect(
      validate(routes({ automations: ['runs'], notifications: ['preferences'] }), folded)
    ).toEqual([])
  })

  test('a directory home is deep-checked against its OWN group’s sub-resources', () => {
    const folded = tree({
      '': dir(['index'], ['auth']),
      auth: dir(['index', 'auth'], ['account']),
      'auth/account': dir(['index', 'account', 'avatar', 'stray']),
    })
    const issues = validate(routes({ auth: [], account: ['avatar', 'export'] }), folded)
    expect(messages(issues)).toEqual([
      'API schema file "stray.ts" in auth/account/ does not match any route sub-resource (routes have: avatar, export)',
      'API route sub-resource "export" (from /api/account/export) has no matching schema file src/domain/models/api/auth/account/export.ts',
    ])
  })
})

describe('validateApiSchemaTree — unchanged checks', () => {
  test('a directory no route group reaches is an orphan warning', () => {
    const issues = validate(
      routes({ tables: [] }),
      tree({
        '': dir(['index'], ['tables', 'widgets', '_shared']),
        tables: dir(['index', 'tables']),
        widgets: dir(['index']),
      })
    )
    expect(issues.map((i) => [i.severity, i.file])).toEqual([
      ['warning', 'src/domain/models/api/widgets/'],
    ])
  })

  test('a reached directory with no index.ts is an error', () => {
    const issues = validate(
      routes({ tables: [] }),
      tree({ '': dir(['index'], ['tables']), tables: dir(['tables']) })
    )
    expect(messages(issues)).toEqual([
      'API schema directory "tables" is missing index.ts entry point',
    ])
  })

  test('a private helper (not re-exported) is not a sub-resource with no route', () => {
    // tables/record-blocks.ts is read by tables/tables.ts and re-exported by
    // nothing: it is part of a contract, not a contract of its own.
    const helper = tree({
      '': dir(['index'], ['tables']),
      tables: dir(['index', 'tables', 'records', 'record-blocks'], [], ['tables', 'records']),
    })
    expect(validate(routes({ tables: ['records'] }), helper)).toEqual([])
    const exported = tree({
      '': dir(['index'], ['tables']),
      tables: dir(['index', 'tables', 'records', 'record-blocks']),
    })
    expect(messages(validate(routes({ tables: ['records'] }), exported))).toEqual([
      'API schema file "record-blocks.ts" in tables/ does not match any route sub-resource (routes have: records)',
    ])
  })
})

describe('validateApiSchemaTree — wire contracts served off HTTP (NON_HTTP_WIRE_CONTRACTS)', () => {
  const stdio = new Map([['config', 'stdio and the CLI only']])

  test('a declared non-HTTP directory is not an orphan', () => {
    const issues = validate(
      routes({ tables: [] }),
      tree({
        '': dir(['index'], ['tables', 'config']),
        tables: dir(['index', 'tables']),
        config: dir(['index', 'edit-operations']),
      }),
      stdio
    )
    expect(issues).toEqual([])
  })

  test('the row exempts its own directory only: another unrouted directory stays an orphan', () => {
    const issues = validate(
      routes({}),
      tree({
        '': dir(['index'], ['config', 'widgets']),
        config: dir(['index']),
        widgets: dir(['index']),
      }),
      stdio
    )
    expect(issues.map((i) => [i.severity, i.file])).toEqual([
      ['warning', 'src/domain/models/api/widgets/'],
    ])
  })

  test('a row whose directory is gone is a stale-exemption warning', () => {
    const issues = validate(routes({}), tree({ '': dir(['index']) }), stdio)
    expect(issues.map((i) => i.severity)).toEqual(['warning'])
    expect(messages(issues)[0]).toContain('stale exemption')
  })

  test('a declared non-HTTP directory a story route reaches is an error', () => {
    const issues = validate(
      routes({ config: [] }),
      tree({ '': dir(['index'], ['config']), config: dir(['index']) }),
      stdio
    )
    expect(issues.map((i) => i.severity)).toEqual(['error'])
    expect(messages(issues)[0]).toContain('declared non-HTTP')
  })

  test('a declared non-HTTP directory still needs its index.ts', () => {
    const issues = validate(
      routes({}),
      tree({ '': dir(['index'], ['config']), config: dir(['edit-operations']) }),
      stdio
    )
    expect(messages(issues)).toEqual([
      'API schema directory "config" is missing index.ts entry point',
    ])
  })

  test('every shipped row names a canonical-slug directory that exists in the real tree', async () => {
    const root = join(import.meta.dir, '..', '..', 'src', 'domain', 'models', 'api')
    const dirs = new Set(
      (await readdir(root, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    )
    expect(NON_HTTP_WIRE_CONTRACTS.size).toBeGreaterThan(0)
    for (const name of NON_HTTP_WIRE_CONTRACTS.keys()) {
      expect(isSlug(name)).toBe(true)
      expect(dirs.has(name)).toBe(true)
    }
  })
})

describe('validateApiSchemaRootFiles', () => {
  test('the cross-cutting wire envelope may sit at the root', () => {
    expect(
      validateApiSchemaRootFiles(
        ['index', 'error', 'common', 'cursor-pagination', 'schema-defaults', 'search-term'],
        new Set(['tables'])
      )
    ).toEqual([])
  })

  test('a root file named after a slug or a route group is a misplaced contract', () => {
    const issues = validateApiSchemaRootFiles(['tables', 'search', 'scim'], new Set(['scim']))
    expect(issues.map((i) => i.file)).toEqual([
      'src/domain/models/api/tables.ts',
      'src/domain/models/api/search.ts',
      'src/domain/models/api/scim.ts',
    ])
    expect(issues[2]?.message).toContain('belongs in "src/domain/models/api/auth/"')
  })
})
