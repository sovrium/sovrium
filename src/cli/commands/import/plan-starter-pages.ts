/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium import --pages` — a starter page per imported table, judged against
 * the pages the app already holds.
 *
 * A starter page is a convenience, never worth refusing a migration over: when
 * the config or the migrated pages already answer its path, or hold a page of
 * its name, the existing page is kept and the starter page is skipped, with an
 * `unmapped` note naming the path. A page identical to the one the import
 * would write is a re-run of the same import, and is neither added nor noted.
 */

import {
  resolvedStarterPage,
  starterPageFor,
  type StarterShell,
} from '@/domain/models/import/starter-page-service'
import { listOf, withoutId } from './plan-merge'
import type { ImportReport } from '@/domain/models/import/import-report'
import type { ConfigEntry, MappedTable } from '@/domain/models/import/table-mapper-service'

type Json = Readonly<Record<string, unknown>>

/** The run's additions, as far as starter pages touch them. */
interface Additions {
  readonly tables: readonly ConfigEntry[]
  readonly pages: readonly ConfigEntry[]
}

/** What the starter pages add, and how the report tells it. */
export interface StarterPagesPart {
  readonly pages: readonly ConfigEntry[]
  readonly unmapped: ImportReport['unmapped']
  readonly starterPages: NonNullable<ImportReport['starterPages']>
}

/** What a table's starter page is judged against. */
export interface StarterPagesContext {
  /** The pages the config already holds. */
  readonly existingPages: readonly Json[]
  /** The pages the same run migrates from a page export. */
  readonly migratedPages: readonly Json[]
  /** The shell partial the app's table pages share, which each starter page then includes. */
  readonly shell?: StarterShell
}

const skipped = (table: string, path: string): ImportReport['unmapped'][number] => ({
  domain: 'tables',
  source: `${table} page (${path})`,
  kind: 'page',
  reason: `A page already answers ${path}, so the starter page for ${table} was not written.`,
  fallback: 'kept the existing page',
})

/** Plan one starter page per imported table. */
export const planStarterPages = (
  tables: readonly MappedTable[],
  context: StarterPagesContext
): StarterPagesPart => {
  const held = [...context.existingPages, ...context.migratedPages]
  return tables.reduce<StarterPagesPart>(
    (part, table) => {
      const page = starterPageFor(table, { shell: context.shell })
      const path = String(page['path'])
      const taken = held.find(
        (existing) => existing['path'] === path || existing['name'] === page['name']
      )
      if (taken === undefined) {
        return {
          ...part,
          pages: [...part.pages, page],
          starterPages: [...part.starterPages, { table: table.name, path }],
        }
      }
      return withoutId(taken) === withoutId(resolvedStarterPage(page, context.shell))
        ? part
        : { ...part, unmapped: [...part.unmapped, skipped(table.name, path)] }
    },
    { pages: [], unmapped: [], starterPages: [] }
  )
}

/**
 * The starter pages of a run: none, and no report key, unless it asked for
 * `--pages`. `migrated` are the pages the same run migrates; `extend` adds the
 * starter pages to the run's additions and leaves every table's access as the
 * config gives it: an import never widens a table's read.
 */
export const starterPagesOf = (
  input: { readonly pages?: boolean; readonly parsed: unknown; readonly pagesShell?: StarterShell },
  tables: readonly MappedTable[],
  migrated: readonly Json[]
): StarterPagesPart & {
  readonly section: Pick<ImportReport, 'starterPages'>
  readonly extend: <A extends Additions>(additions: A) => A
  /** The additions as a loaded config holds them: each starter page's shell resolved, to validate. */
  readonly resolve: <A extends Additions>(additions: A) => A
} => {
  const shell = input.pagesShell
  const part = planStarterPages(input.pages === true ? tables : [], {
    existingPages: listOf(input.parsed, 'pages'),
    migratedPages: migrated,
    ...(shell === undefined ? {} : { shell }),
  })
  return {
    ...part,
    section: input.pages === true ? { starterPages: part.starterPages } : {},
    extend: (additions) => ({
      ...additions,
      pages: [...additions.pages, ...part.pages],
    }),
    resolve: (additions) =>
      shell === undefined
        ? additions
        : {
            ...additions,
            pages: additions.pages.map((page) =>
              part.pages.includes(page) ? resolvedStarterPage(page, shell) : page
            ),
          },
  }
}
