/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DOM, WINDOW, byTestId, expect, reachChat, test } from '@/specs/fixtures/desktop-bundle'
import { startFakeLlmServer } from '@/specs/fixtures/fake-llm-server'
import type { DesktopApp, NativeGeometry, NativeRect } from '@/specs/fixtures/desktop-bundle'

/**
 * The real desktop app's panel, hidden to its rail and brought back, at each
 * window size Sovrium supports
 *
 * Source: docs/user-stories/as-business-owner/desktop/journeys/find-my-way.md
 * US: US-DESKTOP-JOURNEYS-FIND-MY-WAY
 *
 * `@desktop-bundle` tier: the BUILT app, its real windows, engine and builder;
 * the AI is the fake local model. The layout is read from the native side
 * (`geometry`, logical pixels) and from inside the panel's own view, because
 * the two can disagree: a view may keep the rail's width inside a window that
 * has laid it out again.
 *
 * The window is asked for each size, and the assertions read the size macOS
 * actually gave (a large request may be clamped to the screen).
 */

/** The smallest window Sovrium allows, the size it opens at, a large screen. */
const SMALLEST = { width: 720, height: 520 } as const
const OPENS_AT = { width: 1100, height: 760 } as const
const LARGE = { width: 1600, height: 1000 } as const

/** One pixel of rounding between the native layout and the view's own CSS width. */
const PX = 1

const rail = `${byTestId('panel-rail')} ${byTestId('tab-chat')}`

/** The panel and the pane side by side: the pane starts where the panel ends and fills the rest. */
function expectSideBySide(layout: NativeGeometry): { panel: NativeRect; pane: NativeRect } {
  const { panel, pane } = layout
  expect(panel, 'the window has a panel').not.toBeNull()
  expect(pane, 'the window has an app pane').not.toBeNull()
  if (panel === null || pane === null) throw new Error('unreachable')
  expect(Math.abs(pane.x - (panel.x + panel.width))).toBeLessThanOrEqual(PX)
  expect(Math.abs(pane.x + pane.width - layout.window.width)).toBeLessThanOrEqual(PX)
  return { panel, pane }
}

/** The panel's view and its content are as wide as the native panel. */
async function expectPanelContentWidth(app: DesktopApp, width: number): Promise<void> {
  const inner = await app.eval<number>(WINDOW.main, 'return window.innerWidth')
  expect(Math.abs(inner - width)).toBeLessThanOrEqual(PX)
  const content = await app.eval<number>(WINDOW.main, DOM.width(byTestId('panel')))
  expect(Math.abs(content - width)).toBeLessThanOrEqual(PX)
}

/** At one window size: hide the panel to its rail, bring it back, and check the layout each time. */
async function expectRailRoundTrip(
  app: DesktopApp,
  size: { readonly width: number; readonly height: number }
): Promise<void> {
  await app.resize(WINDOW.main, size.width, size.height)
  await app.waitFor(WINDOW.main, DOM.has(byTestId('panel-hide')))
  const open = expectSideBySide(await app.geometry(WINDOW.main))
  await expectPanelContentWidth(app, open.panel.width)

  await app.waitFor(WINDOW.main, DOM.click(byTestId('panel-hide')))
  await app.waitFor(WINDOW.main, DOM.has(rail))
  const hidden = expectSideBySide(await app.geometry(WINDOW.main))
  expect(hidden.panel.width).toBeLessThan(open.panel.width)

  await app.waitFor(WINDOW.main, DOM.click(rail))
  await app.waitFor(WINDOW.main, DOM.has(byTestId('panel-hide')))
  const back = expectSideBySide(await app.geometry(WINDOW.main))
  expect(back.panel.width).toBe(open.panel.width)
  await expectPanelContentWidth(app, back.panel.width)
}

test.describe(
  'US-DESKTOP-JOURNEYS-FIND-MY-WAY: the panel and the app, in the real window',
  { tag: '@desktop-bundle' },
  () => {
    test(
      'APP-DESKTOP-JOURNEYS-FIND-MY-WAY-006: should bring the panel back at its width, never over the app, at each window size',
      { tag: ['@spec', '@domain:desktop'] },
      async ({ desktopBundle }) => {
        const llm = await startFakeLlmServer({ script: [], ollama: { installed: [] } })
        try {
          // GIVEN: the real app open on its panel, with the app beside it
          const app = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
          await reachChat(app)

          // WHEN: at the size it opens at, the person hides the panel and brings it back
          // THEN: the panel comes back at its width and the app starts where the panel ends
          await expectRailRoundTrip(app, OPENS_AT)

          // WHEN: the same in the smallest window Sovrium allows
          // THEN: the same layout holds
          await expectRailRoundTrip(app, SMALLEST)

          // WHEN: the same on a large screen
          // THEN: the same layout holds
          await expectRailRoundTrip(app, LARGE)
        } finally {
          await llm.close()
        }
      }
    )

    test(
      'APP-DESKTOP-JOURNEYS-FIND-MY-WAY-BUNDLE-REGRESSION: the panel and the app stay side by side in the real window',
      { tag: ['@regression', '@domain:desktop'] },
      async ({ desktopBundle }) => {
        const llm = await startFakeLlmServer({ script: [], ollama: { installed: [] } })
        try {
          const app = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl })
          await reachChat(app)

          await test.step('APP-DESKTOP-JOURNEYS-FIND-MY-WAY-006: rail and back at each window size', async () => {
            await expectRailRoundTrip(app, OPENS_AT)
            await expectRailRoundTrip(app, SMALLEST)
            await expectRailRoundTrip(app, LARGE)
          })
        } finally {
          await llm.close()
        }
      }
    )
  }
)
