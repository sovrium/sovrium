/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A day's "+N more" and the list it opens, delivered with FullCalendar's own
 * stylesheet by the calendar island (`calendar-stylesheet.ts`), so a page
 * with no calendar compiles none of it.
 *
 * A month cell's popover (FullCalendar's, drawn at the end of the page and
 * marked by its `data-date`) is the week list's surface: the `popover` role,
 * a hairline, a medium radius and shadow, never the grid showing through. The
 * island holds it inside the window below where it opens
 * (`calendar-popover-heading.tsx`); its events scroll in a 15rem area under
 * its heading.
 *
 * A time grid's own "+N more" under a day's date is at least 24px each way
 * (WCAG 2.5.8) and never wider than its header cell; on a phone it shows its
 * count alone, its name keeping the words and the day.
 */
export const DAY_MORE_CSS = `.fc-popover[data-date] {
      overflow: hidden;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-md);
      background-color: var(--color-popover);
      color: var(--color-popover-foreground);
      box-shadow:
        0 4px 6px -1px rgb(0 0 0 / 0.1),
        0 2px 4px -2px rgb(0 0 0 / 0.1);
    }

    .fc-popover[data-date] > div:has(> [role='list']) {
      flex: 1 1 auto;
      min-height: 0;
      max-height: 15rem;
      overflow-y: auto;
    }

    .fc [data-calendar-day-more] {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 24px;
      min-height: 24px;
      max-width: 100%;
      padding: 0 2px;
      white-space: nowrap;
    }

    @media (max-width: 639.98px) {
      .fc [data-calendar-day-more-words] {
        display: none;
      }
    }`
