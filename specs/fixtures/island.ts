/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Page, TestInfo } from '@playwright/test'

/** How long an island gets to mount on its own before the helper brings it into its mount condition. */
const UNAIDED_MOUNT_MS = 1000

/** How often, in ms, an unmounted host is nudged again while the helper waits. */
const NUDGE_POLL_MS = 250

/**
 * Bring every host matching `selector` that has not mounted yet into its mount
 * condition, in the page. Runs as a `waitForFunction` predicate, so it is
 * re-applied on every poll until one matching host is ready.
 *
 * An island mounts when it can be seen or used (`island-mount-timing.ts`): a
 * display island far below the fold waits for an IntersectionObserver, the AI
 * chat waits for a first hover, focus, press, key or input inside its panel.
 * This does what a reader would: with `scroll`, a host still out of reach is
 * scrolled to (`block: 'nearest'`, so a host already on screen never moves the
 * page); then a synthetic `focusin` and `pointerover` land on it. Neither moves
 * the caret nor reaches React: a host not waiting ignores them, and a host
 * already mounted (`data-island-mounted`) is never touched.
 */
function nudgeUnmountedIslands(args: {
  readonly selector: string
  readonly scroll: boolean
}): boolean {
  const hosts = Array.from(document.querySelectorAll<HTMLElement>(args.selector))
  if (hosts.some((host) => host.hasAttribute('data-island-ready'))) return true
  hosts
    .filter((host) => host.dataset.islandMounted !== 'true')
    .forEach((host) => {
      if (args.scroll) host.scrollIntoView({ block: 'nearest' })
      host.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
      host.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))
    })
  return false
}

/**
 * Waits for an island to be mounted and interactive.
 *
 * `data-island-ready="true"` is set from an effect of `IslandReadySignal`
 * (`src/presentation/islands/runtime/island-ready-signal.tsx`), rendered beside
 * the component inside the same `<Suspense>`: it appears only once the lazy
 * chunk has loaded and the real component has committed, never while the
 * skeleton or the Suspense fallback is on screen.
 *
 * Since islands mount only when they can be seen or used, a below-the-fold display
 * island and a quiet AI chat never mount on their own after `goto`. So: an island
 * already ready returns at once (idempotent, nothing touched); one that mounts within
 * {@link UNAIDED_MOUNT_MS} is left alone; otherwise the matching hosts are scrolled into
 * reach and used ({@link nudgeUnmountedIslands}) until one is ready. A regression still
 * fails: an island that never mounts once seen and used times out here.
 *
 * @param page - Playwright page object
 * @param selector - CSS selector to scope which island to wait for (default: any island)
 */
export async function waitForIslandReady(page: Page, selector = '[data-island]'): Promise<void> {
  const ready = page.locator(`${selector}[data-island-ready]`).first()
  const unaided = await ready
    .waitFor({ state: 'attached', timeout: UNAIDED_MOUNT_MS })
    .then(() => true)
    .catch(() => false)
  if (unaided) return
  await page.waitForFunction(
    nudgeUnmountedIslands,
    { selector, scroll: true },
    { polling: NUDGE_POLL_MS }
  )
}

/** An island host that had not finished mounting when it was read. */
export interface PendingIsland {
  /** The host's `data-island` value. */
  readonly name: string
  /** `not-mounted`: no `data-island-mounted`; `mounted-not-ready`: mounted, no `data-island-ready`. */
  readonly state: 'not-mounted' | 'mounted-not-ready'
  /** Whether any part of the host intersected the viewport when read. */
  readonly inViewport: boolean
}

/**
 * Every island host on the page that is not ready yet, read in ONE evaluate.
 *
 * A diagnostic, not a wait: it never nudges, scrolls or polls. Raced against
 * `timeoutMs` so a page stuck in a long task cannot hold up the teardown that
 * calls it; a timeout or a failed evaluate rejects, and the caller decides.
 */
export async function pendingIslands(
  page: Page,
  timeoutMs = 2000
): Promise<readonly PendingIsland[]> {
  const read = page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-island]'))
      .filter((host) => !host.hasAttribute('data-island-ready'))
      .map((host) => {
        const box = host.getBoundingClientRect()
        return {
          name: host.dataset.island ?? '',
          state: host.hasAttribute('data-island-mounted')
            ? ('mounted-not-ready' as const)
            : ('not-mounted' as const),
          inViewport:
            box.bottom > 0 &&
            box.right > 0 &&
            box.top < window.innerHeight &&
            box.left < window.innerWidth,
        }
      })
  )
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`pendingIslands: no answer within ${timeoutMs}ms`)),
      timeoutMs
    )
  })
  return Promise.race([read, timeout]).finally(() => clearTimeout(timer))
}

/**
 * One line per pending island, or `undefined` when none is pending. Pure, so
 * the wording is unit-tested without a browser.
 */
export function describePendingIslands(list: readonly PendingIsland[]): string | undefined {
  if (list.length === 0) return undefined
  return list
    .map(
      (island) =>
        `${island.name || '(unnamed)'}: ${island.state}, ${island.inViewport ? 'in viewport' : 'outside viewport'}`
    )
    .join('; ')
}

/**
 * Record the islands still pending as an `unmounted-islands` annotation on the
 * test, so a failure that is really "the island never mounted" (a below-the-fold
 * host nobody scrolled to, a chat nobody touched) says so in the report instead
 * of surfacing as a locator timeout. Adds nothing when every island is ready.
 */
export async function annotatePendingIslands(page: Page, testInfo: TestInfo): Promise<void> {
  const description = describePendingIslands(await pendingIslands(page))
  if (description === undefined) return
  testInfo.annotations.push({ type: 'unmounted-islands', description })
}
