/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ReactElement } from 'react'

/**
 * The word an icon-only control is named by, drawn beside its icon only when
 * the app's ladder sizes its controls (`design.density.controls: scaled`).
 * Hidden otherwise, so a page whose controls stay fixed shows the icon alone;
 * the control keeps its own accessible name, which starts with this word.
 */
export function ScaledWord({ word }: { readonly word: string }): ReactElement {
  return (
    <span
      data-scaled-word=""
      aria-hidden="true"
      className="hidden"
    >
      {word}
    </span>
  )
}
