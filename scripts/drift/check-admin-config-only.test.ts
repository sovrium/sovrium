/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { auditAdminConfigOnly, sourceFileAt } from './check-admin-config-only'
import type { SourceFile } from './check-admin-config-only'

/**
 * A guard whose failure path is never exercised is a comment. Every case below
 * feeds the predicate a VIOLATING input; the passing cases exist to pin that the
 * violating ones fail for the STATED reason rather than incidentally, and that
 * the two exclusions an AST buys over a grep are real.
 *
 * The console's import direction is held by the `admin-config` element type in
 * `eslint/boundaries.config.ts`, and is pinned in both directions by `eslint/boundaries.config.test.ts` — a type
 * import of `@/domain/models/app` passes, the same specifier by value does not.
 */

const src = (source: string): { readonly srcFiles: readonly SourceFile[] } => ({
  srcFiles: [sourceFileAt('src/application/use-cases/admin/thing.ts', source)],
})

const audit = (input: { readonly srcFiles?: readonly SourceFile[] }) =>
  auditAdminConfigOnly({ srcFiles: input.srcFiles ?? [] })

// =============================================================================
// A — the retired console builders
// =============================================================================

describe('assertion A — retired console builders under src/', () => {
  test('flags `wrapInShell` used as an identifier', () => {
    const { findings } = audit(src('export const r = () => wrapInShell(body)\n'))
    expect(findings).toHaveLength(1)
    expect(findings[0]?.assertion).toBe('A')
    expect(findings[0]?.detail).toContain('wrapInShell')
    expect(findings[0]?.line).toBe(1)
  })

  test('flags `buildDashboardSurfaceApp` in an import clause', () => {
    const { findings } = audit(src("import { buildDashboardSurfaceApp } from './x'\n"))
    expect(findings).toHaveLength(1)
    expect(findings[0]?.detail).toContain('buildDashboardSurfaceApp')
  })

  test('flags a file that sits under the retired directory, whatever it contains', () => {
    const { findings } = audit({
      srcFiles: [
        sourceFileAt(
          'src/application/use-cases/admin/dashboard-surfaces/gdpr-surface.ts',
          'export const x = 1\n'
        ),
      ],
    })
    expect(findings).toHaveLength(1)
    expect(findings[0]?.detail).toContain('retired console-builder path')
  })

  test('flags an IMPORT of the retired path — a string literal the identifier walk cannot see', () => {
    const { findings } = audit(
      src("import { x } from '@/application/use-cases/admin/dashboard-surfaces/gdpr-surface'\n")
    )
    expect(findings).toHaveLength(1)
    expect(findings[0]?.detail).toContain('imports from the retired console-builder path')
  })

  test('flags `admin-dashboard-routes` as a module basename', () => {
    const { findings } = audit({
      srcFiles: [
        sourceFileAt(
          'src/infrastructure/server/route-setup/admin-dashboard-routes.ts',
          'export const x = 1\n'
        ),
      ],
    })
    expect(findings).toHaveLength(1)
  })

  test('does NOT flag the LIVE `dashboard-surface-routes.ts` one character away from it', () => {
    // `admin/dashboard-surface-routes` vs `admin-dashboard-routes` — slash
    // against hyphen is the whole difference, and the live module is imported by
    // the mount for `parseRecordsGridRoute`. Widening either fragment breaks this.
    const { findings } = audit({
      srcFiles: [
        sourceFileAt(
          'src/application/use-cases/admin/dashboard-surface-routes.ts',
          'export const parseRecordsGridRoute = () => undefined\n'
        ),
      ],
    })
    expect(findings).toHaveLength(0)
  })

  test('flags the half-migration scaffolding, which implies a builder still serves a page', () => {
    const { findings } = audit(
      src(
        'export const PRESET_SERVED_CONSOLE_PAGES = new Set<string>()\n' +
          'export const DATA_PAGE_BUILDERS = {}\n' +
          'export const parseDataRoute = () => undefined\n'
      )
    )
    expect(findings).toHaveLength(3)
    expect(findings.map((f) => f.line)).toEqual([1, 2, 3])
  })

  test('flags a file under the retired `data-surface-resolver` path', () => {
    const { findings } = audit({
      srcFiles: [
        sourceFileAt(
          'src/application/use-cases/admin/data-surface-resolver.ts',
          'export const x = 1\n'
        ),
      ],
    })
    expect(findings).toHaveLength(1)
    expect(findings[0]?.detail).toContain('retired console-builder path')
  })

  test('reports EVERY use, not just the first — a partial report understates the resurrection', () => {
    const { findings } = audit(
      src(
        'const a = wrapInShell(x)\nconst b = wrapInShell(y)\nconst c = buildDashboardSurfaceApp()\n'
      )
    )
    expect(findings).toHaveLength(3)
    expect(findings.map((f) => f.line)).toEqual([1, 2, 3])
  })
})

describe('assertion A — the two exclusions an AST buys over a grep', () => {
  /**
   * `src/infrastructure/css/generated-css-assets.generated.ts` holds the Tailwind
   * candidate corpus as one string literal, and that corpus harvests identifiers out of
   * the tree it scans — comments included — so a retired name keeps an entry there for as
   * long as any comment still names it, however correctly.
   *
   * The count moves with every such comment, so a grep-based gate would have to
   * tolerate a threshold that moves when someone edits an unrelated comment —
   * and any threshold above zero is one a real resurrection fits under.
   */
  test('does NOT flag a retired name inside a string literal', () => {
    const { findings } = audit(
      src("export const C = 'wrapFlatFieldsBody\\nwrapInShell\\nbuildDashboardSurfaceApp'\n")
    )
    expect(findings).toHaveLength(0)
  })

  test('does NOT flag a retired name inside a comment — prose about a deletion', () => {
    const { findings } = audit(
      src(
        '/**\n * Extracted from `dashboard-surfaces/`, now gone; the old\n * `wrapInShell` is why this sits here.\n */\nexport const x = 1\n'
      )
    )
    expect(findings).toHaveLength(0)
  })

  test('does NOT flag a name that merely CONTAINS a retired one', () => {
    const { findings } = audit(src('export const y = wrapInShellLegacyAdapter()\n'))
    expect(findings).toHaveLength(0)
  })
})

// =============================================================================
// Counters the floors read
// =============================================================================

describe('the counters the anti-vacuity floors read', () => {
  test('counts lines read, so an empty reader cannot report a clean corpus', () => {
    const { srcLines } = audit(src('a\nb\nc\n'))
    expect(srcLines).toBe(4) // trailing newline yields a final empty segment
  })

  test('an empty corpus yields zero findings AND zero counters — the shape a floor catches', () => {
    const result = audit({})
    expect(result.findings).toHaveLength(0)
    expect(result.srcLines).toBe(0)
  })
})
