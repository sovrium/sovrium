/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The OAuth failure page document: one reason, a sentence of what happened,
 * and one action, in the app's language. It shows only words of its own,
 * filled with values the server knows (the app's name, the host serving a
 * client's metadata document, the signed-in account): never a description
 * carried in the link. Every value is escaped.
 *
 * Where the person's account has no access to share, the page also offers
 * "Back to <client>", which answers the authorization as a denial through the
 * consent screen's own script, so the client is told `access_denied`.
 */

import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { serializeJsonForScript } from '@/domain/kernel/sanitize/json-script-serialization'
import { OAUTH_FAILURE_WORD_PREFIX } from '@/domain/models/app/auth/oauth-failure-service'
import { CONSENT_SCRIPT } from './oauth-consent-script'
import type { OAuthConsentColors, OAuthConsentWords } from './oauth-consent-document'
import type { OAuthFailureReason } from '@/domain/models/app/auth/oauth-failure-service'

/** The way back to the client, offered where the account has nothing to share. */
export interface OAuthFailureBack {
  /** The client's name, as shown on the button. */
  readonly client: string
  /** The signed authorization query the denial is answered with. */
  readonly oauthQuery: string
  /** The app's sign-in page, where a lapsed session is sent. */
  readonly loginPage: string
}

/** The page's reason, its values and its look. */
export interface OAuthFailurePage {
  readonly reason: OAuthFailureReason
  readonly appName: string
  readonly lang: string
  readonly word: OAuthConsentWords
  readonly colors?: OAuthConsentColors
  /** The values the sentences name: `host`, `email`, `client`; `app` is always filled. */
  readonly values?: Readonly<Record<string, string>>
  readonly back?: OAuthFailureBack
  /** The app's sign-in page, the link a sign-in failure's action is drawn as. */
  readonly signInPath?: string
}

const documentStyles = (colors: OAuthConsentColors): string => `
:root{--bg:${colors.background ?? '#f6f7f9'};--fg:${colors.foreground ?? '#111827'};--primary:${colors.primary ?? '#2563eb'};--muted:#6b7280;--line:#e5e7eb;--surface:#ffffff}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:1.5rem;
background:var(--bg);color:var(--fg);
font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.5}
main{width:100%;max-width:30rem;background:var(--surface);border:1px solid var(--line);
border-radius:0.75rem;padding:1.75rem;box-shadow:0 1px 3px rgb(0 0 0 / 0.08)}
h1{margin:0 0 0.75rem;font-size:1.25rem;font-weight:600}
p{margin:0 0 0.75rem;font-size:0.9375rem}
.action{color:var(--muted)}
.action a{color:var(--primary);font-weight:600}
button{margin-top:0.5rem;width:100%;padding:0.625rem 1rem;border-radius:0.5rem;font-size:0.9375rem;
font-weight:600;cursor:pointer;border:1px solid var(--line);background:var(--surface);color:var(--fg)}
button[disabled]{opacity:0.6;cursor:progress}
.error{font-size:0.875rem;color:#b91c1c}
.error:empty{display:none}
`

/** The button and the values the consent screen's script reads to answer the denial. */
const renderBack = (back: OAuthFailureBack, word: OAuthConsentWords): string =>
  `<button type="button" id="oauth-consent-deny">${escapeHtmlAttribute(word('oauthError.backTo', { client: back.client }))}</button>
<p class="error" id="oauth-consent-error" role="alert"></p>
<script type="application/json" id="oauth-consent-query">${serializeJsonForScript(back.oauthQuery)}</script>
<script type="application/json" id="oauth-consent-sign-in">${serializeJsonForScript(back.loginPage)}</script>
<script type="application/json" id="oauth-consent-failed">${serializeJsonForScript(word('oauthConsent.failed'))}</script>
<script>${CONSENT_SCRIPT}</script>`

/** The action: a link to the sign-in page for a sign-in failure, a sentence otherwise. */
const actionMarkup = (page: OAuthFailurePage, action: string): string =>
  page.reason === 'sign-in' && page.signInPath !== undefined
    ? `<a href="${escapeHtmlAttribute(page.signInPath)}">${action}</a>`
    : action

/**
 * Render the complete, self-contained failure document.
 *
 * @param page - the reason, the app's name, the language, the words and the values
 * @returns a complete HTML document
 */
export const renderOAuthFailureDocument = (page: OAuthFailurePage): string => {
  const values = { ...page.values, app: page.appName }
  const prefix = OAUTH_FAILURE_WORD_PREFIX[page.reason]
  const text = (key: string) => escapeHtmlAttribute(page.word(key, values))
  return `<!DOCTYPE html>
<html lang="${escapeHtmlAttribute(page.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${text('oauthError.pageTitle')}</title>
<style>${documentStyles(page.colors ?? {})}</style>
</head>
<body>
<main data-testid="oauth-failure" data-reason="${page.reason}">
<h1>${text(`oauthError.${prefix}Title`)}</h1>
<p>${text(`oauthError.${prefix}Body`)}</p>
<p class="action" data-testid="oauth-failure-action">${actionMarkup(page, text(`oauthError.${prefix}Action`))}</p>
${page.back === undefined ? '' : renderBack(page.back, page.word)}
</main>
</body>
</html>
`
}
