/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The lazy-only libraries `Island Payload Budget`
 * (`scripts/drift/check-island-payload-budget.ts`) holds off the eager closure.
 * Data only, on the `island-mount-ceilings.ts` model: the check owns the closure
 * walk, the eager assertion and the dead-marker assertion; this module owns the
 * committed list. A dependency adoption adds its row here in the same commit as
 * its first consumer, or the dead-marker assertion throws.
 */

/**
 * Libraries that must NEVER appear in the eager closure. Each is heavy enough
 * that shipping it universally is a regression on its own, and each already has
 * a working `import()` boundary in `src/presentation/islands/` today.
 *
 * `markers` are strings that survive minification (package paths kept in
 * comments/specifiers, or emitted CSS class prefixes) — and EVERY entry here was
 * verified to actually appear in the built output. That check is not optional
 * bookkeeping: a marker the bundler minifies away makes its entry silently
 * vacuous, an assertion that reads as protection and can never fire. That
 * is why `Lezer` (via `@lezer`), `Shiki` (via `shiki`) and a bare `dnd-kit`
 * package path are not markers: none of them survives. A library that leaves
 * the dependency tree takes its row with it: a marker over a library nothing
 * imports any more matches nothing, and the check refuses it as dead.
 *
 * `assertMarkersAreLive` in the check re-proves this on every run, so the list
 * cannot rot back into decoration.
 */
export const LAZY_ONLY_LIBRARIES: readonly {
  readonly name: string
  readonly markers: readonly string[]
}[] = [
  { name: 'CodeMirror', markers: ['@codemirror', 'cm-content', 'cm-editor'] },
  { name: 'Tiptap / ProseMirror', markers: ['tiptap', 'ProseMirror'] },
  { name: 'FullCalendar', markers: ['fullcalendar', 'fc-daygrid', 'fc-timegrid'] },
  { name: '@dnd-kit', markers: ['DndContext'] },
  // cmdk carries @radix-ui/react-dialog transitively;
  // the Radix marker rides on its row so a Radix module on the eager path fails.
  {
    name: 'cmdk (+ @radix-ui transitive)',
    markers: ['cmdk-input', 'cmdk-list', 'radix.slottable'],
  },
  { name: 'recharts', markers: ['recharts-wrapper', 'recharts-surface'] },
  {
    name: 'react-day-picker',
    markers: ['data-broadcast-calendar', 'data-animated-weekdays'],
  },
  // date-fns rides in react-day-picker's chunk; its format() error text survives.
  { name: 'date-fns', markers: ['Invalid time value'] },
  { name: 'Embla', markers: ['slidesInView', 'slideFocusStart'] },
  { name: 'input-otp', markers: ['data-input-otp-container', 'input-otp-style'] },
  {
    name: 'react-resizable-panels',
    markers: ['data-resize-preview', 'data-separator-overlay'],
  },
  // @shadcn/react is lazy per primitive: one row per adopted subpath.
  {
    name: '@shadcn/react message-scroller',
    markers: ['data-message-scroller-spacer', 'anchored-to-message'],
  },
  // The sheet island's virtualiser (ADR-063 D1): a memo key and a scroll-end probe of virtual-core.
  { name: '@tanstack/react-virtual', markers: ['getVirtualIndexes', 'onscrollend'] },
]
