/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Permission Evaluator Drift checker.
 *
 * The detector's whole value is that it FIRES, so most of these tests assert a
 * positive detection on a constructed-bad input rather than a clean pass on a
 * good one — a green run is otherwise ambiguous between "compliant" and "check
 * never fires".
 *
 * Two properties get disproportionate coverage because they are the ones that
 * silently degrade a checker into decoration:
 *   - every named-symbol lookup THROWS on a miss (a rename must not empty the
 *     DECLARED set and let every key through), and
 *   - the `.includes()` ladder assertion fires on a role tested against a
 *     declared permission value.
 */

import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  FIELD_BLOCK_READERS,
  findFieldBlockReads,
  reportFieldBlockReads,
} from '../lib/permission-blind-spot-scans'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import { SELF_GATED_PREFIXES } from '../lib/self-gated-prefixes'
import { AstLookupError, parseModule } from '../lib/ts-ast-reader'
import {
  collectFileEvidence,
  createModuleGraph,
  extractEvaluatedPermissionKeys,
  findVacuousPermissionSites,
  identifierSegments,
  PERMISSION_SURFACES,
  resolveSurfaceCoverage,
  runPermissionEvaluatorDrift,
  type SurfaceInput,
} from './check-permission-evaluator-drift'
import type ts from 'typescript'

const REPO_ROOT = join(import.meta.dir, '..', '..')
const at = (relativePath: string): string => join(REPO_ROOT, relativePath)

/** Parse an in-memory module at a path the module graph can resolve. */
const parse = (relativePath: string, source: string): ts.SourceFile =>
  parseModule(at(relativePath), source)

const KEYS = new Set(['read', 'create', 'update', 'delete', 'require', 'public'])
const ROOTS = new Set(['permissions', 'access'])

/** A surface stub for {@link resolveSurfaceCoverage}. */
const stubSurface = (
  overrides: Partial<SurfaceInput['surface']> = {}
): SurfaceInput['surface'] => ({
  name: 'test',
  schemaSource: 'src/s.ts',
  anchors: [{ name: 'S', memberKind: 'permission-value' }],
  accessorRoots: ['permissions'],
  ...overrides,
})

/** Accessor-read evidence, as `key -> roots`. */
const stubReads = (entries: Record<string, readonly string[]>): Map<string, ReadonlySet<string>> =>
  new Map(Object.entries(entries).map(([key, roots]) => [key, new Set(roots)]))

/** A surface whose single key is excused only by the computed gate. */
const gatedInput = (gateFilePerformsComputedRead: boolean): SurfaceInput => ({
  surface: stubSurface({ computedGate: { guard: 'G', keys: ['upload'], in: 'src/gate.ts' } }),
  declared: ['upload'],
  guardKeys: ['upload'],
  gateFilePerformsComputedRead,
  accessorReads: new Map<string, ReadonlySet<string>>(),
})

/** Run the vacuous-site finder over an in-memory spec. */
const findSites = (
  source: string,
  keys: readonly string[] = ['restore']
): ReturnType<typeof findVacuousPermissionSites> =>
  findVacuousPermissionSites('specs/x.spec.ts', parse('specs/x.spec.ts', source), keys)

// =============================================================================
// Evaluator family
// =============================================================================

describe('extractEvaluatedPermissionKeys', () => {
  test('lower-cases the first letter of the evaluator name', () => {
    const sf = parse(
      'src/e.ts',
      `export function hasPermanentDeletePermission() {}\nexport function hasReadPermission() {}\n`
    )
    expect([...extractEvaluatedPermissionKeys(sf)].sort()).toEqual(['permanentDelete', 'read'])
  })

  test('counts the *ForRoles variant as proof the key is read', () => {
    const sf = parse('src/e.ts', `export function hasRestorePermissionForRoles() {}\n`)
    expect(extractEvaluatedPermissionKeys(sf)).toEqual(['restore'])
  })

  test('ignores non-exported functions', () => {
    const sf = parse(
      'src/e.ts',
      `function hasSecretPermission() {}\nexport function hasReadPermission() {}\n`
    )
    expect(extractEvaluatedPermissionKeys(sf)).toEqual(['read'])
  })

  test('deduplicates when both plain and ForRoles variants exist', () => {
    const sf = parse(
      'src/e.ts',
      `export function hasReadPermission() {}\nexport function hasReadPermissionForRoles() {}\n`
    )
    expect(extractEvaluatedPermissionKeys(sf)).toEqual(['read'])
  })

  test('THROWS when the evaluator family disappears entirely', () => {
    const sf = parse('src/e.ts', `export function somethingElse() {}\n`)
    expect(() => extractEvaluatedPermissionKeys(sf)).toThrow(AstLookupError)
  })
})

// =============================================================================
// Alias resolution through imports — what unblocked the view surface
// =============================================================================

describe('createModuleGraph', () => {
  const shared = at('src/domain/models/app/auth/permissions.ts')

  const graphOf = (modules: Record<string, string>): ReturnType<typeof createModuleGraph> => {
    const parsed = new Map<string, ts.SourceFile>()
    parsed.set(
      shared,
      parseModule(shared, `export const PermissionValueSchema = Schema.Union(A)\n`)
    )
    for (const [path, source] of Object.entries(modules)) {
      parsed.set(at(path), parseModule(at(path), source))
    }
    return createModuleGraph(parsed)
  }

  test('resolves a DIRECT import of the root', () => {
    const graph = graphOf({
      'src/a.ts': `import { PermissionValueSchema } from '@/domain/models/app/auth/permissions'\n`,
    })
    expect([...graph.aliasNamesIn(at('src/a.ts'))]).toEqual(['PermissionValueSchema'])
  })

  test('resolves a LOCAL alias of an imported root', () => {
    const graph = graphOf({
      'src/a.ts': `import { PermissionValueSchema } from '@/domain/models/app/auth/permissions'\nconst AccessPermissionSchema = PermissionValueSchema\n`,
    })
    expect([...graph.aliasNamesIn(at('src/a.ts'))].sort()).toEqual([
      'AccessPermissionSchema',
      'PermissionValueSchema',
    ])
  })

  test('resolves a TWO-HOP chain through another module — the view surface case', () => {
    const graph = graphOf({
      'src/tables/permissions.ts': `import { PermissionValueSchema } from '@/domain/models/app/auth/permissions'\nexport const TablePermissionSchema = PermissionValueSchema\n`,
      'src/tables/views/permissions.ts': `import { TablePermissionSchema } from '@/tables/permissions'\n`,
    })
    expect([...graph.aliasNamesIn(at('src/tables/views/permissions.ts'))]).toEqual([
      'TablePermissionSchema',
    ])
  })

  test('honours an `as` rename on the import', () => {
    const graph = graphOf({
      'src/a.ts': `import { PermissionValueSchema as Ladder } from '@/domain/models/app/auth/permissions'\n`,
    })
    expect([...graph.aliasNamesIn(at('src/a.ts'))]).toEqual(['Ladder'])
  })

  test('does NOT treat an unrelated import as an alias', () => {
    const graph = graphOf({
      'src/a.ts': `import { SomethingElse } from '@/domain/models/app/auth/permissions'\n`,
    })
    expect([...graph.aliasNamesIn(at('src/a.ts'))]).toEqual([])
  })

  test('THROWS when the root module is absent from the parsed set', () => {
    expect(() => createModuleGraph(new Map())).toThrow(AstLookupError)
  })
})

// =============================================================================
// Evidence gathering
// =============================================================================

describe('identifierSegments', () => {
  test('splits camelCase into lower-cased word segments', () => {
    expect(identifierSegments('publicPermissions')).toEqual(['public', 'permissions'])
  })

  test('does NOT match a prefix — segments, not substrings', () => {
    expect(identifierSegments('effectivePerms')).toEqual(['effective', 'perms'])
  })
})

describe('collectFileEvidence — accessor reads', () => {
  test('finds a literal read through an optional chain', () => {
    const sf = parse('src/x.ts', `const v = bucket.permissions?.create\n`)
    const evidence = collectFileEvidence(sf, 'src/x.ts', KEYS, ROOTS)
    expect([...(evidence.accessorReads.get('create') ?? [])]).toEqual(['permissions'])
  })

  test('finds a read off a SEGMENTED root — `publicPermissions.public`', () => {
    const sf = parse('src/x.ts', `const v = publicPermissions.public\n`)
    const evidence = collectFileEvidence(sf, 'src/x.ts', KEYS, ROOTS)
    expect([...(evidence.accessorReads.get('public') ?? [])]).toEqual(['permissions'])
  })

  test('does NOT count a read off a non-root base', () => {
    const sf = parse('src/x.ts', `const v = effectivePerms.create\n`)
    const evidence = collectFileEvidence(sf, 'src/x.ts', KEYS, ROOTS)
    expect(evidence.accessorReads.has('create')).toBe(false)
  })

  test('does NOT count a key named only in a comment or a string', () => {
    const sf = parse(
      'src/x.ts',
      `// permissions.create is documented here\nconst doc = 'permissions.create'\n`
    )
    const evidence = collectFileEvidence(sf, 'src/x.ts', KEYS, ROOTS)
    expect(evidence.accessorReads.size).toBe(0)
  })

  test('detects a computed read', () => {
    const sf = parse('src/x.ts', `const v = bucket.permissions?.[action]\n`)
    const evidence = collectFileEvidence(sf, 'src/x.ts', KEYS, ROOTS)
    expect([...evidence.computedReadRoots]).toEqual(['permissions'])
  })
})

describe('collectFileEvidence — the `.includes()` ladder assertion', () => {
  test('DETECTS a role list read directly in a function', () => {
    const sf = parse(
      'src/presentation/render/page/render-page.tsx',
      `function canCreate(table, session) {\n  return table.permissions.create.includes(session.role)\n}\n`
    )
    const { ladderSites } = collectFileEvidence(sf, 'src/render-page.tsx', KEYS, ROOTS)
    expect(ladderSites).toHaveLength(1)
    expect(ladderSites[0]?.key).toBe('create')
    expect(ladderSites[0]?.fn).toBe('canCreate')
    expect(ladderSites[0]?.line).toBe(2)
  })

  test('DETECTS a receiver laundered through a local const', () => {
    const sf = parse(
      'src/x.ts',
      `function hasIt(perms, role) {\n  const grant = perms?.update\n  return grant.includes(role)\n}\n`
    )
    const { ladderSites } = collectFileEvidence(sf, 'src/x.ts', KEYS, ROOTS)
    expect(ladderSites).toHaveLength(1)
    expect(ladderSites[0]?.key).toBe('update')
    expect(ladderSites[0]?.fn).toBe('hasIt')
  })

  test('names an ARROW function bound to a const', () => {
    const sf = parse('src/x.ts', `const gate = (t, r) => t.permissions.read.includes(r)\n`)
    const { ladderSites } = collectFileEvidence(sf, 'src/x.ts', KEYS, ROOTS)
    expect(ladderSites[0]?.fn).toBe('gate')
  })

  test('does NOT flag `.includes()` on an unrelated array', () => {
    const sf = parse('src/x.ts', `const ok = argv.includes('--flag') || names.includes(n)\n`)
    expect(collectFileEvidence(sf, 'src/x.ts', KEYS, ROOTS).ladderSites).toEqual([])
  })

  test('does NOT flag a key name that is not a declared permission key', () => {
    const sf = parse('src/x.ts', `const ok = config.roles.includes(role)\n`)
    expect(collectFileEvidence(sf, 'src/x.ts', KEYS, ROOTS).ladderSites).toEqual([])
  })
})

describe('enclosingFunctionName, through a ladder site', () => {
  test('falls back to module scope outside any function', () => {
    const sf = parse('src/x.ts', `const v = permissions.read.includes(r)\n`)
    const { ladderSites } = collectFileEvidence(sf, 'src/x.ts', KEYS, ROOTS)
    expect(ladderSites[0]?.fn).toBe('<module scope>')
  })
})

// =============================================================================
// Vacuous spec sites
// =============================================================================

describe('findVacuousPermissionSites', () => {
  test('DETECTS a single-line permissions object setting an unevaluated key', () => {
    const sites = findSites(
      `test('a', async () => {\n  const app = { permissions: { restore: ['admin'] } }\n})\n`
    )
    expect(sites).toHaveLength(1)
    expect(sites[0]?.key).toBe('restore')
    expect(sites[0]?.line).toBe(2)
  })

  test('DETECTS a multi-line permissions object', () => {
    const sites = findSites(
      `test('a', async () => {\n  const app = {\n    permissions: {\n      read: 'all',\n      restore: ['admin'],\n    },\n  }\n})\n`
    )
    expect(sites).toHaveLength(1)
    expect(sites[0]?.line).toBe(5)
  })

  test('IGNORES a site inside a test.fixme block — an honest RED is not a false green', () => {
    expect(
      findSites(
        `test.fixme('a', async () => {\n  const app = { permissions: { restore: ['admin'] } }\n})\n`
      )
    ).toEqual([])
  })

  test('IGNORES a site inside a test.skip block', () => {
    expect(
      findSites(
        `test.skip('a', async () => {\n  const app = { permissions: { restore: ['admin'] } }\n})\n`
      )
    ).toEqual([])
  })

  test('still DETECTS once the fixme is lifted', () => {
    expect(
      findSites(
        `test('a', async () => {\n  const app = { permissions: { restore: ['admin'] } }\n})\n`
      )
    ).toHaveLength(1)
  })

  test('does NOT flag the same word outside a permission object', () => {
    expect(findSites(`test('restore works', async () => {\n  const restore = 1\n})\n`)).toEqual([])
  })

  test('does NOT flag the key inside a string literal', () => {
    expect(
      findSites(`test('a', async () => {\n  const s = 'permissions: { restore: [] }'\n})\n`)
    ).toEqual([])
  })

  test('also scopes to an `access` object', () => {
    const sites = findSites(`const page = { access: { restore: ['admin'] } }\n`)
    expect(sites).toHaveLength(1)
  })

  test('returns nothing when there are no unevaluated keys', () => {
    expect(findSites(`const app = { permissions: { restore: ['admin'] } }\n`, [])).toEqual([])
  })

  test('detects several keys across several sites', () => {
    const sites = findSites(
      `const a = { permissions: { restore: [] } }\nconst b = { permissions: { permanentDelete: [] } }\n`,
      ['restore', 'permanentDelete']
    )
    expect(sites.map((s) => s.key)).toEqual(['restore', 'permanentDelete'])
  })
})

// =============================================================================
// Surface coverage
// =============================================================================

describe('resolveSurfaceCoverage', () => {
  test('reports a key nothing reads', () => {
    const inert = resolveSurfaceCoverage(
      [
        {
          surface: stubSurface(),
          declared: ['read', 'ghost'],
          guardKeys: [],
          gateFilePerformsComputedRead: false,
          accessorReads: stubReads({ read: ['permissions'] }),
        },
      ],
      new Set()
    )
    expect(inert).toEqual([{ surface: 'test', key: 'ghost' }])
  })

  test('a read off the WRONG root does not cover the key', () => {
    const inert = resolveSurfaceCoverage(
      [
        {
          surface: stubSurface({ accessorRoots: ['access'] }),
          declared: ['read'],
          guardKeys: [],
          gateFilePerformsComputedRead: false,
          accessorReads: stubReads({ read: ['permissions'] }),
        },
      ],
      new Set()
    )
    expect(inert).toEqual([{ surface: 'test', key: 'read' }])
  })

  test("evidence is PER SURFACE — one surface cannot borrow another's read", () => {
    const inert = resolveSurfaceCoverage(
      [
        {
          surface: stubSurface({ name: 'scoped', readsIn: ['src/gate.ts'] }),
          declared: ['write'],
          guardKeys: [],
          gateFilePerformsComputedRead: false,
          // The corpus reads `write` elsewhere; this surface's view does not.
          accessorReads: stubReads({}),
        },
      ],
      new Set()
    )
    expect(inert).toEqual([{ surface: 'scoped', key: 'write' }])
  })

  test('the computed-gate excuse requires the GATE FILE to still perform the read', () => {
    expect(resolveSurfaceCoverage([gatedInput(true)], new Set())).toEqual([])
    expect(resolveSurfaceCoverage([gatedInput(false)], new Set())).toEqual([
      { surface: 'test', key: 'upload' },
    ])
  })

  test('the excuse also lapses when the guard stops classifying the key', () => {
    const inert = resolveSurfaceCoverage(
      [
        {
          surface: stubSurface({
            computedGate: { guard: 'G', keys: ['upload'], in: 'src/gate.ts' },
          }),
          declared: ['upload'],
          guardKeys: [],
          gateFilePerformsComputedRead: true,
          accessorReads: stubReads({}),
        },
      ],
      new Set()
    )
    expect(inert).toEqual([{ surface: 'test', key: 'upload' }])
  })

  test('a `has<Key>Permission` evaluator counts only on the TABLE surface', () => {
    const declared = ['restore']
    const evaluators = new Set(['restore'])
    const counts = resolveSurfaceCoverage(
      [
        {
          surface: stubSurface({ evaluatorFunctionsCount: true }),
          declared,
          guardKeys: [],
          gateFilePerformsComputedRead: false,
          accessorReads: stubReads({}),
        },
      ],
      evaluators
    )
    const doesNotCount = resolveSurfaceCoverage(
      [
        {
          surface: stubSurface(),
          declared,
          guardKeys: [],
          gateFilePerformsComputedRead: false,
          accessorReads: stubReads({}),
        },
      ],
      evaluators
    )
    expect(counts).toEqual([])
    expect(doesNotCount).toEqual([{ surface: 'test', key: 'restore' }])
  })
})

describe('PERMISSION_SURFACES', () => {
  test('covers the six permission surfaces AppSchema exposes', () => {
    expect(PERMISSION_SURFACES.map((s) => s.name)).toEqual([
      'table',
      'bucket',
      'form access',
      'page access',
      'agent trigger',
      'view',
    ])
  })

  test('the view surface scans BOTH arms of its union', () => {
    const view = PERMISSION_SURFACES.find((s) => s.name === 'view')
    expect(view?.anchors.map((a) => a.memberKind)).toEqual(['permission-value', 'literal-flag'])
  })

  test('the view surface SCOPES its evidence — its key names collide with the field surface', () => {
    const view = PERMISSION_SURFACES.find((s) => s.name === 'view')
    expect(view?.readsIn).toEqual(['src/domain/models/app/tables/view-read-grant-service.ts'])
  })
})

// =============================================================================
// findFieldBlockReads — the field-level surface
// =============================================================================

/** Drive the field-block scan against a synthetic module. */
const scanFieldBlockReads = (source: string) =>
  findFieldBlockReads(parseModule('/x/probe.ts', source), 'probe.ts')

describe('findFieldBlockReads', () => {
  test('fires on every spelling of a field-block read', () => {
    // Each line below is a real spelling the detector must see.
    const source = `
      const a = (table: T) => table.permissions.fields
      const b = (table: T) => table.permissions?.fields
      const c = (tablePermissions: P) => tablePermissions?.fields
      const d = (permissions: unknown) =>
        (permissions as { fields?: unknown[] } | undefined)?.fields
    `
    expect(scanFieldBlockReads(source)).toHaveLength(4)
  })

  test('names the enclosing FUNCTION, not just the file', () => {
    const source = `
      function resolveReadableFields(table: T) {
        return table.permissions?.fields
      }
    `
    expect(scanFieldBlockReads(source)[0]?.fn).toBe('resolveReadableFields')
  })

  test('does NOT fire on a `fields` access with no permissions segment', () => {
    // `table.fields` is the COLUMN list, read everywhere and legitimately so.
    // A rule that flagged it would be noise, and noise gets suppressed.
    expect(scanFieldBlockReads('const names = table.fields.map((f) => f.name)')).toHaveLength(0)
    expect(scanFieldBlockReads('const x = form.fields')).toHaveLength(0)
    expect(scanFieldBlockReads('const y = effectivePerms.fields')).toHaveLength(0)
  })

  test('does not mistake a doc-comment for a read', () => {
    expect(
      scanFieldBlockReads('/** reads table.permissions.fields */ const noop = 1')
    ).toHaveLength(0)
  })
})

/** One raw read of the block, in `file`. */
const readIn = (file: string) =>
  findFieldBlockReads(parseModule(file, 'const a = (t: T) => t.permissions.fields'), file)

describe('reportFieldBlockReads', () => {
  const readers = new Map([['src/reviewed.ts', 'why']])

  test('a reviewed reader that reads the block is the only silent case', () => {
    expect(reportFieldBlockReads(readIn('src/reviewed.ts'), readers)).toBeUndefined()
  })

  test('a read outside the reviewed readers is reported', () => {
    const reads = [...readIn('src/reviewed.ts'), ...readIn('src/other.ts')]
    const report = reportFieldBlockReads(reads, readers)
    expect(report).toContain('src/other.ts:1')
    expect(report).not.toContain('src/reviewed.ts')
  })

  test('a reviewed reader that reads the block no more is reported', () => {
    // Its row would excuse the next raw read added to that file.
    expect(reportFieldBlockReads([], readers)).toContain(
      '1 FIELD_BLOCK_READERS row(s) whose file no longer reads'
    )
  })
})

// =============================================================================
// Live repository
// =============================================================================

/**
 * One gate run over the live repository, shared by the four assertions below: each
 * walks the whole of `src/` (~2 s under load), the four only READ its report, and
 * the tree cannot change between them.
 */
let liveOutcome: ReturnType<typeof runPermissionEvaluatorDrift> | undefined
const liveRun = (): ReturnType<typeof runPermissionEvaluatorDrift> =>
  (liveOutcome ??= runPermissionEvaluatorDrift())

describe('runPermissionEvaluatorDrift (live repository)', () => {
  test(
    'the repository is clean on every assertion',
    async () => {
      const outcome = await liveRun()
      expect(outcome.report).toContain('every declared permission key is read')
      expect(outcome.ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'the view surface is parsed and contributes its two keys',
    async () => {
      const outcome = await liveRun()
      expect(outcome.report).toContain('view (2)')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'the field-permission block is read only by its reviewed readers',
    async () => {
      const outcome = await liveRun()
      expect(outcome.report).toContain(
        `read only by its ${FIELD_BLOCK_READERS.size} reviewed readers`
      )
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test(
    'every prefix taking the session reader and no gate carries a reviewed reason',
    async () => {
      const outcome = await liveRun()
      expect(outcome.report).toContain(`${SELF_GATED_PREFIXES.size} self-gated prefixes reviewed`)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
