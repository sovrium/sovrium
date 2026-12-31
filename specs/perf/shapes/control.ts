/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shape `control`: one page saying hello, no table, no island.
 *
 * Every timing of the other shapes is read beside this one, measured in the
 * same run on the same machine: a slow page and a slow minute look the same
 * in isolation, and only the control tells them apart.
 */

export const controlApp = {
  name: 'perf-control',
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Hello', description: 'Hello world' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'Hello world' }],
    },
  ],
}
