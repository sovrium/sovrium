/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { FocusEvent } from 'react'

/**
 * The formatting toolbar's behaviour, loaded on a comment box's first focus
 * (the toolbar is the server's): the box focused, or the one focused inside a
 * form (a guest's).
 */
export const loadFormatting = (event: FocusEvent<HTMLElement>): void => {
  const box = event.target
  if (box instanceof HTMLTextAreaElement) {
    void import('./comment-formatting').then((formatting) => formatting.attach(box))
  }
}
