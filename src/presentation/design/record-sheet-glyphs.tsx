/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ReactElement, ReactNode } from 'react'

/**
 * The lucide glyphs a record sheet's header row draws — `chevron-left` for
 * Previous, `chevron-right` for Next and `ellipsis` for More actions — as
 * inline SVG on lucide's 24-unit grid at stroke 2, like the cross of its Close
 * (`overlay-close-glyph.tsx`). Kept apart from the controls' shared glyphs so
 * only the record sheet's island carries them. The button around each sizes
 * it (`[&_svg]:size-4`) and names it; the glyph is hidden from assistive
 * technology.
 */
function SheetGlyph({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

/** lucide `chevron-left`: Previous. */
export function ChevronLeftGlyph(): ReactElement {
  return (
    <SheetGlyph>
      <path d="m15 18-6-6 6-6" />
    </SheetGlyph>
  )
}

/** lucide `chevron-right`: Next. */
export function ChevronRightGlyph(): ReactElement {
  return (
    <SheetGlyph>
      <path d="m9 18 6-6-6-6" />
    </SheetGlyph>
  )
}

/** lucide `ellipsis`: More actions. */
export function EllipsisGlyph(): ReactElement {
  return (
    <SheetGlyph>
      <circle
        cx="12"
        cy="12"
        r="1"
      />
      <circle
        cx="19"
        cy="12"
        r="1"
      />
      <circle
        cx="5"
        cy="12"
        r="1"
      />
    </SheetGlyph>
  )
}
