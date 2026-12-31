# Data Calendar — A Busy Day's "+N more", for Every Reader

> **Feature Area**: Pages - Calendar Component (a day holding more events than it draws)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/calendar/fields.ts` (no key: how a busy day is announced is the engine's)
> **E2E Specs**: `specs/pages/data-components/data-calendar/day-more-accessibility.spec.ts`

---

## Overview

A day holding more events than the calendar draws shows a "+N more" that opens the day's list. A sighted reader sees which day the link sits under and reads the list's heading. A reader using a screen reader or a keyboard needs the same facts from the controls themselves: which day the link opens and how many events it holds, whether the list is open, where the focus is, and whether more of the day is still arriving. The day list is a non-modal popover, like the product's other popovers and like the month view's own: it holds the focus while the reader is in it and closes when they leave it.

---

## US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-DAY-MORE-ACCESSIBILITY: Open a busy day without seeing the grid

**As a** developer,
**I want to** have a busy day's "+N more" and the list it opens announce themselves to assistive technology,
**so that** a reader who cannot see the grid knows which day they are opening, how many events it holds, and when the list is open, closed or still loading.

### Configuration

```yaml
pages:
  - name: week
    path: /week
    components:
      - type: event-calendar
        dataSource: { table: events }
        dateField: starts_at
        endDateField: ends_at
        labelField: title
        defaultView: week
```

No key is involved, and none is offered: every reader gets these names and states.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                          | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-CALENDAR-DAY-MORE-001        | A week view's "+N more" is named with the number of events it holds and the full day it opens (`140 more events on Friday, December 11`, `1 more event on …` for one), keeping the count it shows                                  | ✅     |
| APP-CALENDAR-DAY-MORE-002        | A month cell's "+N more" is named the same way, with the count it shows and the full day, and carries no other count that contradicts the one it shows                                                                             | ✅     |
| APP-CALENDAR-DAY-MORE-003        | On a French page the "+N more" is named in French (`140 événements en plus le vendredi 11 décembre`), the day list is headed by the full day in French, and the list's loading indicator reads `Chargement d’autres événements`    | ✅     |
| APP-CALENDAR-DAY-MORE-004        | The day list a week view's "+N more" opens is a non-modal dialog named by its visible heading, which names the full day (`Friday, December 11`)                                                                                    | ✅     |
| APP-CALENDAR-DAY-MORE-005        | A week view's "+N more" announces a dialog, is expanded only while its own day's list is open (another day's stays collapsed), points at the list it opened, and is collapsed again once the list closes                           | ✅     |
| APP-CALENDAR-DAY-MORE-006        | Opening the day list moves the focus into it; Escape closes it and gives the focus back to its "+N more"; a press outside closes it; tabbing past its last event, or back out of it, closes it                                     | ✅     |
| APP-CALENDAR-DAY-MORE-007        | While the open list reads a further page of its day it is marked busy and shows a quiet `Loading more events`; once the page has arrived it is no longer busy, the indicator is gone, and the events already listed have not moved | ✅     |
| APP-CALENDAR-DAY-MORE-008        | When the calendar's events open nothing, no listed event is a tab stop: from the open list, Tab leaves it after at most the list's own scrolling area, and the list closes                                                         | ✅     |
| APP-CALENDAR-DAY-MORE-009        | When Escape closes a list whose day is now read in full, its "+N more" gone, the focus goes to that day, its column header or one of its events, never to the page itself                                                          | ✅     |
| APP-CALENDAR-DAY-MORE-010        | A month cell's day list is opaque, fits the window and scrolls its events inside itself, and while it reads a further page of its day it is busy and shows `Loading more events`                                                   | ✅     |
| APP-CALENDAR-DAY-MORE-011        | On a phone (375 px wide) a week view's "+N more" shows its count unclipped, inside its day's header, at least 24 px each way, and keeps its full accessible name                                                                   | ✅     |
| APP-CALENDAR-DAY-MORE-012        | Overlapping events of a week view's day are drawn inside that day's column, each at least a quarter of its width; the ones not drawn are counted by a "+N more" in that day                                                        | ✅     |
| APP-CALENDAR-DAY-MORE-REGRESSION | A coordinator using a screen reader opens a packed Friday, reads its events and closes it again                                                                                                                                    | ✅     |

### Implementation Notes

- **Pattern**: a non-modal popover (WAI-ARIA dialog without `aria-modal`, no focus trap), the same as the product's Base UI popovers and FullCalendar's own month popover. Focus leaving the list closes it, as a press outside does.
- **Names**: the visible count stays in the accessible name (WCAG 2.5.3, label in name); the day is written in full in the page's language.
- **Busy**: `aria-busy` on the list while a page is in flight, and a short visible line, never a spinner that moves the events already listed.
- **Events that open nothing**: on a calendar declaring no event action, a listed event is shown but is not a button a reader can press, so it is no tab stop; the list stays readable by scrolling and is left with Tab like any other.
- **Focus after the last page** (`-009`): reading a day to its end removes its "+N more", so Escape has no trigger to give the focus back to. The focus goes to the day itself (its column header, or its first event when the header takes no focus), never to the page, where a keyboard user would have to start over from the top.
- **A window switch closes the list.** Leaving the browser window (Alt-Tab, Cmd-Tab) moves the focus out of the list exactly as Tab does, and the browser does not say which happened; the list closes. Accepted: reopening costs one press and keeps what was read; telling the two apart needs a deferred check that broke the focus rules of `-006` and `-008`.
- **What a day keeps after its list closes.** The further pages a reader opened stay in the calendar for the period on screen while the page uses them; a day nobody has looked at for five minutes counts again, its "+N more" back to what the calendar no longer holds. Accepted: the count is true, reopening reads the day again in one request, and a planner left open all day does not keep every page of every busy day it ever opened.
- **The scrolling area as a tab stop** (`-008`): a list whose events open nothing is left with Tab after at most one further stop, the area that scrolls its events. Chromium and Firefox make a scrolling area with nothing focusable inside a tab stop (Safari does not), which is what lets a keyboard user scroll the day; the spec runs on Chromium and allows that stop without requiring it.
- **The month popover** (`-010`) is the same kind of list as the week's: an opaque surface no taller than the window, its events scrolling inside it, and the same busy line while it reads.
- **A phone** (`-011`): the week's header cell is about 45 px wide, so `+140 en plus` cannot fit whole. A shorter visible form (`+140`) is fine as long as the accessible name keeps the full words and the day; the visible count stays inside the name (WCAG 2.5.3) and the trigger is at least 24 px each way (WCAG 2.5.8).
- **Overlapping events** (`-012`): a hundred events at the same hour drawn side by side are slivers no one can read and spill into the next day. At most four are drawn side by side; the rest are counted by a "+N more" and listed in the day's list.

### Implementation References

- **The day's "+N more" and the continuation**: `src/presentation/islands/calendar/calendar-day-more.tsx`
- **The day list**: `src/presentation/islands/calendar/calendar-day-list.tsx`
- **A month cell's "+N more"**: `src/presentation/islands/calendar/calendar-more-link.tsx`, `src/presentation/islands/calendar/calendar-more-count.tsx`
- **Captions**: `src/presentation/islands/calendar/calendar-captions.ts`
- **Decision**: DEC-1774, DEC-1776 (`-009` to `-012`, the window switch, what a day keeps)
