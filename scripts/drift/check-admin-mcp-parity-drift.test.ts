/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ADMIN_GET_ACTIONS,
  ADMIN_GET_ARCHIVES,
  enumerateAdminReadOperations,
} from '@/application/use-cases/admin/admin-read-registry'
import {
  findParityFindings,
  formatFindings,
  parseProbeOutput,
  PROBE_SENTINEL,
  scanAdminGetLiterals,
  toMountedGets,
} from './check-admin-mcp-parity-drift'
import type { ParityInput } from './check-admin-mcp-parity-drift'
import type { AdminReadOperationSummary } from '@/application/use-cases/admin/admin-read-registry'

const entry = (
  id: string,
  path: string,
  toolSuffix: string,
  overrides: Partial<AdminReadOperationSummary> = {}
): AdminReadOperationSummary => ({
  id,
  method: 'get',
  path,
  toolSuffix,
  auditAction: undefined,
  ...overrides,
})

const toolName = (suffix: string): string => `probe_admin_${suffix}`

/** A tree where parity holds: two reads, one action, one archive, all mounted once. */
const clean = (): ParityInput => ({
  mounted: [
    { path: '/api/admin/widgets', handlers: 1 },
    { path: '/api/admin/widgets/:id', handlers: 1 },
    { path: '/api/admin/oauth/:name/callback', handlers: 1 },
    { path: '/api/admin/widgets.zip', handlers: 1 },
  ],
  registry: [
    entry('widgets.list', '/api/admin/widgets', 'widgets_list'),
    entry('widgets.read', '/api/admin/widgets/:id', 'widget_read'),
  ],
  actions: [{ path: '/api/admin/oauth/:name/callback', reason: 'stores a token' }],
  archives: [
    {
      path: '/api/admin/widgets.zip',
      mcpEquivalent: ['widgets_list', 'widget_read'],
      reason: 'the widgets as one zip',
    },
  ],
  tools: ['probe_admin_widgets_list', 'probe_admin_widget_read'],
  toolName,
  literals: [{ path: '/api/admin/oauth/:name/callback', file: 'src/x.ts' }],
})

const kinds = (input: ParityInput): readonly string[] =>
  findParityFindings(input).map((finding) => `${finding.kind} ${finding.subject}`)

describe('findParityFindings', () => {
  test('a fully classified tree has no finding', () => {
    expect(findParityFindings(clean())).toEqual([])
  })

  test('route -> registry: a mounted admin GET in neither list is reported', () => {
    const input = clean()
    expect(
      kinds({ ...input, mounted: [...input.mounted, { path: '/api/admin/gadgets', handlers: 1 }] })
    ).toEqual(['unclassified-route GET /api/admin/gadgets'])
  })

  test('registry -> route: an entry no mounted GET answers is reported', () => {
    const input = clean()
    expect(kinds({ ...input, mounted: input.mounted.slice(1) })).toEqual([
      'unmounted-entry GET /api/admin/widgets',
    ])
  })

  test('a renamed path parameter is reported both ways, with a hint naming the entry', () => {
    const input = clean()
    const findings = findParityFindings({
      ...input,
      mounted: [
        { path: '/api/admin/widgets/:widgetId', handlers: 1 },
        ...input.mounted.slice(0, 1),
        ...input.mounted.slice(2),
      ],
    })
    expect(findings.map((finding) => finding.kind).toSorted()).toEqual([
      'unclassified-route',
      'unmounted-entry',
    ])
    expect(findings[0]!.detail).toContain('`widgets.read`')
  })

  test('a registry path that also carries a hand-written GET handler is shadowed', () => {
    const input = clean()
    expect(
      kinds({
        ...input,
        mounted: [{ path: '/api/admin/widgets', handlers: 2 }, ...input.mounted.slice(1)],
      })
    ).toEqual(['shadowed-entry GET /api/admin/widgets'])
  })

  test('duplicated ids, paths and tool suffixes are each reported', () => {
    const input = clean()
    const twin = entry('widgets.list', '/api/admin/widgets', 'widgets_list')
    expect(
      kinds({
        ...input,
        registry: [...input.registry, twin],
        tools: [...input.tools, toolName('widgets_list')],
      })
    ).toEqual([
      'duplicate-entry widgets.list',
      'duplicate-entry /api/admin/widgets',
      'duplicate-entry widgets_list',
      'tool-drift probe_admin_widgets_list',
    ])
  })

  test('a non-GET or non-admin registry entry is malformed', () => {
    const input = clean()
    expect(
      kinds({
        ...input,
        registry: [...input.registry, entry('x', '/api/tables', 'x')],
        mounted: [...input.mounted],
        tools: [...input.tools, toolName('x')],
      })
    ).toContain('duplicate-entry /api/tables')
  })

  test('a path declared both a read and an action is reported', () => {
    const input = clean()
    expect(
      kinds({
        ...input,
        actions: [...input.actions, { path: '/api/admin/widgets', reason: 'x' }],
      })
    ).toEqual(['action-and-entry GET /api/admin/widgets'])
  })

  test('an action that is no longer mounted is stale — the classification does not outlive its route', () => {
    const input = clean()
    const mounted = input.mounted.filter((route) => !route.path.includes('oauth'))
    expect(kinds({ ...input, mounted, literals: [] })).toEqual([
      'stale-action GET /api/admin/oauth/:name/callback',
    ])
  })

  test('a mounted archive is classified, not an unclassified route', () => {
    const input = clean()
    expect(kinds({ ...input, archives: [] })).toEqual([
      'unclassified-route GET /api/admin/widgets.zip',
    ])
  })

  test('an archive that is no longer mounted is stale', () => {
    const input = clean()
    expect(kinds({ ...input, mounted: input.mounted.slice(0, 3) })).toEqual([
      'stale-archive GET /api/admin/widgets.zip',
    ])
  })

  test('an archive path that is also a read or an action, or declared twice, conflicts', () => {
    const input = clean()
    const archive = input.archives[0]!
    expect(
      kinds({
        ...input,
        archives: [
          archive,
          archive,
          { ...archive, path: '/api/admin/widgets' },
          { ...archive, path: '/api/admin/oauth/:name/callback' },
        ],
      })
    ).toEqual([
      'archive-conflict GET /api/admin/widgets',
      'archive-conflict GET /api/admin/oauth/:name/callback',
      'archive-conflict GET /api/admin/widgets.zip',
    ])
  })

  test('an archive equivalent that is no registry tool suffix is an orphan', () => {
    const input = clean()
    const findings = findParityFindings({
      ...input,
      archives: [{ ...input.archives[0]!, mcpEquivalent: ['widgets_list', 'gadgets_list'] }],
    })
    expect(findings.map((finding) => `${finding.kind} ${finding.subject}`)).toEqual([
      'orphan-archive GET /api/admin/widgets.zip',
    ])
    expect(findings[0]!.detail).toContain('`gadgets_list`')
  })

  test('an archive with no equivalent at all is an orphan', () => {
    const input = clean()
    expect(kinds({ ...input, archives: [{ ...input.archives[0]!, mcpEquivalent: [] }] })).toEqual([
      'orphan-archive GET /api/admin/widgets.zip',
    ])
  })

  test('tool drift is reported in both directions', () => {
    const input = clean()
    expect(kinds({ ...input, tools: ['probe_admin_widgets_list', 'probe_admin_orphan'] })).toEqual([
      'tool-drift probe_admin_widget_read',
      'tool-drift probe_admin_orphan',
    ])
  })

  test('a source GET literal the probe did not mount means the probe is short', () => {
    const input = clean()
    expect(
      kinds({ ...input, literals: [{ path: '/api/admin/gated', file: 'src/gated.ts' }] })
    ).toEqual(['unmounted-literal GET /api/admin/gated'])
  })
})

describe('formatFindings', () => {
  test('is empty on parity and names the registry file and the no-ignore-list rule on drift', () => {
    expect(formatFindings([])).toBe('')
    const input = clean()
    const report = formatFindings(
      findParityFindings({
        ...input,
        mounted: [...input.mounted, { path: '/api/admin/gadgets', handlers: 1 }],
      })
    )
    expect(report).toContain('Admin GET routes with no MCP read tool (1):')
    expect(report).toContain('GET /api/admin/gadgets')
    expect(report).toContain('src/application/use-cases/admin/admin-read-registry.ts')
    expect(report).toContain('There is no ignore list')
    expect(report).toContain('ADMIN_GET_ARCHIVES')
  })

  test('the orphan-archive finding has its own heading', () => {
    const input = clean()
    const report = formatFindings(
      findParityFindings({ ...input, archives: [{ ...input.archives[0]!, mcpEquivalent: [] }] })
    )
    expect(report).toContain('Archives whose content has no MCP read tool (1):')
  })
})

describe('toMountedGets', () => {
  test('keeps admin GETs only and counts the handlers on each path', () => {
    expect(
      toMountedGets([
        { method: 'ALL', path: '/api/admin/*' },
        { method: 'GET', path: '/api/admin/b' },
        { method: 'GET', path: '/api/admin/a' },
        { method: 'GET', path: '/api/admin/a' },
        { method: 'POST', path: '/api/admin/a' },
        { method: 'GET', path: '/api/tables' },
      ])
    ).toEqual([
      { path: '/api/admin/a', handlers: 2 },
      { path: '/api/admin/b', handlers: 1 },
    ])
  })
})

describe('parseProbeOutput', () => {
  test('reads the sentinel line among other output', () => {
    const payload = { mounted: [{ path: '/api/admin/a', handlers: 1 }], tools: ['t'] }
    expect(
      parseProbeOutput(`boot log\n${PROBE_SENTINEL}${JSON.stringify(payload)}\nmore\n`)
    ).toEqual(payload)
  })

  test('throws when the probe printed no payload — a broken instrument is not a clean tree', () => {
    expect(() => parseProbeOutput('nothing here\n')).toThrow('printed no')
  })
})

describe('scanAdminGetLiterals', () => {
  test('finds single-, double-, backtick- and multi-line literals, never other methods or prefixes', () => {
    const source = [
      ".get('/api/admin/a', h)",
      '.get("/api/admin/b/:id", h)',
      '.get(`/api/admin/c`, h)',
      '.get(\n    "/api/admin/d",\n    h\n  )',
      ".post('/api/admin/e', h)",
      ".get('/api/tables', h)",
      '.get(`/api/admin/${dynamic}`, h)',
    ].join('\n')
    expect(scanAdminGetLiterals(source)).toEqual([
      '/api/admin/a',
      '/api/admin/b/:id',
      '/api/admin/c',
      '/api/admin/d',
    ])
  })
})

describe('the real registry and action manifest', () => {
  test('every declared action is an admin path with a reason, and none is a registry read', () => {
    const reads = new Set(enumerateAdminReadOperations().map((summary) => summary.path))
    expect(ADMIN_GET_ACTIONS.length).toBeGreaterThan(0)
    for (const action of ADMIN_GET_ACTIONS) {
      expect(action.path.startsWith('/api/admin/')).toBe(true)
      expect(action.reason.trim().length).toBeGreaterThan(0)
      expect(reads.has(action.path)).toBe(false)
    }
  })

  test('every declared archive is an admin path with a reason and at least one equivalent', () => {
    const reads = new Set(enumerateAdminReadOperations().map((summary) => summary.path))
    const actions = new Set(ADMIN_GET_ACTIONS.map((action) => action.path))
    for (const archive of ADMIN_GET_ARCHIVES) {
      expect(archive.path.startsWith('/api/admin/')).toBe(true)
      expect(archive.reason.trim().length).toBeGreaterThan(0)
      expect(archive.mcpEquivalent.length).toBeGreaterThan(0)
      expect(reads.has(archive.path)).toBe(false)
      expect(actions.has(archive.path)).toBe(false)
    }
  })
})
