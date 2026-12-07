/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The consent screen's question: what the client may do as the person.
 *
 * Drawn by the server, choice included: a first connection starts on "Read
 * only" (least privilege); a client asking again for the screen finds it on
 * the access the connection already has, said in one line above the question,
 * so Allow never silently narrows a connection. An account the AI tools let
 * change nothing is asked nothing and told the client will only read. The
 * answer travels with Allow as a plain field; the server decides what is
 * stored.
 */

import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'

/** The words the question is drawn with: an `oauthConsent.*` key, placeholders filled. */
type Words = (key: string, values?: Readonly<Record<string, string>>) => string

/** What the question needs: whether to ask, and the access a standing connection has. */
export interface OAuthConsentAccessQuestion {
  /**
   * `ask`: the person chooses what the client may do;
   * `read-only`: her account may change nothing through the AI tools, so she is told so.
   */
  readonly access?: 'ask' | 'read-only'
  /** The access her standing connection to this client has; absent for a first connection. */
  readonly currentAccess?: 'read' | 'full'
}

/** The access question's look: one bordered row per choice, its hint under its name. */
export const ACCESS_STYLES = `.access{margin:0 0 1.25rem;font-size:0.9375rem}
.access .question{margin:0 0 0.5rem;font-weight:600}
.access .current{margin:0 0 0.5rem;font-size:0.875rem;color:var(--muted)}
.choice{display:grid;grid-template-columns:auto 1fr;column-gap:0.5rem;align-items:baseline;
padding:0.5rem 0.75rem;border:1px solid var(--line);border-radius:0.5rem;margin-bottom:0.5rem}
.choice label{font-weight:600;cursor:pointer}
.choice .hint{grid-column:2;margin:0;font-size:0.8125rem;color:var(--muted)}
`

/** The name and hint keys of each choice. */
const CHOICE_KEYS = {
  read: ['oauthConsent.accessRead', 'oauthConsent.accessReadHint'],
  full: ['oauthConsent.accessFull', 'oauthConsent.accessFullHint'],
} as const

/** One choice of the access question: the radio, its name, and a line under it. */
const accessOption = (value: 'read' | 'full', checked: boolean, word: Words): string => {
  const [label, hint] = CHOICE_KEYS[value]
  const id = `oauth-consent-access-${value}`
  return `<div class="choice"><input type="radio" name="oauth-consent-access" id="${id}" value="${value}"${checked ? ' checked' : ''} aria-describedby="${id}-hint">
<label for="${id}">${escapeHtmlAttribute(word(label))}</label>
<p class="hint" id="${id}-hint">${escapeHtmlAttribute(word(hint))}</p></div>`
}

/** The line saying what a standing connection may do today; nothing for a first connection. */
const currentLine = (current: 'read' | 'full' | undefined, word: Words): string =>
  current === undefined
    ? ''
    : `<p class="current" data-testid="oauth-consent-current-access">${escapeHtmlAttribute(
        word('oauthConsent.currentAccess', { access: word(CHOICE_KEYS[current][0]) })
      )}</p>`

/**
 * The question, or, for an account that may change nothing, the sentence
 * saying the client will only read.
 *
 * @param question - whether to ask, and the standing connection's access
 * @param clientName - the client's own name, already resolved
 * @param word - the screen's words
 * @returns the markup
 */
export const renderAccess = (
  question: OAuthConsentAccessQuestion,
  clientName: string,
  word: Words
): string => {
  if (question.access === 'read-only') {
    return `<p class="access" data-testid="oauth-consent-access">${escapeHtmlAttribute(word('oauthConsent.accessReadOnly', { client: clientName }))}</p>`
  }
  const start = question.currentAccess ?? 'read'
  return `<div class="access" role="radiogroup" aria-labelledby="oauth-consent-access-question">
${currentLine(question.currentAccess, word)}
<p class="question" id="oauth-consent-access-question">${escapeHtmlAttribute(word('oauthConsent.accessQuestion', { client: clientName }))}</p>
${accessOption('read', start === 'read', word)}
${accessOption('full', start === 'full', word)}
</div>`
}
