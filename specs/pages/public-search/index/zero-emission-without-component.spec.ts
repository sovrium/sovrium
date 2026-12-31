/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'

/**
 * E2E Tests for Public-pages Search — Zero emission without component
 *
 * Source: docs/user-stories/as-developer/pages/public-search/index.md
 *         src/domain/models/app/pages/has-page-search.ts
 * User Story: US-PAGES-PUBLIC-SEARCH-003
 *
 * Activation gate: feature self-activates when the schema contains a
 * page-scoped `search-input` component. Absent one, no index is emitted.
 *
 * ─── THE GATE IS SCOPE-KEYED, AND THAT NEEDS ITS OWN CRITERION ─────────────
 *
 * `-001` asserts the gate is closed when there is NO search component at all.
 * That is the easy half, and on its own it is satisfied by a gate keyed on the
 * TYPE NAME, while `search-input` has two roles. Only one of them reads an index. A box that
 * `publishes` its query on a channel narrows the data components subscribed to it and touches no
 * index at all, so a type-keyed gate would make every such filter box in the corpus build a search
 * index at boot — a static render of the whole site, per app, for nothing. `-002` below is the
 * assertion that separates the two.
 */

const schemaWithoutPageSearch = {
  name: 'test-app',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      components: [{ type: 'text', element: 'h1', content: 'No search here' }],
    },
    {
      id: 'about',
      name: 'about',
      path: '/about',
      components: [{ type: 'text', element: 'p', content: 'Also no search.' }],
    },
  ],
}

/**
 * The same page, once per role. Only `scope: page` should make the build emit an
 * index; a box that `publishes` on a channel reads none.
 *
 * The input is addressed by `props.id`, NOT by a top-level `id`. `search-input`
 * has no top-level `id` field — `sovrium validate` refuses one. Both roles are
 * built from this one factory so the two configs cannot drift into disagreeing
 * on anything but the role key.
 */
const appWithSearchScoped = (role: 'page' | 'publishes') => ({
  ...schemaWithoutPageSearch,
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      components: [
        {
          type: 'search-input',
          ...(role === 'page'
            ? { scope: 'page' as const }
            : { publishes: { bindTo: 'filter', param: 'q' } }),
          props: { id: 'filter' },
          placeholder: 'Filter',
        },
        { type: 'text', element: 'h1', content: 'Filter the list below' },
      ],
    },
  ],
})

test.describe('US-PAGES-PUBLIC-SEARCH-003: Zero emission without component', () => {
  test(
    'APP-PUBLIC-SEARCH-NOOP-001: build produces NO sovrium-search/ directory when activation gate is false',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema with NO page-scoped `search-input` component anywhere
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(schemaWithoutPageSearch)

      // THEN: the sovrium-search directory does not exist
      const indexPath = join(outputDir, 'sovrium-search', 'index.json')
      await expect(stat(indexPath)).rejects.toThrow()

      const dirPath = join(outputDir, 'sovrium-search')
      await expect(stat(dirPath)).rejects.toThrow()
    }
  )

  test(
    'APP-PUBLIC-SEARCH-NOOP-002: build produces NO sovrium-search/ directory for a `search-input` that publishes on a channel',
    { tag: ['@spec', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema that DOES declare a `search-input` — but one that
      // publishes its query on a channel rather than searching the site
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(appWithSearchScoped('publishes'))

      // THEN: nothing is emitted. The component IS present, so this cannot pass
      // for the reason `-001` passes; only the role separates the two.
      await expect(stat(join(outputDir, 'sovrium-search'))).rejects.toThrow()
      await expect(stat(join(outputDir, 'sovrium-search', 'index.json'))).rejects.toThrow()

      // AND — THE POSITIVE CONTROL: the SAME page with the SAME component at
      // `scope: 'page'` does emit the index.
      //
      // Without it the assertion above is satisfied by a build that emits no
      // index under any config — a broken indexer, a broken fixture, a renamed
      // output directory — and would report success at exactly the moment the
      // measurement stopped working. One field differs between the two configs,
      // so a difference in outcome can only be that field.
      const pageScopedOutputDir = await generateStaticSite(appWithSearchScoped('page'))

      // `stat` throws if the file is absent, and a real index is not empty — a
      // zero-byte file would mean the indexer created the path and wrote
      // nothing, which is not the control this needs.
      const indexStat = await stat(join(pageScopedOutputDir, 'sovrium-search', 'index.json'))
      expect(indexStat.size).toBeGreaterThan(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-PUBLIC-SEARCH-NOOP-REGRESSION: activation gate suppresses all sovrium-search/ output',
    { tag: ['@regression', '@domain:pages'] },
    async ({ generateStaticSite }) => {
      // GIVEN: a schema with NO page-scoped `search-input` component anywhere in the tree
      // WHEN: sovrium build runs
      const outputDir = await generateStaticSite(schemaWithoutPageSearch)

      await test.step('APP-PUBLIC-SEARCH-NOOP-001: the sovrium-search directory does not exist', async () => {
        await expect(stat(join(outputDir, 'sovrium-search'))).rejects.toThrow()
      })

      await test.step('APP-PUBLIC-SEARCH-NOOP-001: no index.json file is emitted', async () => {
        await expect(stat(join(outputDir, 'sovrium-search', 'index.json'))).rejects.toThrow()
      })

      await test.step('APP-PUBLIC-SEARCH-NOOP-001: no runtime.js file is emitted', async () => {
        await expect(stat(join(outputDir, 'sovrium-search', 'runtime.js'))).rejects.toThrow()
      })

      await test.step('APP-PUBLIC-SEARCH-NOOP-002: a search-input publishing on a channel emits nothing, while a page-scoped one does', async () => {
        const subscriberDir = await generateStaticSite(appWithSearchScoped('publishes'))
        await expect(stat(join(subscriberDir, 'sovrium-search'))).rejects.toThrow()

        // The control that stops the line above passing on a build that emits
        // no index at all. Both configs come from the one factory, so the role
        // key is provably the only thing that differs between them.
        const pageScopedDir = await generateStaticSite(appWithSearchScoped('page'))
        const indexStat = await stat(join(pageScopedDir, 'sovrium-search', 'index.json'))
        expect(indexStat.size).toBeGreaterThan(0)
      })
    }
  )
})
