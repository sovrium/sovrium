/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who is connecting and what the client will reach: the account and its role,
 * then the tables this account can use and the manual automations it may
 * start, named. The client acts as the account through the app's AI tools, so
 * this, not the scope list, is what the person is granting.
 *
 * For a person of several organisations the list depends on the one she
 * chooses, so it is drawn under that choice ({@link renderGrant}), beside what
 * the client may do there, and the page's script draws it again when she
 * chooses another.
 */

import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { renderAccess, type OAuthConsentAccessQuestion } from './oauth-consent-access'

/** The words it is drawn with: an `oauthConsent.*` key, placeholders filled. */
type Words = (key: string, values?: Readonly<Record<string, string>>) => string

/** Who is connecting: the signed-in account. */
export interface OAuthConsentAccount {
  readonly email?: string | undefined
  readonly role: string
  /** Whether the account is offered the operator console's tools (an admin-tier role). */
  readonly adminTier?: boolean | undefined
}

/** What the screen says the client reaches as the account. */
export interface OAuthConsentReach {
  /** The signed-in account the client will act as. */
  readonly account?: OAuthConsentAccount
  /**
   * The tables this account can use through the AI tools, by name. Absent when
   * the app serves no AI tools (MCP off): the screen then claims no reach at all.
   */
  readonly aiTables?: ReadonlyArray<string>
  /** The manual automations this account may start through the AI tools, by name. */
  readonly aiAutomations?: ReadonlyArray<string>
}

const accountLine = ({ account }: OAuthConsentReach, word: Words): string =>
  account === undefined
    ? ''
    : `<p data-testid="oauth-consent-account">${escapeHtmlAttribute(
        word('oauthConsent.account', { email: account.email ?? '', role: account.role })
      )}</p>`

const namesOf = (testId: string, names: ReadonlyArray<string>): string =>
  `<ul data-testid="${testId}">${names
    .map((name) => `<li>${escapeHtmlAttribute(name)}</li>`)
    .join('')}</ul>`

const tablesList = ({ aiTables }: OAuthConsentReach, word: Words): string => {
  if (aiTables === undefined) return ''
  return aiTables.length === 0
    ? `<p>${escapeHtmlAttribute(word('oauthConsent.reachNone'))}</p>`
    : `<p>${escapeHtmlAttribute(word('oauthConsent.reach'))}</p>
${namesOf('oauth-consent-tables', aiTables)}`
}

const automationsList = (
  { aiTables, aiAutomations = [] }: OAuthConsentReach,
  word: Words
): string =>
  aiTables === undefined || aiAutomations.length === 0
    ? ''
    : `<p>${escapeHtmlAttribute(word('oauthConsent.reachAutomations'))}</p>
${namesOf('oauth-consent-automations', aiAutomations)}`

/** The account and what the client reaches as it. */
export const renderReach = (request: OAuthConsentReach, word: Words): string =>
  `<div class="reach">
${accountLine(request, word)}
${tablesList(request, word)}
${automationsList(request, word)}
</div>`

/** The account alone, above the choice of an organisation. */
export const renderAccount = (request: OAuthConsentReach, word: Words): string =>
  `<div class="reach">
${accountLine(request, word)}
</div>`

/**
 * What the client may do in the organisation chosen above it: its tables, its
 * automations and the access question. Empty until one is chosen.
 */
export const renderGrant = (
  request: OAuthConsentReach & OAuthConsentAccessQuestion,
  choice: { readonly made: boolean; readonly clientName: string },
  word: Words
): string => {
  const what = choice.made
    ? `<div class="reach">
${tablesList(request, word)}
${automationsList(request, word)}
</div>
${renderAccess(request, choice.clientName, word)}`
    : ''
  return `<div id="oauth-consent-grant" aria-live="polite">${what}</div>`
}
