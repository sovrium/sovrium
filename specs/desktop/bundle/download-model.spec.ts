/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { DOM, WINDOW, byTestId, expect, test } from '@/specs/fixtures/desktop-bundle'
import { startFakeLlmServer } from '@/specs/fixtures/fake-llm-server'
import type { DesktopApp } from '@/specs/fixtures/desktop-bundle'
import type { FakeLlmTurn } from '@/specs/fixtures/fake-llm-server'

/**
 * The local model's download, stopped and carried on, in the real app
 *
 * Source: docs/user-stories/as-business-owner/desktop/download-model.md
 * US: US-DESKTOP-DOWNLOAD-MODEL
 *
 * `@desktop-bundle` tier: the BUILT app, its real windows, engine and builder;
 * Ollama is the fake daemon, its pull paced so it can be stopped half-way, and
 * resumable: a second pull of the same model continues from the bytes already
 * received.
 */

/** The model the step proposes for a computer of 16 GB. */
const MODEL = 'ministral-3:8b'

/** The first request, answered by the model once it is ready. */
const ANSWER = 'Hello, I am ready to help you build your app.'

const SCRIPT: ReadonlyArray<FakeLlmTurn> = [{ kind: 'text', content: ANSWER }]

/** How far the step says the download has gone, in percent, once it shows one. */
const shownPercent = (app: DesktopApp, atLeast: number): Promise<number> =>
  app.waitFor<number>(
    WINDOW.main,
    `const bar = document.querySelector('[data-testid="model-progress"] [role="progressbar"]');` +
      ` const now = bar ? Number(bar.getAttribute('aria-valuenow')) : NaN;` +
      ` return now >= ${atLeast} ? now : null`,
    5 * 60_000
  )

test.describe('US-DESKTOP-DOWNLOAD-MODEL: the download, in the real app', () => {
  // The model the step proposes follows the computer's memory: each launch reports 16 GB
  // (`memoryGb`), so the step proposes `ministral-3:8b`, the model whose paced pull is scripted.
  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-014: should end ready a download the person stops, quits, opens again and continues, the first request answered by that model',
    { tag: ['@spec', '@domain:desktop'] },
    async ({ desktopBundle }) => {
      const pull = {
        kind: 'success' as const,
        totalBytes: 5e9,
        steps: 20,
        chunkDelayMs: 500,
        resumable: true,
      }
      const ollama = { installed: [], pulls: { [MODEL]: pull } }
      const llm = await startFakeLlmServer({ script: SCRIPT, ollama })
      try {
        // GIVEN: the real app on a first launch, the proposed model downloading
        const first = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl, memoryGb: 16 })
        await first.waitFor(WINDOW.main, DOM.has(byTestId('welcome')), 120_000)
        await first.waitFor(
          WINDOW.main,
          DOM.click('[data-testid="welcome-door"][data-door="describe"]')
        )
        await first.waitFor(WINDOW.main, DOM.click(byTestId('ai-choice-local')))
        await first.waitFor(WINDOW.main, DOM.click(`${byTestId('model-proposal')} button`))
        await shownPercent(first, 20)

        // WHEN: the person stops it, then quits
        await first.waitFor(WINDOW.main, DOM.click(byTestId('model-cancel')))
        const stoppedAt = await shownPercent(first, 1)
        await first.quit()

        // AND: opens Sovrium again and chooses the model again
        const again = await desktopBundle.launch({
          ollamaUrl: llm.ollamaUrl,
          home: first.home,
          memoryGb: 16,
        })
        await again.waitFor(
          WINDOW.main,
          `const b = document.querySelector('[data-testid="model-proposal"] button'); if (!b) return false; b.click(); return true`,
          120_000
        )

        // THEN: the download carries on from where it stopped, not from zero
        expect(await shownPercent(again, 1)).toBeGreaterThanOrEqual(stoppedAt)
        // AND: it ends ready
        await again.waitFor(
          WINDOW.main,
          DOM.has('[data-testid="model-progress"][data-phase="ready"]'),
          5 * 60_000
        )
        // AND: the first request is answered by that model
        await again.waitFor(
          WINDOW.main,
          DOM.has(`${byTestId('chat-input')}:not([disabled])`),
          120_000
        )
        await again.waitFor(WINDOW.main, DOM.type(byTestId('chat-input'), 'Hello'))
        await again.waitFor(WINDOW.main, DOM.click(byTestId('chat-send')))
        const said = await again.waitFor<string>(
          WINDOW.main,
          `const t = document.body.innerText; return t.includes(${JSON.stringify(ANSWER)}) ? t : null`,
          120_000
        )
        expect(said).toContain(ANSWER)
        expect(llm.installedModels().map((model) => model.name)).toContain(MODEL)
      } finally {
        await llm.close()
      }
    }
  )

  test(
    'APP-DESKTOP-DOWNLOAD-MODEL-BUNDLE-REGRESSION: the download, stopped and carried on, in the real app',
    { tag: ['@regression', '@domain:desktop'] },
    async ({ desktopBundle }) => {
      const llm = await startFakeLlmServer({ script: SCRIPT, ollama: { installed: [] } })
      try {
        await test.step('APP-DESKTOP-DOWNLOAD-MODEL-014: the download ends ready and answers', async () => {
          const app = await desktopBundle.launch({ ollamaUrl: llm.ollamaUrl, memoryGb: 16 })
          await app.waitFor(WINDOW.main, DOM.has(byTestId('welcome')), 120_000)
          await app.waitFor(
            WINDOW.main,
            DOM.click('[data-testid="welcome-door"][data-door="describe"]')
          )
          await app.waitFor(WINDOW.main, DOM.click(byTestId('ai-choice-local')))
          await app.waitFor(WINDOW.main, DOM.click(`${byTestId('model-proposal')} button`))
          await app.waitFor(
            WINDOW.main,
            DOM.has('[data-testid="model-progress"][data-phase="ready"]'),
            5 * 60_000
          )
          expect(llm.installedModels().map((model) => model.name)).toContain(MODEL)
        })
      } finally {
        await llm.close()
      }
    }
  )
})
