/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A month cell's "+N more" when the calendar reads each day's first events
 * (`use-calendar-records.ts`): its N counts the day's events not read, opening
 * it reads the day when the calendar does not hold all of it, and closing its
 * popover stops reading that day on.
 */

import { MoreCount } from './calendar-more-count'
import { cellDayOf, localDay } from './calendar-period'
import type { MoreWords } from './calendar-day-more'
import type { DayHeaderInfo, MountInfo, MoreLinkHandler, MoreLinkInfo } from '@fullcalendar/react'
import type { ReactElement } from 'react'

/** Reading a day on, and stopping. */
interface DayReads {
  readonly openDay?: ((day: string) => void) | undefined
  readonly closeDay?: ((day?: string) => void) | undefined
}

/**
 * The "+N more" options of a calendar counting days it has not read whole.
 * The link's own hint (`Show N more events`) counts only what FullCalendar
 * holds, so it gives way to the name `MoreCount` sets.
 */
export const moreLinkOptions = (
  unreadOn: ((day: string) => number) | undefined,
  { openDay, closeDay }: DayReads,
  words: MoreWords
): {
  readonly moreLinkHint?: string
  readonly moreLinkContent?: (info: MoreLinkInfo) => ReactElement
  readonly moreLinkClick?: MoreLinkHandler
  readonly dayHeaderWillUnmount?: (info: MountInfo<DayHeaderInfo>) => void
} =>
  unreadOn === undefined
    ? {}
    : {
        moreLinkHint: '',
        moreLinkContent: (info) => (
          <MoreCount
            info={info}
            unreadOn={unreadOn}
            words={words}
          />
        ),
        moreLinkClick: (info) => {
          const day = cellDayOf(info.jsEvent.target)
          if (day !== undefined && unreadOn(day) > 0) openDay?.(day)
          return 'popover'
        },
        // The popover's own header leaves with it: that day's read stops.
        dayHeaderWillUnmount: (info) => {
          if (info.inPopover) closeDay?.(localDay(info.date))
        },
      }
