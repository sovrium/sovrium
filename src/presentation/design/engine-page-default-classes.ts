/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The classes of a page the engine draws on its own, with nothing of the app
 * around it: a muted full-height ground, a narrow column, the app's mark, and
 * one card holding a title, a sentence and what the reader does there. The
 * anatomy is shadcn/ui's `login-03`; every colour, radius and font is the
 * app's `design`. One module, so every such page is the same screen.
 */

export const ENGINE_PAGE_GROUND =
  'flex min-h-svh w-full flex-col items-center justify-center gap-6 bg-muted p-6 md:p-10 dark:bg-background'

/** The column, in the width its card reads best at: a list of choices, a form, one decision. */
export const ENGINE_PAGE_COLUMN = {
  choices: 'flex w-full max-w-sm flex-col gap-6',
  form: 'flex w-full max-w-md flex-col gap-6',
  decision: 'flex w-full max-w-[420px] flex-col gap-6',
} as const

/** The app's mark over the card: its tile, then its name. */
export const ENGINE_PAGE_BRAND =
  'flex max-w-full items-center gap-2 self-center text-sm font-medium text-foreground'
export const ENGINE_PAGE_BRAND_TILE =
  'flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-md text-xs data-[app-mark=monogram]:bg-primary data-[app-mark=monogram]:text-primary-foreground'
export const ENGINE_PAGE_BRAND_NAME = 'min-w-0 truncate'

export const ENGINE_PAGE_CARD = 'flex flex-col gap-4 overflow-hidden px-0 py-4 text-sm'
export const ENGINE_PAGE_HEADER = 'grid auto-rows-min gap-1 px-4'
export const ENGINE_PAGE_TITLE = 'text-base leading-snug font-medium break-words text-foreground'
/** A title holding two names, a step larger so it leads the card it opens. */
export const ENGINE_PAGE_TITLE_LARGE = 'text-xl font-medium break-words text-foreground'
export const ENGINE_PAGE_SENTENCE = 'text-sm break-words text-muted-foreground'

/** An address or a name inside a sentence, which it may be too long for. */
export const ENGINE_PAGE_NAMED = 'font-medium break-words text-foreground'

export const ENGINE_PAGE_CONTENT = 'flex flex-col gap-4 px-4'

/** What the server refused, and what a press did: no room taken while there is nothing to say. */
export const ENGINE_PAGE_REFUSAL = 'text-sm text-destructive empty:hidden'
/** Of a press that may be made again: its last answer alone, in the refusal's tone when refused. */
export const ENGINE_PAGE_STATUS =
  'text-center text-sm text-muted-foreground empty:hidden [&[role=alert]]:text-destructive'

/** The line naming the account, with its button read as a link. */
export const ENGINE_PAGE_ACCOUNT =
  'flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground'
export const ENGINE_PAGE_ACCOUNT_NAME = 'min-w-0 text-xs break-words text-muted-foreground'
export const ENGINE_PAGE_ACCOUNT_ACTION =
  'h-6 rounded-sm px-0 text-xs font-normal text-muted-foreground underline underline-offset-4 hover:text-foreground'

/** The one action of a page, as wide as its card. */
export const ENGINE_PAGE_ACTION = 'w-full'

/**
 * A list of choices, each a button as wide as the card. While one is on its
 * way the others take no press, and fade so she sees which was pressed; its
 * spinner stands where its chevron was, so the name does not move.
 */
export const ENGINE_PAGE_CHOICES =
  'flex flex-col gap-2.5 has-[[data-pending=true]]:pointer-events-none has-[[data-pending=true]]:[&>button:not([data-pending=true])]:opacity-50'
export const ENGINE_PAGE_CHOICE =
  'h-auto w-full justify-start gap-2.5 rounded-lg px-3 py-2.5 text-left whitespace-normal data-[pending=true]:[&>svg:first-child]:order-last'
export const ENGINE_PAGE_CHOICE_TEXT = 'flex min-w-0 flex-1 flex-col'
export const ENGINE_PAGE_CHOICE_NAME = 'truncate font-medium text-foreground'
export const ENGINE_PAGE_CHOICE_ROLE = 'text-xs font-normal text-muted-foreground'
export const ENGINE_PAGE_CHOICE_ICON =
  'size-4 shrink-0 text-muted-foreground group-data-[pending=true]/button:hidden'

/**
 * The opening form: one column, a refusal in the refusal's tone, and its button
 * as wide as the card, cut short where the name typed makes it longer.
 */
export const ENGINE_PAGE_FORM =
  '[&>[role=alert]]:text-sm [&>[role=alert]]:text-destructive [&>button]:block [&>button]:w-full [&>button]:truncate'

/** What an invitation says, one fact a line: its term on the left, its value on the right. */
export const ENGINE_PAGE_FACTS = 'divide-y rounded-lg border text-sm'
export const ENGINE_PAGE_FACT = 'flex items-baseline justify-between gap-4 px-3 py-2'
export const ENGINE_PAGE_FACT_TERM = 'text-muted-foreground'
export const ENGINE_PAGE_FACT_VALUE = 'min-w-0 text-right font-medium break-words text-foreground'

/** The fields of a page, and why one of them is refused under it. */
export const ENGINE_PAGE_FIELDS = 'flex flex-col gap-4'
export const ENGINE_PAGE_FIELD_REFUSAL = 'empty:hidden'

/** A link inside a sentence. */
export const ENGINE_PAGE_LINK = 'text-foreground underline underline-offset-4'

/** A code she compares with the one on her screen: never cut over two lines. */
export const ENGINE_PAGE_CODE = 'whitespace-nowrap'
export const ENGINE_PAGE_CODE_VALUE = 'font-mono text-[13px] font-medium text-foreground'

/** Lines beside the point: when it was asked, the account she is in. */
export const ENGINE_PAGE_NOTES = 'flex flex-col gap-0.5 text-xs break-words text-muted-foreground'

/** A part of the card under its own label. */
export const ENGINE_PAGE_PART = 'flex flex-col gap-2'
export const ENGINE_PAGE_PART_LABEL = 'text-sm font-medium text-foreground'

/** A choice among several, picked before the page is answered: the whole row takes the press. */
export const ENGINE_PAGE_OPTIONS = 'flex flex-col gap-2'
export const ENGINE_PAGE_OPTION =
  'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 hover:bg-muted/50 has-checked:border-primary has-focus-visible:border-ring has-focus-visible:ring-3 has-focus-visible:ring-ring/50'
export const ENGINE_PAGE_OPTION_RADIO =
  'mt-0.5 size-4 shrink-0 cursor-pointer accent-primary outline-none'
export const ENGINE_PAGE_OPTION_NAME = 'text-sm font-medium break-words text-foreground'

/** A list read line by line, each an icon and a sentence. */
export const ENGINE_PAGE_LINES = 'divide-y rounded-lg border text-sm'
export const ENGINE_PAGE_LINE = 'flex items-start gap-3 px-3 py-2'
export const ENGINE_PAGE_LINE_ICON = 'mt-0.5 size-4 shrink-0 text-muted-foreground'
export const ENGINE_PAGE_LINE_TEXT = 'min-w-0 break-words text-foreground'

/** Two answers of one weight, side by side at every width. */
export const ENGINE_PAGE_ANSWERS = 'grid grid-cols-2 gap-2'

/** What was done, or what stands: an icon, a title and a sentence, with nothing left to press. */
export const ENGINE_PAGE_OUTCOME = 'flex items-start gap-3 px-4'
export const ENGINE_PAGE_OUTCOME_ICON = 'mt-1 size-5 shrink-0 text-muted-foreground'
export const ENGINE_PAGE_OUTCOME_TEXT = 'grid min-w-0 gap-1'
export const ENGINE_PAGE_OUTCOME_TITLE = `${ENGINE_PAGE_TITLE_LARGE} outline-none`
