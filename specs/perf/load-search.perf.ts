/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { loadShape } from './_load-run'

/**
 * Load shape `load-search`: word search through a full-text field, a rare
 * word, a text scan on a table with no full-text field (a hit and a miss), and
 * the command search, each asked twice (the second answer may come from
 * memory). Report-only.
 */
loadShape('load-search', {}, async ({ fixtures, api, measure }) => {
  await fixtures.createAuthenticatedAdmin()
  for (const [scenario, url] of [
    ['search-fts-word', '/api/tables/projects/records?limit=25&q=audit'],
    ['search-fts-rare', '/api/tables/projects/records?limit=25&q=Quartz'],
    ['search-text-scan', '/api/tables/requests/records?limit=25&q=Tundra'],
    ['search-text-scan-miss', '/api/tables/requests/records?limit=25&q=zzzz'],
    ['command-search', '/api/command-search?q=Summit'],
  ] as const) {
    await measure(scenario, () => api.get(url), '-first')
    await measure(scenario, () => api.get(url), '-repeat')
  }
})
