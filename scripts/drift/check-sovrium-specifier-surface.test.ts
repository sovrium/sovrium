/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { auditSovriumSpecifierSurface, parseExportedNames } from './check-sovrium-specifier-surface'

/**
 * A guard whose failure path is never exercised is a comment. Every case below feeds
 * the predicate a VIOLATING input; the passing cases exist only to pin that the
 * violating ones fail for the stated reason and not incidentally.
 */

/** Stand-in for the shipped `declare module 'sovrium'` block. */
const DECLARATION = `declare module 'sovrium' {
export type AppConfig = { readonly name: string }
export type PageConfig = { readonly path: string }
export interface CodeContext { readonly inputData: Record<string, unknown> }
}`

const file = (source: string) => [{ path: 'specs/cli/fixtures/x/app.ts', source }]

describe('parseExportedNames', () => {
  test('picks up type, interface and their names only', () => {
    expect(parseExportedNames(DECLARATION)).toEqual(['AppConfig', 'CodeContext', 'PageConfig'])
  })

  test('returns empty for a stub declaration — this is what the floor guards', () => {
    expect(parseExportedNames(`declare module 'sovrium' {}`)).toEqual([])
  })
})

describe('auditSovriumSpecifierSurface — violations', () => {
  test('rejects a VALUE import: it type-checks and then dies at boot', () => {
    const { violations } = auditSovriumSpecifierSurface(
      file(`import { defineConfig } from 'sovrium'\n`),
      DECLARATION
    )
    expect(violations).toHaveLength(1)
    expect(violations[0]?.detail).toContain('value import')
    expect(violations[0]?.line).toBe(1)
  })

  test('rejects a type import naming something the declaration does not export', () => {
    // The real regression: AgentConfig resolved in-repo and TS2305'd everywhere else.
    const { violations } = auditSovriumSpecifierSurface(
      file(`import type { AgentConfig } from 'sovrium'\n`),
      DECLARATION
    )
    expect(violations).toHaveLength(1)
    expect(violations[0]?.detail).toContain("imports 'AgentConfig'")
  })

  test('reports each unknown name in a multi-name clause, not just the first', () => {
    const { violations } = auditSovriumSpecifierSurface(
      file(`import type { AppConfig, AgentConfig, ActionTemplate } from 'sovrium'\n`),
      DECLARATION
    )
    expect(violations.map((v) => v.detail.match(/imports '(\w+)'/)?.[1])).toEqual([
      'AgentConfig',
      'ActionTemplate',
    ])
  })

  test('checks the ORIGINAL name of a renamed import, not the local alias', () => {
    const { violations } = auditSovriumSpecifierSurface(
      file(`import type { AgentConfig as A } from 'sovrium'\n`),
      DECLARATION
    )
    expect(violations).toHaveLength(1)
    expect(violations[0]?.detail).toContain("imports 'AgentConfig'")
  })

  test('reports the correct line number for an import below other code', () => {
    const { violations } = auditSovriumSpecifierSurface(
      file(`// one\n// two\nimport { start } from 'sovrium'\n`),
      DECLARATION
    )
    expect(violations[0]?.line).toBe(3)
  })
})

describe('auditSovriumSpecifierSurface — accepted', () => {
  test('accepts type-only imports of shipped names', () => {
    const { violations, importSites } = auditSovriumSpecifierSurface(
      file(`import type { AppConfig, PageConfig } from 'sovrium'\n`),
      DECLARATION
    )
    expect(violations).toEqual([])
    expect(importSites).toBe(1)
  })

  test('accepts a multi-line clause', () => {
    const { violations, importSites } = auditSovriumSpecifierSurface(
      file(`import type {\n  AppConfig,\n  CodeContext,\n} from 'sovrium'\n`),
      DECLARATION
    )
    expect(violations).toEqual([])
    expect(importSites).toBe(1)
  })

  test('ignores the word "import" inside prose', () => {
    // Unanchored, the lazy clause would start at "import" in this comment and run to
    // the real specifier below, reporting a type import as a value import.
    const source = `// Type-only import (no value import of the types): the binary\n// leaves bare specifiers unresolved.\nimport type { AppConfig } from 'sovrium'\n`
    const { violations, importSites } = auditSovriumSpecifierSurface(file(source), DECLARATION)
    expect(violations).toEqual([])
    expect(importSites).toBe(1)
  })

  test('does not span an earlier import of a different package', () => {
    const source = `import { Glob } from 'bun'\nimport type { AppConfig } from 'sovrium'\n`
    const { violations, importSites } = auditSovriumSpecifierSurface(file(source), DECLARATION)
    expect(violations).toEqual([])
    expect(importSites).toBe(1)
  })

  test('ignores imports of other packages whose name merely contains sovrium', () => {
    const { importSites } = auditSovriumSpecifierSurface(
      file(`import type { X } from 'sovrium-extras'\n`),
      DECLARATION
    )
    expect(importSites).toBe(0)
  })
})
