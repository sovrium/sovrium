/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The mail a person receives when a record is shared with her, in the app's
 * default language (English, or French when the app's default is French).
 *
 * It holds the sharer's name, the record's label, the app's name, the level,
 * the link and the end date, and nothing else of the record. Every value is
 * escaped in the HTML part, and the subject holds no line break.
 */

import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import type { ShareLevel } from './record-share-service'

/** What one share mail says. */
export interface ShareMailInput {
  readonly language: 'en' | 'fr'
  readonly sharer: string
  readonly label: string
  readonly app: string
  readonly level: ShareLevel
  readonly link: string
  /** The end date, already written as a day of the app's language; `undefined` when none. */
  readonly endsOn: string | undefined
}

/** The words of a level, as the dialog and the mail show them. */
export const SHARE_LEVEL_WORDS: Readonly<
  Record<'en' | 'fr', Readonly<Record<ShareLevel, string>>>
> = {
  en: { view: 'Can view', comment: 'Can comment', edit: 'Can edit', full: 'Full access' },
  fr: {
    view: 'Peut consulter',
    comment: 'Peut commenter',
    edit: 'Peut modifier',
    full: 'Accès complet',
  },
}

/**
 * A value as one line: CR, LF, NEL (U+0085), LINE SEPARATOR (U+2028) and
 * PARAGRAPH SEPARATOR (U+2029) each become one space, then every run of
 * spaces becomes one.
 */
const oneLine = (value: string): string =>
  value
    .replace(/[\r\n\u0085\u2028\u2029]/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()

/** The subject, text and HTML of one share mail. */
export const shareMail = (input: ShareMailInput) => {
  const level = SHARE_LEVEL_WORDS[input.language][input.level]
  const sharer = oneLine(input.sharer)
  const label = oneLine(input.label)
  const lines =
    input.language === 'fr'
      ? {
          subject: `${sharer} a partagé « ${label} » avec vous`,
          gave: `${sharer} vous a donné accès à « ${label} » dans ${input.app} : ${level}.`,
          open: `L’ouvrir : ${input.link}`,
          ends:
            input.endsOn === undefined ? undefined : `Votre accès prend fin le ${input.endsOn}.`,
        }
      : {
          subject: `${sharer} shared “${label}” with you`,
          gave: `${sharer} gave you access to “${label}” in ${input.app}: ${level}.`,
          open: `Open it: ${input.link}`,
          ends: input.endsOn === undefined ? undefined : `Your access ends on ${input.endsOn}.`,
        }
  const paragraphs = [lines.gave, lines.open, ...(lines.ends === undefined ? [] : [lines.ends])]
  return {
    subject: lines.subject,
    text: paragraphs.join('\n\n'),
    html: paragraphs.map((paragraph) => `<p>${escapeHtmlAttribute(paragraph)}</p>`).join(''),
  }
}

/**
 * The page the mail links to, with the record opened: the page the dialog was
 * on when it is a declared page path without parameters, else `/`.
 */
export const shareMailPath = (
  page: string | undefined,
  declaredPaths: readonly string[],
  recordId: string
): string => {
  const path =
    page !== undefined && !page.includes(':') && !page.includes('?') && declaredPaths.includes(page)
      ? page
      : '/'
  return `${path}?record=${encodeURIComponent(recordId)}`
}
