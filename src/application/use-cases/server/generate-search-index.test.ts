/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { StaticSiteGenerator } from '@/application/ports/services/static-site-generator'
import { generateSearchIndex } from '@/application/use-cases/server/generate-search-index'
import { tokenizeForSearch } from '@/domain/kernel/matching/search-tokens'
import { StaticOutputWriterLive } from '@/infrastructure/filesystem/static-output-writer-live'

/**
 * Index and query must tokenize alike, or a word that is on the page silently
 * stops matching. The browser matcher looks the query up with
 * `tokenizeForSearch`; this pins that the indexer emits exactly those tokens
 * for the same words, through the real HTML extraction. The rest of the
 * indexer (ranking, the runtime, the island) is `specs/pages/public-search/`'s.
 */

/** Only `readPageSearchRuntime` is reached by the indexer. */
const ssgStub = StaticSiteGenerator.of({
  generate: () => Effect.die('not reached'),
  readPageSearchRuntime: Effect.succeed('/* runtime */'),
  copyDirectory: () => Effect.die('not reached'),
})

const PAGE = (title: string, body: string): string =>
  `<!DOCTYPE html><html><head><title>${title}</title></head><body><nav>Home</nav><main data-sovrium-search-body="">${body}</main></body></html>`

describe('generateSearchIndex — tokens agree with the query tokenizer', () => {
  test('every token of a query naming words on a page leads to that page', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sovrium-search-index-'))
    try {
      await writeFile(join(dir, 'index.html'), PAGE('Welcome', '<p>Our bakery opens daily.</p>'))
      await mkdir(join(dir, 'about'))
      await writeFile(
        join(dir, 'about', 'index.html'),
        PAGE(
          'About the Kitchen',
          '<p>The kitchen serves seasonal MENUS, fair-trade coffee &amp; pastries.</p>'
        )
      )

      await Effect.runPromise(
        generateSearchIndex({
          inputDir: dir,
          outputDir: dir,
          publicPagePaths: ['/', '/about'],
        }).pipe(
          Effect.provideService(StaticSiteGenerator, ssgStub),
          Effect.provide(StaticOutputWriterLive)
        )
      )
      const index = JSON.parse(
        await readFile(join(dir, 'sovrium-search', 'index.json'), 'utf-8')
      ) as { readonly tokens: Readonly<Record<string, readonly { readonly url: string }[]>> }

      const query = 'The KITCHEN menus: Fair-Trade Coffee and pastries'
      const queryTokens = tokenizeForSearch(query)
      expect(queryTokens).toEqual(['kitchen', 'menus', 'fair', 'trade', 'coffee', 'pastries'])
      for (const token of queryTokens) {
        expect(index.tokens[token]?.map((posting) => posting.url)).toContain('/about')
      }
      // A stopword the query drops is not in the index either.
      expect(index.tokens['the']).toBeUndefined()
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
