/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The organisation of the consent screen, in an app serving several: the client
 * works in one of the person's, for as long as the connection stands.
 *
 * A person of one is told which. A person of several chooses: the one she works
 * in is proposed first, and what the client may do is said of the one marked. A
 * person of none is told so, and has nothing to allow.
 */

import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'

/** The words it is drawn with: an `oauthConsent.*` key, placeholders filled. */
type Words = (key: string, values?: Readonly<Record<string, string>>) => string

/** The organisations the person may connect the client to; absent when the app serves none. */
export interface OAuthConsentOrganizations {
  readonly organizations?: ReadonlyArray<{ readonly id: string; readonly name: string }>
  /** The one the rest of the screen speaks of, by id; absent until she chooses among several. */
  readonly shownOrganization?: string | undefined
}

/** Whether she belongs to several, and so has one to choose. */
export const choosesOrganization = ({ organizations }: OAuthConsentOrganizations): boolean =>
  organizations !== undefined && organizations.length > 1

/** Whether there is an organisation to allow the client into, or none is needed. */
export const hasOrganizationToAllow = ({ organizations }: OAuthConsentOrganizations): boolean =>
  organizations === undefined || organizations.length > 0

// `autocomplete="off"`: a browser that put a former choice back on reload would
// mark one organisation over what is said of another.
const option =
  (shown: string | undefined) =>
  (organization: { readonly id: string; readonly name: string }, index: number) => {
    const id = `oauth-consent-organization-${index}`
    const checked = organization.id === shown ? ' checked' : ''
    return `<div class="choice"><input type="radio" name="oauth-consent-organization" id="${id}" value="${escapeHtmlAttribute(organization.id)}" autocomplete="off"${checked}>
<label for="${id}">${escapeHtmlAttribute(organization.name)}</label></div>`
  }

/** The organisation it will work in, the choice between hers, or that she has none. */
export const renderOrganization = (
  { organizations, shownOrganization }: OAuthConsentOrganizations,
  clientName: string,
  word: Words
): string => {
  if (organizations === undefined) return ''
  const [only, ...others] = organizations
  if (only === undefined) {
    return `<p class="access" data-testid="oauth-consent-no-organization">${escapeHtmlAttribute(word('oauthConsent.noOrganization', { client: clientName }))}</p>`
  }
  if (others.length === 0) {
    return `<p class="access" id="oauth-consent-organization" data-testid="oauth-consent-organization" data-organization="${escapeHtmlAttribute(only.id)}">${escapeHtmlAttribute(word('oauthConsent.organization', { organization: only.name }))}</p>`
  }
  return `<div class="access" role="radiogroup" id="oauth-consent-organization" data-testid="oauth-consent-organization" aria-labelledby="oauth-consent-organization-question">
<p class="question" id="oauth-consent-organization-question">${escapeHtmlAttribute(word('oauthConsent.organizationQuestion', { client: clientName }))}</p>
${organizations.map(option(shownOrganization)).join('\n')}
</div>`
}
