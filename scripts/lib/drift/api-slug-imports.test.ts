/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { API_TIERS } from '../../../eslint/layout'
import { API_ROOT, apiSlugOf, readApiSlugImports } from './api-slug-imports'

describe('apiSlugOf', () => {
  test('a file inside a slug directory yields the slug', () => {
    expect(apiSlugOf(`${API_ROOT}/tables/routes.ts`)).toBe('tables')
    expect(apiSlugOf(`${API_ROOT}/tables/comment/handlers.ts`)).toBe('tables')
  })

  test('a file at the api ROOT belongs to no slug', () => {
    // `compose-api-routes.ts` imports every slug's `routes.ts` by design. Read
    // as a slug it would produce one phantom edge per slug, permanently.
    expect(apiSlugOf(`${API_ROOT}/compose-api-routes.ts`)).toBeUndefined()
    expect(apiSlugOf(`${API_ROOT}/client.ts`)).toBeUndefined()
  })

  test('a path outside the tree yields nothing', () => {
    expect(apiSlugOf('src/presentation/islands/client.ts')).toBeUndefined()
    expect(apiSlugOf('src/infrastructure/server/server.ts')).toBeUndefined()
  })
})

describe('readApiSlugImports, against the real tree', () => {
  const imports = readApiSlugImports()

  test('it reads something — an empty read certifies an empty tree', () => {
    // The census reports zero undeclared edges over a corpus it never opened,
    // so the read is asserted here as well as floored in the gate.
    expect(imports.length).toBeGreaterThan(0)
  })

  test('a tier is never an endpoint of an edge, in either direction', () => {
    // `runtime`, `middleware` and `openapi` are reachable from every slug —
    // that is what makes them tiers rather than slugs. If one showed up here,
    // every slug that uses a shared helper would read as a cross-slug edge.
    const tiers = new Set<string>(API_TIERS)
    for (const entry of imports) {
      expect(tiers.has(entry.from)).toBe(false)
      expect(tiers.has(entry.to)).toBe(false)
    }
  })

  test('no edge points a slug at itself', () => {
    for (const entry of imports) expect(entry.from).not.toBe(entry.to)
  })

  test('a multi-line import is read — the regex this replaced was not', () => {
    // The first cut of this measurement used a regex that disallowed newlines
    // inside the import clause, so it lost every `import {\n a,\n b,\n} from`
    // and missed `admin -> connections` entirely while looking plausible.
    // `connection-action-routes.ts` is exactly that shape.
    expect(imports.some((entry) => entry.from === 'admin' && entry.to === 'connections')).toBe(true)
  })
})
