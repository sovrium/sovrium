/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `--explore` on one booted host: every static console page, as each explore
 * role, written as `behaviour/<page-slug>.json` into the console group's run
 * folder (one file per page, one entry per role). Resumable: a page whose file
 * already holds the role is skipped without `--force`.
 *
 * Plain async; `host-capture.ts` bridges it with `Effect.tryPromise`.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { printJournal, printJournalWarning } from '@/infrastructure/logging/cli-output'
import { kebabSegment } from '../capture-file-names'
import { requestCountsLine } from './action-signals'
import { consoleRouteItems, readConsolePages, readConsoleStrings } from './console-sources'
import { coverageOf, declaredOf } from './declared-actions'
import { explorePage, type ExploreContext } from './explore'
import { hasEntry, requestsByTypeOf, withRole, type PageBehaviour } from './explore-record'
import { globToRegExp } from './matrix'
import { CONSOLE_STORIES, consoleGroupOf } from './shot-paths'
import type { StorageState } from '../browser-context'
import type { Browser } from '@playwright/test'

/** Pages a signed-in operator cannot stay on (they redirect away). */
const SIGNED_OUT_PAGES = new Set(['/login', '/forgot-password', '/reset-password'])

export interface ExploreHostInput {
  readonly browser: Browser
  readonly baseUrl: string
  readonly mount: string
  readonly clock: string
  readonly host: string
  readonly dataset: string
  readonly runId: string
  readonly repoRoot: string
  readonly force: boolean
  readonly allowDestructive: boolean
  readonly roles: readonly string[]
  /** The role's CURRENT jar (it changes when a session is renewed). */
  readonly session: (role: string) => StorageState | undefined
  /** Re-sign the role when an explored control ended its session; answers whether it did. */
  readonly renew: (role: string) => Promise<boolean>
  /** Page-path globs to keep; absent = every static page. */
  readonly pages?: readonly string[]
}

export const pageFileOf = (page: string): string => `behaviour/${kebabSegment(page) || 'home'}.json`

/** Explore every static console page as every role; answer the run folders written. */
export const exploreHost = async (input: ExploreHostInput): Promise<readonly string[]> => {
  const pages = await readConsolePages()
  const strings = await readConsoleStrings()
  const declared = declaredOf(pages)
  const folders = new Set<string>()
  for (const role of input.roles) {
    const chrome = new Set<string>()
    for (const { path } of consoleRouteItems(pages)) {
      if (SIGNED_OUT_PAGES.has(path)) continue
      if (input.pages !== undefined && !input.pages.some((g) => globToRegExp(g).test(path)))
        continue
      const folder = `${CONSOLE_STORIES}/${consoleGroupOf(path)}/reviews/${input.runId}`
      const folderAbs = join(input.repoRoot, folder)
      const file = join(folderAbs, pageFileOf(path))
      const existing = existsSync(file)
        ? (JSON.parse(readFileSync(file, 'utf8')) as PageBehaviour)
        : undefined
      folders.add(folder)
      const scope = { role, host: input.host, dataset: input.dataset }
      if (!input.force && existing !== undefined && hasEntry(existing, scope)) continue
      const ctx: ExploreContext = {
        browser: input.browser,
        baseUrl: input.baseUrl,
        mount: input.mount,
        clock: input.clock,
        role,
        host: input.host,
        dataset: input.dataset,
        session: () => input.session(role),
        renew: () => input.renew(role),
        allowDestructive: input.allowDestructive,
        runFolderAbs: folderAbs,
      }
      // A page that cannot even be opened costs that page, never the host: it is
      // reported, left unwritten, and retried by the next run.
      const result = await explorePage(ctx, path, chrome).catch((error: unknown) => {
        printJournalWarning(
          'behaviour',
          `explore ${path} as ${role}: not recorded — ${(error instanceof Error ? error.message : String(error)).split('\n')[0] ?? ''}`
        )
        return undefined
      })
      if (result === undefined) continue
      const coverage = coverageOf(
        declared.byPage.get(path) ?? [],
        result.census,
        strings,
        input.mount
      )
      const page = withRole(
        existing ?? { page: path, host: input.host, dataset: input.dataset, roles: [] },
        {
          role,
          host: input.host,
          dataset: input.dataset,
          items: result.items,
          forms: result.forms,
          coverage,
        }
      )
      mkdirSync(join(folderAbs, 'behaviour'), { recursive: true })
      writeFileSync(file, `${JSON.stringify(page, null, 2)}\n`)
      const counts = requestsByTypeOf(result.items)
      printJournal(
        'behaviour',
        `explore ${path} as ${role} on ${input.host} (${input.dataset}): ${String(result.items.length)} item(s), ${String(result.forms.length)} form run(s)` +
          (counts === undefined ? '' : `, requests ${requestCountsLine(counts)}`)
      )
    }
  }
  return [...folders]
}
