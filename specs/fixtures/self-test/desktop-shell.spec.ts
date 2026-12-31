/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@/specs/fixtures'
import { test } from '@/specs/fixtures/desktop-shell'

/**
 * Harness self-test for the desktop shell's UI harness (`desktopShell`).
 *
 * Source: specs/fixtures/desktop-shell.ts
 *
 * Its page side is the harness directory of the desktop shell's front end.
 *
 * Not a product spec: it proves the harness gives a spec what it promises (ADR-092 A2).
 * Each clause guards one way the harness could pass while proving nothing:
 *
 * - the engine's `MessagesView` renders the fixture transcript INSIDE the shell's
 *   build: compiled from `src/` (the bundle's source map names the engine file,
 *   not a copy under `desktop/`), with its React, under the window's CSP;
 * - it is styled by the shell's Tailwind entry from the generated tokens: a
 *   user bubble paints the shell's `--primary`, so an unscanned recipe or a
 *   missing theme map (both of which render unstyled, silently) fails here;
 * - the IPC mock answers the shell's own `index.html` from the fixture and
 *   records every call, and an unanswered command rejects rather than resolving
 *   to an empty value a view could render as "nothing".
 *
 * One regression test and no `@spec`, like the other harness self-tests here.
 */

const IDLE_SHELL = {
  responses: {
    shell_snapshot: { state: { kind: 'idle' }, project: null, engine: null },
    settings_read: {
      activeProject: null,
      recents: [],
      port: null,
      openInBrowser: false,
      checkUpdates: true,
    },
    bundle_pending: null,
  },
}

test.describe('Harness self-test: the desktop shell front end, IPC mocked', () => {
  test(
    "HARNESS-DESKTOP-SHELL-REGRESSION: the engine's MessagesView renders in the shell build from engine source, styled by the shell's tokens, and the shell's own page runs on mocked IPC",
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({ desktopShell, page }) => {
      await test.step('the engine transcript renders every fixture turn in the shell harness', async () => {
        await desktopShell.open({ page: 'messages-view' })
        const log = page.getByRole('log', { name: 'Conversation' })
        await expect(log).toBeVisible()
        await expect(log.getByTestId('message-0')).toContainText(
          'Add a table for my customers, with a name and an email.'
        )
        await expect(log.getByTestId('message-1')).toContainText(
          'Done: the customers table has a name and an email field.'
        )
        await expect(log.getByTestId('message-1')).toContainText('add_table')
        await expect(log.getByTestId('message-2')).toContainText('Make the email required.')
        expect(desktopShell.pageErrors()).toEqual([])
      })

      await test.step('the component was compiled from the engine tree, not copied', async () => {
        // The page's static closure: its entry and every chunk the entry
        // preloads. A multi-page build moves shared modules (React first) into
        // chunks of their own, so the entry's map alone no longer holds them.
        const chunks = await page
          .locator(
            'script[type="module"][src*="/assets/harness-"], link[rel="modulepreload"][href^="/assets/"]'
          )
          .evaluateAll((elements) =>
            elements.map((element) => element.getAttribute('src') ?? element.getAttribute('href'))
          )
        expect(chunks.some((chunk) => chunk?.includes('/assets/harness-'))).toBe(true)
        const sources = (
          await Promise.all(
            chunks.map(async (chunk) => {
              const response = await page.request.get(`${desktopShell.origin}${chunk}.map`)
              // The bundler's own runtime chunk carries no source map; it holds
              // no module either. Every other status is a broken build.
              if (response.status() === 404 && chunk?.includes('/rolldown-runtime-')) return []
              expect(response.status(), `${chunk}.map`).toBe(200)
              const map = (await response.json()) as { readonly sources: readonly string[] }
              return map.sources
            })
          )
        ).flat()
        const engine = sources.filter((source) =>
          source.endsWith('src/presentation/islands/ai-chat-island/messages-view.tsx')
        )
        expect(engine).toHaveLength(1)
        expect(engine[0]).not.toContain('desktop/')
        // ONE React, shipped with the page, from the shell's own node_modules:
        // a copy from the engine's would be a second React (hooks break without
        // an error) and a package desktop/package.json does not attribute.
        for (const name of ['react', 'react-dom']) {
          const copies = sources.filter((source) => source.includes(`/node_modules/${name}/`))
          expect(copies.length, `${name} in the page's static chunks`).toBeGreaterThan(0)
          expect(
            copies.filter((source) => !source.includes(`/desktop/node_modules/${name}/`)),
            `${name} resolved outside desktop/node_modules`
          ).toEqual([])
        }
      })

      await test.step("the bubble paints the shell's generated --primary", async () => {
        const bubble = page.getByTestId('message-0').locator('[data-slot="bubble-content"]')
        const [paint, primary] = await bubble.evaluate((element) => {
          const probe = document.createElement('div')
          probe.style.backgroundColor = 'var(--primary)'
          document.body.append(probe)
          const expected = getComputedStyle(probe).backgroundColor
          probe.remove()
          return [getComputedStyle(element).backgroundColor, expected] as const
        })
        expect(primary).not.toBe('rgba(0, 0, 0, 0)')
        expect(paint).toBe(primary)
      })

      await test.step("the shell's own page runs on the fixture and records its calls", async () => {
        await desktopShell.open('shell', IDLE_SHELL)
        await expect(page.locator('#shell')).not.toBeEmpty()
        await expect
          .poll(async () => (await desktopShell.ipcCalls()).map((call) => call.cmd), {
            message: `page errors: ${desktopShell.pageErrors().join(' | ')}`,
          })
          .toContain('shell_snapshot')
        const rejection = await page.evaluate(async () => {
          const internals = (
            window as unknown as {
              readonly __TAURI_INTERNALS__: {
                readonly invoke: (cmd: string) => Promise<unknown>
              }
            }
          ).__TAURI_INTERNALS__
          return internals.invoke('no_such_command').then(
            () => 'resolved',
            (error: unknown) => String(error)
          )
        })
        expect(rejection).toContain('no answer for IPC command "no_such_command"')
      })
    }
  )
})
