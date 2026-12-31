/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Adapted from shadcn/ui sidebar-07 team-switcher (https://ui.shadcn.com), registry commit a3ba5d44947e53034ac124f728e20b3b5b20e53f.
 * Copyright (c) 2023 shadcn. MIT License: licenses/MIT-shadcn-ui.txt
 */

/**
 * The organisation switcher: a `size="lg"` sidebar menu button holding a tile,
 * a name over a quiet line, and the chevrons. It fills its place, up
 * to 300px; a sidebar folded to icons keeps the tile.
 */
const FACE =
  'flex h-12 w-full max-w-75 items-center gap-2 overflow-hidden rounded-md p-2 text-left text-sm group-data-[collapsible=icon]/sidebar:size-8! group-data-[collapsible=icon]/sidebar:p-0!'

const PRESSABLE =
  'ring-sidebar-ring outline-hidden transition-[width,height,padding] hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 aria-expanded:bg-sidebar-accent aria-expanded:text-sidebar-accent-foreground'

/** The switcher as a name and nothing to press. */
export const computeOrganizationNameClasses = (): string => FACE

/** The switcher's button. */
export const computeOrganizationSwitcherButtonClasses = (): string => `${FACE} ${PRESSABLE}`

const TILE = 'flex shrink-0 items-center justify-center font-medium'

const TILE_KINDS = {
  /** The organisation she works in, on the button. */
  current: 'size-8 rounded-lg bg-primary text-sm text-primary-foreground',
  /** She works in none: an empty place. */
  none: 'size-8 rounded-lg border border-dashed text-muted-foreground',
  /** One line of the menu. */
  line: 'size-6 rounded-md border text-xs',
}

/** The square beside a name: its initials, or a building where there is no name. */
export const computeOrganizationTileClasses = (kind: keyof typeof TILE_KINDS): string =>
  `${TILE} ${TILE_KINDS[kind]}`

/** The two lines beside a tile. */
export const computeOrganizationLinesClasses = (): string =>
  'grid min-w-0 flex-1 text-left leading-tight'

export const computeOrganizationTitleClasses = (): string => 'truncate font-medium'

export const computeOrganizationDetailClasses = (): string =>
  'truncate text-xs text-muted-foreground'

/** Its menu: as wide as the button, never under 256px. */
export const computeOrganizationMenuClasses = (): string => 'w-(--anchor-width) min-w-64'

/** The organisations in it: a long list scrolls, the line after it stays in view. */
export const computeOrganizationEntriesClasses = (): string => 'relative max-h-75 overflow-y-auto'

/** A line of the menu, tall enough for a finger where the pointer is one. */
export const computeOrganizationMenuLineClasses = (): string => 'gap-2 pointer-coarse:min-h-11'
