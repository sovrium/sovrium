/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The blocks of a customer organisation: a heading with its buttons, and a table
 * of one line per person, per invitation or per key. Where the block itself is
 * narrower than 672px, on a phone or beside a sidebar, the same table is restyled
 * as one block per line, so its rows keep their roles and nothing scrolls
 * sideways. Built on the shipped button, table and empty recipes. `PEOPLE_`,
 * `PERSON_` and `INVITATION_` name what the people alone draw, `KEY_` what the
 * API keys do.
 */

export const BLOCK_ROOT = '@container flex min-w-0 flex-col gap-4'

export const BLOCK_HEAD = 'flex flex-wrap items-start justify-between gap-x-4 gap-y-3'

export const BLOCK_TITLE = 'text-2xl leading-8 font-semibold tracking-tight outline-none'

export const BLOCK_INTRO = 'text-sm text-muted-foreground'

export const BLOCK_ACTIONS = 'flex shrink-0 items-center gap-2'

/** shadcn/ui's `line` tabs: a rule under the row, a bar under the tab that is open. */
export const PEOPLE_TABS = 'flex gap-5 border-b'

export const PEOPLE_TAB =
  '-mb-px border-b-2 border-transparent pb-2 text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:rounded-sm focus-visible:ring-3 focus-visible:ring-ring/50 aria-selected:border-foreground aria-selected:text-foreground pointer-coarse:py-2.5'

/** What a tab opens: a list, and the line under it. */
export const PEOPLE_PANEL = 'flex min-w-0 flex-col gap-4'

/** The rounded box a table, its grey lines or an empty list sits in. */
export const BLOCK_BOX = 'overflow-hidden rounded-lg border'

export const BLOCK_TABLE =
  'w-full table-fixed border-separate border-spacing-0 text-sm @max-2xl:block'

/** Where it is narrow, the column names are read by a screen reader and not drawn. */
export const BLOCK_TABLE_HEAD = '@max-2xl:sr-only'

/**
 * What every line of a table wears, and every cell: said once on its body, as
 * base-nova's own table parts dress their rows, and not again on each of fifty.
 * A cell is cut with an ellipsis and never wrapped.
 */
export const BLOCK_TABLE_BODY =
  '[&_td]:h-11 [&_td]:truncate [&_td]:px-2 [&_td:first-child]:pl-3 [&_td:last-child]:pr-3 @2xl:[&_td]:border-b @2xl:[&_tr:last-child>*]:border-0 @max-2xl:block @max-2xl:*:grid @max-2xl:*:p-3 @max-2xl:*:not-last:border-b @max-2xl:[&_td]:h-auto @max-2xl:[&_td]:p-0!'

/** The line of the columns' names. */
export const BLOCK_COLUMNS_ROW = '@2xl:*:border-b'

/** The people where it is narrow: her three lines at the left, her role and her menu at the right. */
export const PERSON_ROWS =
  '@max-2xl:*:grid-cols-[minmax(0,1fr)_auto_auto] @max-2xl:*:items-center @max-2xl:*:gap-x-3 @max-2xl:[&_td]:col-start-1'

/** The invitations where it is narrow: the address, its role and time, then its two buttons. */
export const INVITATION_ROWS =
  '@max-2xl:*:grid-cols-[auto_minmax(0,1fr)] @max-2xl:*:items-center @max-2xl:*:gap-x-1'

/** The keys where it is narrow: a line for each thing said of one, its button at the right. */
export const KEY_ROWS =
  '@max-2xl:*:grid-cols-[minmax(0,1fr)_auto] @max-2xl:*:items-center @max-2xl:*:gap-x-3'

/** A column's name. */
export const BLOCK_COLUMN =
  'h-10 truncate px-2 text-left align-middle font-medium first:pl-3 last:pr-3 @max-2xl:p-0!'

/** What stands beside the name: quiet, and smaller where it is narrow. */
export const QUIET_CELL = 'text-muted-foreground @max-2xl:text-xs'

/** Where it is narrow, a person's role and her menu, each beside her three lines. */
export const ROLE_CELL = '@max-2xl:[grid-area:1/2/4]!'
export const MENU_CELL = '@max-2xl:[grid-area:1/3/4]!'

/** Where it is narrow and the column names are not drawn, a value that says nothing alone follows its column's. */
export const NAMED_CELL = '@max-2xl:before:mr-1 @max-2xl:before:content-[attr(data-label)]'

/** The buttons of a line, at its end: never cut, for the ring of the one in focus. */
export const BLOCK_BUTTONS_CELL = 'overflow-visible! text-right'

/** At the left, the button under the count where it is narrow: what floats over the corner of a page would cover it. */
export const PEOPLE_MORE =
  'flex items-center justify-start gap-3 text-sm @max-2xl:flex-col @max-2xl:items-start'

/**
 * What did not go through, in a dialog: `Alert`, destructive, held to that
 * recipe by this file's test. Written out here because a dialog reaching the
 * recipe alone would split it into a request of its own for every data view.
 */
export const BLOCK_REFUSAL =
  "group/alert relative grid w-full gap-0.5 rounded-lg border px-2.5 py-2 text-left text-sm has-data-[slot=alert-action]:relative has-data-[slot=alert-action]:pr-18 has-[>svg]:grid-cols-[auto_1fr] has-[>svg]:gap-x-2 *:[svg]:row-span-2 *:[svg]:translate-y-0.5 *:[svg:not([class*='size-'])]:size-4 bg-card text-destructive *:data-[slot=alert-description]:text-destructive/90 *:[svg]:text-current"

export const BLOCK_REFUSAL_TITLE =
  'font-medium group-has-[>svg]/alert:col-start-2 [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground'

export const BLOCK_REFUSAL_TEXT =
  'text-sm text-balance text-muted-foreground md:text-pretty [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground [&_p:not(:last-child)]:mb-4'

/** The framed glyph over an empty list: `Empty`'s, written out for the same reason. */
export const BLOCK_EMPTY_ICON =
  "mb-2 flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

/** A grey bar where a value is being read. */
export const PEOPLE_WAITING =
  'block h-2.5 animate-pulse rounded-full bg-muted motion-reduce:animate-none'
