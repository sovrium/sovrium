/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { test } from '@/specs/fixtures/config-reload'
import type { AppEncoded } from '@/domain/models/app'

/**
 * Harness self-test for `startReloadableServer`.
 *
 * Source: specs/fixtures/config-reload.ts
 *
 * Not a product spec: it proves that `reloadSchema` returns only once the new
 * config SERVES (the next page read shows it, with no polling in the spec), and
 * that `expectReloadRefused` passes only when the save was refused with the
 * named message while the previous config kept serving. The refused config
 * carries a visible change too, so a fixture that wrongly accepted it would
 * show "Version three" and fail the last step rather than pass it.
 */

const appShowing = (heading: string, path: string = '/'): AppEncoded =>
  ({
    name: 'reload-self-test',
    pages: [
      { name: 'Home', path, components: [{ type: 'text', element: 'h1', content: heading }] },
    ],
  }) as unknown as AppEncoded

test.describe('Harness self-test: a server reloaded from its config file', () => {
  test(
    'HARNESS-CONFIG-RELOAD-REGRESSION: an accepted save serves at once and a refused one keeps the previous config',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({ startReloadableServer, request }) => {
      const server = await startReloadableServer(appShowing('Version one'), {
        databaseEngine: 'sqlite',
        useStorage: false,
      })
      const heading = async (): Promise<string> => (await request.get(`${server.url}/`)).text()

      await test.step('the file-loaded config serves', async () => {
        expect(await heading()).toContain('Version one')
      })

      const firstHash = server.configHash()

      await test.step('reloadSchema returns once the new config serves', async () => {
        const applied = await server.reloadSchema(appShowing('Version two'))
        expect(applied.configHash).not.toBe(firstHash)
        expect(server.configHash()).toBe(applied.configHash)
        const page = await request.get(`${server.url}/`)
        expect(page.headers()['x-sovrium-config']).toBe(applied.configHash)
        expect(await page.text()).toContain('Version two')
      })

      await test.step('expectReloadRefused passes on a refusal and the previous config serves', async () => {
        const refused = await server.expectReloadRefused(
          appShowing('Version three', 'no-leading-slash'),
          'Path must start with /'
        )
        expect(['kept', 'rolled-back']).toContain(refused.outcome)
        const body = await heading()
        expect(body).toContain('Version two')
        expect(body).not.toContain('Version three')
      })

      await test.step('expectReloadRefused fails when the message does not match', async () => {
        const mismatch = await server
          .expectReloadRefused(
            appShowing('Version four', 'also-no-slash'),
            'a sentence nobody prints'
          )
          .then(
            () => 'passed',
            (error: unknown) => (error instanceof Error ? error.message : String(error))
          )
        expect(mismatch).toContain('not with a sentence nobody prints')
      })

      await test.step('a save after a refusal is applied again', async () => {
        await server.reloadSchema(appShowing('Version five'))
        expect(await heading()).toContain('Version five')
      })
    }
  )
})
