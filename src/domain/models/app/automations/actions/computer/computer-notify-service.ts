/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MAX_COMPUTER_NOTIFY_BODY_LENGTH, MAX_COMPUTER_NOTIFY_TITLE_LENGTH } from './notify'

/**
 * What a `computer/notify` step asks the desktop app to show, from its
 * rendered props ([internal ref] D5 limits).
 *
 * Run data never fails a notification: a rendered title over 100 characters
 * and a rendered body over 500 are cut with an ellipsis, and a title that
 * renders empty becomes the automation's name. Lengths count characters as a
 * person reads them (code points), as the desktop app re-checks them. Pure.
 */

const ELLIPSIS = '…'

/**
 * `text` in at most `max` characters: unchanged when it fits, else its start,
 * trailing spaces dropped, then an ellipsis.
 */
export const cutWithEllipsis = (text: string, max: number): string => {
  const characters = [...text]
  if (characters.length <= max) return text
  return `${characters
    .slice(0, max - 1)
    .join('')
    .trimEnd()}${ELLIPSIS}`
}

/** The arguments of one notify request: what the desktop app shows. */
export interface ComputerNotifyArgs {
  readonly title: string
  readonly body?: string
}

/**
 * The notify request's arguments from the rendered `title` and `body`. A body
 * that renders empty is left out; a title that renders empty (or as blanks)
 * is the automation's name, cut to the title's cap like any title.
 */
export const computerNotifyArgs = (input: {
  readonly title: unknown
  readonly body: unknown
  readonly automationName: string
}): ComputerNotifyArgs => {
  const rendered = typeof input.title === 'string' ? input.title.trim() : ''
  const title = cutWithEllipsis(
    rendered === '' ? input.automationName : rendered,
    MAX_COMPUTER_NOTIFY_TITLE_LENGTH
  )
  const body = typeof input.body === 'string' ? input.body.trim() : ''
  return body === ''
    ? { title }
    : { title, body: cutWithEllipsis(body, MAX_COMPUTER_NOTIFY_BODY_LENGTH) }
}
