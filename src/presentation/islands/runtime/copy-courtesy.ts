/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a copy started from `element` is refused: it sits in the export
 * courtesy frame the server draws around a component whose reader is outside
 * its table's export audience (`export-courtesy-frame.tsx`). A refused copy
 * reveals the frame's notice, the status drawn right after it.
 */
export const copyRefusedAt = (element: Element | null | undefined): boolean => {
  const frame = element?.closest('[data-copy-off]')
  frame?.nextElementSibling?.removeAttribute('hidden')
  return frame !== null && frame !== undefined
}
