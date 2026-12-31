/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ReactElement, ReactNode } from 'react'

/**
 * The drawn player's marks, lucide's paths drawn inline: the player is a lazy
 * chunk of its own, and six marks cost less than the icon set's runtime. Every
 * mark is hidden from assistive technology; its button carries the name.
 */
function Glyph({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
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

/** lucide `play`. */
export const PlayGlyph = (): ReactElement => (
  <Glyph>
    <polygon points="6 3 20 12 6 21 6 3" />
  </Glyph>
)

/** lucide `pause`. */
export const PauseGlyph = (): ReactElement => (
  <Glyph>
    <rect
      x="14"
      y="4"
      width="4"
      height="16"
      rx="1"
    />
    <rect
      x="6"
      y="4"
      width="4"
      height="16"
      rx="1"
    />
  </Glyph>
)

/** lucide `volume-2` while the sound plays, `volume-x` once it is muted. */
export const VolumeGlyph = ({ muted }: { readonly muted: boolean }): ReactElement => (
  <Glyph>
    <path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z" />
    {muted ? (
      <path d="M22 9l-6 6M16 9l6 6" />
    ) : (
      <path d="M16 9a5 5 0 0 1 0 6M19.364 18.364a9 9 0 0 0 0-12.728" />
    )}
  </Glyph>
)

/** lucide `captions`. */
export const CaptionsGlyph = (): ReactElement => (
  <Glyph>
    <rect
      width="18"
      height="14"
      x="3"
      y="5"
      rx="2"
      ry="2"
    />
    <path d="M7 15h4M15 15h2M7 11h2M13 11h4" />
  </Glyph>
)

/** lucide `maximize` to enter full screen, `minimize` to leave it. */
export const FullScreenGlyph = ({ shown }: { readonly shown: boolean }): ReactElement => (
  <Glyph>
    <path
      d={
        shown
          ? 'M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3'
          : 'M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3'
      }
    />
  </Glyph>
)
