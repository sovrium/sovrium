/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The OAuth consent screen document.
 *
 * ─── WHAT THIS SCREEN IS DEFENDING AGAINST ──────────────────────────────────
 *
 * A consent screen is the one moment in an authorization-code flow where a
 * human is asked to make a trust decision, and it is therefore the one place a
 * phishing client wants to reach. Client registration is self-service by
 * design — that is what Dynamic Client Registration is FOR — so every string a
 * client supplies about itself (`client_name`, `uri`, `icon`) is
 * attacker-choosable. A screen that renders `client_name` prominently and
 * nothing else hands an attacker a first-party-branded page on the operator's
 * own domain.
 *
 * Two properties make this screen safe rather than merely sequenced behind
 * credential-gated registration:
 *
 * 1. **The registered redirect origin is the primary identity on screen.** It
 *    is read from the client's stored row, never from the request, so it is
 *    exactly where the browser will be sent if the user accepts. A client
 *    cannot name itself something it is not, because the destination is not a
 *    name — it is the address.
 * 2. **Nothing is called verified.** A client identified by a Client ID
 *    Metadata Document reads "Identified by <host of its client id>": the
 *    document proves only that its host serves it, not who runs the client. A
 *    registered client reads `Unverified`, in the same visual weight as the
 *    name it qualifies, because it named itself.
 *
 * The screen also says who is connecting (the signed-in account and its role)
 * and what the client will reach (the app's AI tools, on the tables open to AI
 * that the account can use, named), and warns when every redirect of the
 * client is on this computer, where any program can claim to be it. Its words
 * come from the engine's interface vocabulary (`oauthConsent.*`), resolved in
 * the app's default language by the caller.
 *
 * The self-asserted name is still shown — a user who initiated the flow needs
 * to recognise the app they clicked — but it is rendered as a quoted claim
 * subordinate to the origin, and it is HTML-escaped, since it reaches this
 * function straight from an unauthenticated-in-spirit registration payload.
 */

import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { serializeJsonForScript } from '@/domain/kernel/sanitize/json-script-serialization'
import { isLoopbackHostname } from '@/domain/kernel/url/loopback-host'
import { parseUrl } from '@/domain/kernel/url/parse-url'
import { MCP_CONSOLE_SCOPE } from '@/domain/models/app/auth/mcp-oauth-scope-service'
import {
  ACCESS_STYLES,
  renderAccess,
  type OAuthConsentAccessQuestion,
} from './oauth-consent-access'
import { CONSENT_SCRIPT } from './oauth-consent-script'

/** What the screen needs to know about the client asking for authorization. */
export interface OAuthConsentClient {
  /** Self-asserted display name from registration. Attacker-choosable. */
  readonly name?: string | undefined
  /** Registered redirect URIs, read from the stored row — never the request. */
  readonly redirectUris: ReadonlyArray<string>
  /**
   * The host serving the client's metadata document, when the client is
   * identified by one (its `client_id` is that document's address). Absent
   * for a registered client.
   */
  readonly identifiedBy?: string | undefined
}

/** Who is connecting: the signed-in account. */
export interface OAuthConsentAccount {
  readonly email?: string | undefined
  readonly role: string
  /** Whether the account is offered the operator console's tools (an admin-tier role). */
  readonly adminTier?: boolean | undefined
}

/** The scopes the client is asking for, plus the query to hand back. */
export interface OAuthConsentRequest extends OAuthConsentAccessQuestion {
  readonly scopes: ReadonlyArray<string>
  /**
   * The verbatim query string this page was landed with. Better Auth signs it
   * and re-reads it at `POST /oauth2/consent`, so the page must forward it
   * untouched rather than rebuild it.
   */
  readonly oauthQuery: string
  /**
   * The app's sign-in page (`auth.loginPage`), where the page sends a browser
   * whose session ended before Allow or Deny. Defaults to `/login`.
   */
  readonly loginPage?: string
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

/**
 * The screen's words, already resolved in the page's language: `word(key,
 * values)` answers an `oauthConsent.*` key with its `{name}` placeholders
 * filled. The values are raw; every word is escaped where it is written.
 */
export type OAuthConsentWords = (key: string, values?: Readonly<Record<string, string>>) => string

/**
 * Reduce a redirect URI to the origin the browser will actually be sent to.
 *
 * The origin is the security-relevant part — `http://localhost:33418` is the
 * claim a user can evaluate, while the path is noise. A URI that will not
 * parse is shown verbatim rather than dropped: an unparseable destination is
 * information the user should have, and silently hiding it would leave the
 * screen naming nothing at all.
 */
const redirectOrigin = (uri: string): string => parseUrl(uri)?.host ?? uri

/** The standard OIDC scopes the screen describes in words (`oauthConsent.scope.<scope>`). */
const DESCRIBED_SCOPES: ReadonlySet<string> = new Set([
  'openid',
  'profile',
  'email',
  'offline_access',
])

/**
 * The words for the `console` scope, which depend on who is connecting: an
 * admin-tier account is told what it lists; anyone else is told it adds
 * nothing for her account.
 */
const consoleScopeLabel = (word: OAuthConsentWords, adminTier: boolean): string =>
  word(adminTier ? 'oauthConsent.scope.console.admin' : 'oauthConsent.scope.console.member')

/**
 * One requested scope: its description, and its raw name. An unknown scope is
 * shown by its raw name rather than hidden: a scope the screen cannot describe
 * is precisely the one a person most needs to see.
 */
const scopeLine = (scope: string, word: OAuthConsentWords, adminTier: boolean): string => {
  const label =
    scope === MCP_CONSOLE_SCOPE
      ? consoleScopeLabel(word, adminTier)
      : DESCRIBED_SCOPES.has(scope)
        ? word(`oauthConsent.scope.${scope}`)
        : scope
  return `<li><span class="scope-label">${escapeHtmlAttribute(label)}</span><code>${escapeHtmlAttribute(scope)}</code></li>`
}

/**
 * Whether every redirect URI of the client is on this computer (a loopback
 * `http` or `https` address), so any program on the device could claim it.
 */
const isLocalOnly = (redirectUris: ReadonlyArray<string>): boolean =>
  redirectUris.length > 0 &&
  redirectUris.every((uri) => {
    const parsed = URL.parse(uri)
    return (
      parsed !== null &&
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      isLoopbackHostname(parsed.hostname)
    )
  })

const documentStyles = (colors: OAuthConsentColors): string => {
  const background = colors.background ?? '#f6f7f9'
  const foreground = colors.foreground ?? '#111827'
  const primary = colors.primary ?? '#2563eb'
  return `
:root{--bg:${background};--fg:${foreground};--primary:${primary};--muted:#6b7280;--line:#e5e7eb;--surface:#ffffff}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:1.5rem;
background:var(--bg);color:var(--fg);
font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.5}
main{width:100%;max-width:30rem;background:var(--surface);border:1px solid var(--line);
border-radius:0.75rem;padding:1.75rem;box-shadow:0 1px 3px rgb(0 0 0 / 0.08)}
h1{margin:0 0 1.25rem;font-size:1.25rem;font-weight:600}
.origin{display:block;font-size:1.05rem;font-weight:600;word-break:break-all}
.identity{border:1px solid var(--line);border-radius:0.5rem;padding:0.875rem 1rem;margin-bottom:1.25rem}
.claimed{margin:0.35rem 0 0;font-size:0.875rem;color:var(--muted);word-break:break-word}
.badge{display:inline-block;margin-bottom:0.5rem;padding:0.125rem 0.5rem;border-radius:9999px;
font-size:0.75rem;font-weight:600;letter-spacing:0.02em;text-transform:uppercase}
.badge-unverified{background:#fef3c7;color:#92400e}
.identified{display:block;font-size:1.05rem;font-weight:600;word-break:break-all}
.returns{margin:0.6rem 0 0.15rem;font-size:0.8125rem;color:var(--muted)}
.local{margin:0.75rem 0 0;padding:0.5rem 0.75rem;border-radius:0.375rem;background:#fef3c7;
color:#92400e;font-size:0.8125rem}
.reach{margin:0 0 1.25rem;font-size:0.9375rem}
.reach p{margin:0 0 0.5rem}
.reach ul{margin:0}
.warning{margin:0.6rem 0 0;font-size:0.8125rem;color:var(--muted)}
h2{margin:0 0 0.5rem;font-size:0.8125rem;font-weight:600;text-transform:uppercase;
letter-spacing:0.04em;color:var(--muted)}
ul{list-style:none;margin:0 0 1.5rem;padding:0}
li{display:flex;align-items:baseline;justify-content:space-between;gap:0.75rem;
padding:0.5rem 0;border-bottom:1px solid var(--line);font-size:0.9375rem}
li:last-child{border-bottom:0}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:0.75rem;color:var(--muted)}
.actions{display:flex;gap:0.75rem}
button{flex:1;padding:0.625rem 1rem;border-radius:0.5rem;font-size:0.9375rem;font-weight:600;
cursor:pointer;border:1px solid var(--line);background:var(--surface);color:var(--fg)}
button.primary{background:var(--primary);border-color:var(--primary);color:#fff}
button[disabled]{opacity:0.6;cursor:progress}
.error{margin:1rem 0 0;font-size:0.875rem;color:#b91c1c}
.error:empty{display:none}
.manage{margin:1rem 0 0;font-size:0.8125rem;color:var(--muted)}
.manage a{color:inherit}
${ACCESS_STYLES}`
}

/** The palette the consent screen paints itself with. */
export interface OAuthConsentColors {
  readonly background?: string | undefined
  readonly foreground?: string | undefined
  readonly primary?: string | undefined
}

/**
 * The identity block — the security-load-bearing part of the screen.
 *
 * Order is deliberate: who vouches for the client first (the host serving its
 * metadata document, or `Unverified`), then the registered redirect origins at
 * full weight, then the self-asserted name as a quoted claim. A reader who
 * stops after the first two lines has still seen everything that cannot be
 * forged. Every client-supplied string is escaped, and none is ever written as
 * a link: the page offers nothing from the client to click.
 */
const renderIdentity = (client: OAuthConsentClient, word: OAuthConsentWords): string => {
  const origins = [...new Set(client.redirectUris.map(redirectOrigin))]
  const originMarkup = origins
    .map((origin) => `<span class="origin">${escapeHtmlAttribute(origin)}</span>`)
    .join('')
  const claimedName =
    client.name === undefined || client.name.length === 0
      ? ''
      : `<p class="claimed">${escapeHtmlAttribute(word('oauthConsent.callsItself', { name: client.name }))}</p>`
  const { identifiedBy } = client
  const voucher =
    identifiedBy === undefined
      ? `<span class="badge badge-unverified">${escapeHtmlAttribute(word('oauthConsent.unverified'))}</span>`
      : `<span class="identified">${escapeHtmlAttribute(word('oauthConsent.identifiedBy', { host: identifiedBy }))}</span>`
  const note =
    identifiedBy === undefined
      ? word('oauthConsent.unverifiedNote')
      : word('oauthConsent.identifiedNote', { host: identifiedBy })
  const local = isLocalOnly(client.redirectUris)
    ? `<p class="local" data-testid="oauth-consent-local-warning" role="note">${escapeHtmlAttribute(word('oauthConsent.localWarning'))}</p>`
    : ''
  return `<div class="identity">
${voucher}
<p class="returns">${escapeHtmlAttribute(word('oauthConsent.returnsTo'))}</p>
${originMarkup}
${claimedName}
<p class="warning">${escapeHtmlAttribute(note)}</p>
${local}
</div>`
}

/**
 * Who is connecting and what the client will reach: the account and its role,
 * then the tables this account can use and the manual automations it may
 * start, named. The client acts as the account through the app's AI tools, so
 * this, not the scope list, is what the person is granting.
 */
const renderReach = (request: OAuthConsentRequest, word: OAuthConsentWords): string => {
  const { account } = request
  const tables = request.aiTables
  const who =
    account === undefined
      ? ''
      : `<p data-testid="oauth-consent-account">${escapeHtmlAttribute(
          word('oauthConsent.account', { email: account.email ?? '', role: account.role })
        )}</p>`
  const what =
    tables === undefined
      ? ''
      : tables.length === 0
        ? `<p>${escapeHtmlAttribute(word('oauthConsent.reachNone'))}</p>`
        : `<p>${escapeHtmlAttribute(word('oauthConsent.reach'))}</p>
<ul data-testid="oauth-consent-tables">${tables
            .map((table) => `<li>${escapeHtmlAttribute(table)}</li>`)
            .join('')}</ul>`
  const automations = request.aiAutomations ?? []
  const starts =
    tables === undefined || automations.length === 0
      ? ''
      : `<p>${escapeHtmlAttribute(word('oauthConsent.reachAutomations'))}</p>
<ul data-testid="oauth-consent-automations">${automations
          .map((automation) => `<li>${escapeHtmlAttribute(automation)}</li>`)
          .join('')}</ul>`
  return `<div class="reach">
${who}
${what}
${starts}
</div>`
}

/** The client's own name, or the words for an application that gives itself none. */
const clientName = (client: OAuthConsentClient, word: OAuthConsentWords): string =>
  client.name === undefined || client.name.length === 0
    ? word('oauthConsent.unnamedClient')
    : client.name

/** The scopes the client asked for, under their heading; nothing when it asked for none. */
const renderScopes = (request: OAuthConsentRequest, word: OAuthConsentWords): string =>
  request.scopes.length === 0
    ? ''
    : `<h2>${escapeHtmlAttribute(word('oauthConsent.scopes'))}</h2>
<ul>${request.scopes
        .map((scope) => scopeLine(scope, word, request.account?.adminTier === true))
        .join('')}</ul>`

/** The values the page's script reads: the signed query, the sign-in page, the failure sentence. */
const renderScriptData = (request: OAuthConsentRequest, word: OAuthConsentWords): string =>
  `<script type="application/json" id="oauth-consent-query">${serializeJsonForScript(request.oauthQuery)}</script>
<script type="application/json" id="oauth-consent-sign-in">${serializeJsonForScript(request.loginPage ?? '/login')}</script>
<script type="application/json" id="oauth-consent-failed">${serializeJsonForScript(word('oauthConsent.failed'))}</script>`

/** The page's look and language. */
export interface OAuthConsentPage {
  readonly appName: string
  /** The document's language (`<html lang>`), the app's default. */
  readonly lang: string
  readonly word: OAuthConsentWords
  readonly colors?: OAuthConsentColors
}

/**
 * Render the complete, self-contained consent document.
 *
 * @param client - the requesting client, as stored, not as claimed
 * @param request - requested scopes, the signed query to hand back, the account and its reach
 * @param page - the app's name, the page's language and words, and the palette
 * @returns a complete HTML document
 */
export const renderOAuthConsentDocument = (
  client: OAuthConsentClient,
  request: OAuthConsentRequest,
  page: OAuthConsentPage
): string => {
  const { word } = page
  const text = (key: string, values?: Readonly<Record<string, string>>) =>
    escapeHtmlAttribute(word(key, values))
  return `<!DOCTYPE html>
<html lang="${escapeHtmlAttribute(page.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${text('oauthConsent.pageTitle', { app: page.appName })}</title>
<style>${documentStyles(page.colors ?? {})}</style>
</head>
<body>
<main>
<h1>${text('oauthConsent.title')}</h1>
${renderIdentity(client, word)}
${renderReach(request, word)}
${renderAccess(request, clientName(client, word), word)}
${renderScopes(request, word)}
<div class="actions">
<button type="button" id="oauth-consent-deny">${text('oauthConsent.deny')}</button>
<button type="button" id="oauth-consent-allow" class="primary">${text('oauthConsent.allow')}</button>
</div>
<p class="error" id="oauth-consent-error" role="alert"></p>
<p class="manage"><a href="/oauth/connected-apps">${text('oauthConsent.manageLater')}</a></p>
<noscript><p class="warning">${text('oauthConsent.noScript')}</p></noscript>
</main>
${renderScriptData(request, word)}
<script>${CONSENT_SCRIPT}</script>
</body>
</html>
`
}
