/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One part of the per-island mount-cost ceilings: the islands that are one shadcn/Base UI primitive each: menus, overlays, toggles, pickers and the lazy primitive chunks.
 *
 * Data only. The contract every row follows (the formula, why the values are
 * arrays, how a row is raised or lowered, the trailing reading) is the header of
 * `island-mount-ceilings.ts`, which merges the parts into `ISLAND_MOUNT_CEILINGS`
 * and refuses a key two parts both declare. A new island goes in the part its
 * surface belongs to.
 */
export const PRIMITIVE_ISLAND_CEILINGS: Readonly<Record<string, readonly number[]>> = {
  'menu-island': [253_000], // 219,561
  // Base UI's ContextMenu, over the same menu machinery as `menu-island`.
  'context-menu-island': [243_000], // 210,876
  'select-island': [264_000], // 242,957
  'nav-menu-island': [176_000], // 152,186
  'menubar-island': [234_000], // 214,466
  // What a menu row runs when picked (toast, automation press, fetch, hidden import and print
  // buttons): an import() root the dropdown, context and menu-bar islands load on the first row
  // a reader picks, never in a mount or the eager closure.
  'menu-item-actions': [19_100], // 18,571
  // The auth client a menu's sign-out row loads when picked: an import() root of the lazy menu
  // row runner.
  'auth-client': [37_200], // 33,997
  'drawer-island': [138_000], // 126,231
  // shadcn's bottom drawer (ADR-045): Base UI's Drawer over the dialog machinery the dialog
  // island already reaches. What it has above `dialog-island` is Drawer's own gesture layer
  // (viewport snap points, swipe dismissal, virtual-keyboard tracking), not a stray import.
  'bottom-drawer-island': [166_000], // 150,089
  'dialog-island': [161_208], // 159,827
  'popover-island': [143_000], // 125,554
  'tooltip-island': [118_000], // 102,459
  'hover-card-island': [114_000], // 99,785
  'slider-island': [84_000], // 74,537
  'tabs-island': [105_209], // 105,000
  'radio-island': [88_000], // 81,811
  'accordion-island': [73_000], // 69,193
  'switch-island': [63_000], // 59,157
  'checkbox-island': [64_000], // 60,747
  // The author `className` goes through `resolveClasses`, so a conflicting utility replaces the
  // recipe's instead of both surviving and CSS source order picking the winner. That brings in
  // tailwind-merge, which `switch-island` and `checkbox-island` already pay, and which is shared
  // with them on one page.
  'toggle-group-island': [80_000], // 73,687
  'scroll-area-island': [37_000], // 28,404
  // The author `className` is merged through `resolveClasses`, as in `toggle-group-island`.
  'toggle-island': [58_000], // 55,445
  // Draws its month through the shared react-day-picker calendar
  // (`islands/parts/day-picker.tsx`, shadcn's Calendar), so the library and the date-fns
  // functions it calls ride in this closure. Lazy-only.
  'date-picker-island': [96_000], // 85,553
  // The same react-day-picker calendar in range mode, close to the single-date picker, which is
  // the whole case for sharing it.
  'date-range-picker-island': [99_000], // 87,347
  'number-input-island': [17_000], // 9,225
  // The list of allowed times under a time field, drawn without Base UI's Popover, which would
  // take it from 3 chunks to 32. The chunk count of 3 is the sharp guard on that choice; this
  // row bounds its own code.
  'time-picker-island': [12_000], // 3,538
  // One cmdk island (`islands/command/command-island.tsx`, primitives in
  // `islands/parts/command-primitives.tsx`). The built-in palette's host is deferred until the
  // first ⌘K, so a page pays none of this until a reader opens it. cmdk's unused Radix dialog is
  // dropped by `cmdk-dialog-stub-plugin.ts`.
  'command-island': [154_000], // 133,492
  // The hydrated collapsible: an inert anchor wiring the server-drawn trigger to its region.
  'collapsible-island': [9000], // 769
  // The conversation scroll frame's enhancement (places the server-drawn frame's scroll, follows
  // new turns).
  'message-scroller-island': [10_000], // 7,209
  // One box per character through `islands/parts/otp-primitives.tsx` over input-otp.
  'input-otp-island': [20_000], // 11,510
  // react-resizable-panels via `islands/parts/resizable-primitives.tsx`; only Group, Panel and
  // Separator are imported.
  'resizable-island': [63_410], // 57,906
  'stepper-island': [3300], // 2,599
  // Library chunks behind an `import()` root. `carousel-primitives` carries shadcn's carousel
  // over Embla for the gallery island; `message-scroller-primitives` is the library and nothing
  // else, held ~10% over its size, so the only legitimate growth is a version bump.
  'carousel-primitives': [32_000], // 22,994
  'message-scroller-primitives': [20_300], // 18,441
}
