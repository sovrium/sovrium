/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Console messages the capture itself causes, and therefore never judges.
 *
 * The harness pins the browser's clock (`context.clock`) and seeds storage with
 * init scripts, which Playwright injects into EVERY frame. The Templates page
 * previews a template in a `srcdoc` frame sandboxed without `allow-scripts`, so
 * Chromium refuses those injected scripts there and logs "Blocked script
 * execution in 'about:srcdoc'…" as an error. That is the sandbox doing its job
 * against the harness, not the page failing: a page's own script in that frame
 * is blocked the same way, and the preview is designed to run none.
 */

const SRCDOC_BLOCKED = "Blocked script execution in 'about:srcdoc'"

/**
 * Whether a console error is the harness's own injected script refused by a
 * sandboxed srcdoc frame. Read off the text alone: Chromium may attribute the
 * message to the parent page, and the text already names `about:srcdoc`.
 */
export const isHarnessConsoleNoise = (text: string): boolean => text.startsWith(SRCDOC_BLOCKED)
