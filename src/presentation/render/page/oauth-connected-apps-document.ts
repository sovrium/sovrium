/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The connected apps page document: the AI clients a person connected to her
 * account, each with who vouches for it, when she connected it, when it last
 * obtained access, the role it acts as and the tables it reaches, what it may
 * do (read only, or read and change) with a menu that changes it (asking
 * first before widening), and a button that disconnects it after asking.
 *
 * A client is described exactly as the consent screen described it: a client
 * known by its metadata document reads "Identified by" the host serving it, a
 * registered client reads `Unverified` beside the address it registered, and
 * nothing is called verified. Every client-supplied string is escaped, and
 * none is written as a link.
 */

import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { serializeJsonForScript } from '@/domain/kernel/sanitize/json-script-serialization'
import { CONNECTED_APPS_SCRIPT } from './oauth-connected-apps-script'
import type { OAuthConsentColors, OAuthConsentWords } from './oauth-consent-document'

/** One connection, as the account API answers it. */
export interface ConnectedAppView {
  readonly id: string
  readonly name: string | null
  readonly identifiedBy: string | null
  readonly redirectOrigin: string | null
  readonly connectedAt: string
  readonly lastActiveAt: string | null
  readonly role: string
  /** The tables it reaches through the AI tools; `undefined` when the app serves none. */
  readonly tables: ReadonlyArray<string> | undefined
  /** The manual automations it may start through the AI tools. */
  readonly automations: ReadonlyArray<string>
  /** What it may do: read only, or read and change. */
  readonly access: 'read' | 'full'
  /** The organisations it works in, in an app serving several; absent elsewhere. */
  readonly organizations?: ReadonlyArray<string> | undefined
}

/** The page's look, language and the sign-in page a lapsed session is sent to. */
export interface ConnectedAppsPage {
  readonly appName: string
  readonly lang: string
  readonly word: OAuthConsentWords
  readonly colors?: OAuthConsentColors
  readonly loginPage: string
}

const documentStyles = (colors: OAuthConsentColors): string => {
  const background = colors.background ?? '#f6f7f9'
  const foreground = colors.foreground ?? '#111827'
  const primary = colors.primary ?? '#2563eb'
  return `
:root{--bg:${background};--fg:${foreground};--primary:${primary};--muted:#6b7280;--line:#e5e7eb;--surface:#ffffff}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;justify-content:center;padding:2rem 1.5rem;
background:var(--bg);color:var(--fg);
font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.5}
main{width:100%;max-width:40rem}
h1{margin:0 0 0.5rem;font-size:1.375rem;font-weight:600}
.intro{margin:0 0 1.5rem;color:var(--muted);font-size:0.9375rem}
.app{background:var(--surface);border:1px solid var(--line);border-radius:0.75rem;padding:1.25rem;
margin-bottom:1rem}
.app-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0.75rem;margin-bottom:0.5rem}
.name{font-size:1.05rem;font-weight:600;overflow-wrap:break-word;min-width:0}
.badge{display:inline-block;padding:0.125rem 0.5rem;border-radius:9999px;font-size:0.75rem;
font-weight:600;letter-spacing:0.02em;text-transform:uppercase;background:#fef3c7;color:#92400e}
.meta{margin:0.25rem 0;font-size:0.875rem;color:var(--muted);overflow-wrap:break-word}
.reach{margin:0.75rem 0 0;font-size:0.875rem}
ul{list-style:none;margin:0.35rem 0 0;padding:0;display:flex;flex-wrap:wrap;gap:0.375rem}
li{padding:0.125rem 0.5rem;border:1px solid var(--line);border-radius:0.375rem;font-size:0.8125rem}
button{padding:0.5rem 0.875rem;border-radius:0.5rem;font-size:0.875rem;font-weight:600;cursor:pointer;
border:1px solid var(--line);background:var(--surface);color:var(--fg)}
button.danger{background:#b91c1c;border-color:#b91c1c;color:#fff}
button[disabled]{opacity:0.6;cursor:progress}
.empty{background:var(--surface);border:1px dashed var(--line);border-radius:0.75rem;padding:1.25rem;
color:var(--muted)}
dialog{border:1px solid var(--line);border-radius:0.75rem;padding:1.5rem;max-width:26rem;color:var(--fg)}
dialog h2{margin:0 0 0.5rem;font-size:1.125rem}
dialog p{margin:0 0 1rem;font-size:0.9375rem}
.actions{display:flex;justify-content:flex-end;gap:0.75rem}
.error{margin:0.75rem 0 0;font-size:0.875rem;color:#b91c1c}
.error:empty{display:none}
.warning{font-size:0.8125rem;color:var(--muted)}
.head-actions{display:flex;gap:0.5rem;position:relative}
.access{display:inline-block;margin:0.25rem 0;padding:0.125rem 0.5rem;border-radius:9999px;
font-size:0.8125rem;font-weight:600;border:1px solid var(--line)}
[role="menu"]{position:absolute;right:0;top:100%;z-index:1;margin-top:0.25rem;min-width:12rem;
background:var(--surface);border:1px solid var(--line);border-radius:0.5rem;padding:0.25rem;
box-shadow:0 4px 12px rgb(0 0 0 / 0.12)}
[role="menu"][hidden]{display:none}
[role="menuitemradio"]{display:block;width:100%;text-align:left;border:0;font-weight:500}
[role="menuitemradio"][aria-checked="true"]::before{content:"✓ "}
`
}

/** The host of an origin, as the consent screen shows an address. */
const hostOf = (origin: string): string => URL.parse(origin)?.host ?? origin

/** Who vouches for the client: the host serving its document, or `Unverified` and its address. */
const renderVoucher = (app: ConnectedAppView, word: OAuthConsentWords): string => {
  if (app.identifiedBy !== null) {
    return `<p class="meta">${escapeHtmlAttribute(word('oauthConnectedApps.identifiedBy', { host: app.identifiedBy }))}</p>`
  }
  const returnsTo =
    app.redirectOrigin === null
      ? ''
      : `<p class="meta">${escapeHtmlAttribute(word('oauthConnectedApps.returnsTo', { origin: hostOf(app.redirectOrigin) }))}</p>`
  return `<p class="meta"><span class="badge">${escapeHtmlAttribute(word('oauthConnectedApps.unverified'))}</span></p>${returnsTo}`
}

/** A `<time>` whose text the script rewrites in the reader's own time. */
const time = (testId: string, iso: string): string =>
  `<time data-testid="${testId}" datetime="${escapeHtmlAttribute(iso)}">${escapeHtmlAttribute(iso.slice(0, 16).replace('T', ' '))} UTC</time>`

/** The manual automations the client may start as her, when there are any. */
const renderAutomations = (app: ConnectedAppView, word: OAuthConsentWords): string => {
  if (app.automations.length === 0) return ''
  const items = app.automations
    .map((automation) => `<li>${escapeHtmlAttribute(automation)}</li>`)
    .join('')
  return `<p class="reach">${escapeHtmlAttribute(word('oauthConnectedApps.reachAutomations'))}</p>
<ul data-testid="connected-app-automations">${items}</ul>`
}

/** The organisations the client works in, whichever one she works in now. */
const renderOrganizations = (app: ConnectedAppView, word: OAuthConsentWords): string =>
  app.organizations === undefined
    ? ''
    : `<p class="meta" data-testid="connected-app-organization">${escapeHtmlAttribute(word('oauthConnectedApps.organization', { organizations: app.organizations.join(', ') }))}</p>`

/** What the client reaches as her: her role, then the tables and automations, when the app serves AI tools. */
const renderReach = (app: ConnectedAppView, word: OAuthConsentWords): string => {
  const role = `<p class="meta">${escapeHtmlAttribute(word('oauthConnectedApps.role', { role: app.role }))}</p>`
  if (app.tables === undefined) return role
  if (app.tables.length === 0) {
    return `${role}<p class="reach">${escapeHtmlAttribute(word('oauthConnectedApps.reachNone'))}</p>${renderAutomations(app, word)}`
  }
  const items = app.tables.map((table) => `<li>${escapeHtmlAttribute(table)}</li>`).join('')
  return `${role}<p class="reach">${escapeHtmlAttribute(word('oauthConnectedApps.reach'))}</p>
<ul data-testid="connected-app-tables">${items}</ul>${renderAutomations(app, word)}`
}

/** The two words of what a connection may do, by its access. */
const ACCESS_WORD = {
  read: 'oauthConnectedApps.accessRead',
  full: 'oauthConnectedApps.accessFull',
} as const

/** The menu that changes what a connection may do: one radio item per access. */
const renderAccessMenu = (app: ConnectedAppView, word: OAuthConsentWords): string => {
  const item = (access: 'read' | 'full') =>
    `<button type="button" role="menuitemradio" data-access="${access}" aria-checked="${String(app.access === access)}">${escapeHtmlAttribute(word(ACCESS_WORD[access]))}</button>`
  const menuId = `connected-app-menu-${escapeHtmlAttribute(app.id)}`
  return `<button type="button" data-change-access aria-haspopup="menu" aria-expanded="false" aria-controls="${menuId}">${escapeHtmlAttribute(word('oauthConnectedApps.changeAccess'))}</button>
<div role="menu" id="${menuId}" hidden>${item('read')}${item('full')}</div>`
}

/** One connection's card. */
const renderApp = (app: ConnectedAppView, word: OAuthConsentWords): string => {
  const name = app.name ?? word('oauthConnectedApps.unnamed')
  const lastActive =
    app.lastActiveAt === null
      ? escapeHtmlAttribute(word('oauthConnectedApps.lastActiveUnknown'))
      : time('connected-app-last-active', app.lastActiveAt)
  return `<section class="app" data-testid="connected-app" data-connection-id="${escapeHtmlAttribute(app.id)}" data-connection-name="${escapeHtmlAttribute(name)}">
<div class="app-head"><span class="name">${escapeHtmlAttribute(name)}</span>
<div class="head-actions">${renderAccessMenu(app, word)}
<button type="button" data-disconnect>${escapeHtmlAttribute(word('oauthConnectedApps.disconnect'))}</button></div></div>
<p><span class="access" data-testid="connected-app-access" data-access="${app.access}">${escapeHtmlAttribute(word(ACCESS_WORD[app.access]))}</span></p>
${renderVoucher(app, word)}
<p class="meta">${escapeHtmlAttribute(word('oauthConnectedApps.connectedAt'))} ${time('connected-app-connected-at', app.connectedAt)} · ${escapeHtmlAttribute(word('oauthConnectedApps.lastActive'))} ${lastActive}</p>
${renderOrganizations(app, word)}
${renderReach(app, word)}
</section>`
}

/** The question asked before a disconnect, one for the page. */
const renderDialog = (
  word: OAuthConsentWords
): string => `<dialog id="connected-apps-confirm" role="alertdialog" aria-labelledby="connected-apps-confirm-title" aria-describedby="connected-apps-confirm-body">
<h2 id="connected-apps-confirm-title"></h2>
<p id="connected-apps-confirm-body">${escapeHtmlAttribute(word('oauthConnectedApps.confirmBody'))}</p>
<div class="actions">
<button type="button" id="connected-apps-cancel">${escapeHtmlAttribute(word('oauthConnectedApps.cancel'))}</button>
<button type="button" id="connected-apps-confirm-disconnect" class="danger">${escapeHtmlAttribute(word('oauthConnectedApps.disconnect'))}</button>
</div>
<p class="error" id="connected-apps-error" role="alert"></p>
</dialog>
<dialog id="connected-apps-widen" role="alertdialog" aria-labelledby="connected-apps-widen-title" aria-describedby="connected-apps-widen-body">
<h2 id="connected-apps-widen-title"></h2>
<p id="connected-apps-widen-body">${escapeHtmlAttribute(word('oauthConnectedApps.widenBody'))}</p>
<div class="actions">
<button type="button" id="connected-apps-widen-cancel">${escapeHtmlAttribute(word('oauthConnectedApps.cancel'))}</button>
<button type="button" id="connected-apps-widen-confirm" class="danger">${escapeHtmlAttribute(word('oauthConnectedApps.widenConfirm'))}</button>
</div>
<p class="error" id="connected-apps-widen-error" role="alert"></p>
</dialog>`

/**
 * Render the complete, self-contained connected apps document.
 *
 * @param apps - the signed-in person's connections, newest first
 * @param page - the app's name, the page's language and words, the palette and the sign-in page
 * @returns a complete HTML document
 */
export const renderConnectedAppsDocument = (
  apps: ReadonlyArray<ConnectedAppView>,
  page: ConnectedAppsPage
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
<title>${text('oauthConnectedApps.pageTitle', { app: page.appName })}</title>
<style>${documentStyles(page.colors ?? {})}</style>
</head>
<body>
<main>
<h1>${text('oauthConnectedApps.title')}</h1>
<p class="intro">${text('oauthConnectedApps.intro')}</p>
${apps.map((app) => renderApp(app, word)).join('\n')}
<p class="empty" data-testid="connected-apps-empty"${apps.length > 0 ? ' hidden' : ''}>${text('oauthConnectedApps.empty')}</p>
<noscript><p class="warning">${text('oauthConnectedApps.noScript')}</p></noscript>
</main>
${renderDialog(word)}
<script type="application/json" id="connected-apps-sign-in">${serializeJsonForScript(page.loginPage)}</script>
<script type="application/json" id="connected-apps-confirm-template">${serializeJsonForScript(
    word('oauthConnectedApps.confirmTitle', { name: '{name}' })
  )}</script>
<script type="application/json" id="connected-apps-failed">${serializeJsonForScript(
    word('oauthConnectedApps.failed')
  )}</script>
<script type="application/json" id="connected-apps-access-words">${serializeJsonForScript({
    read: word(ACCESS_WORD.read),
    full: word(ACCESS_WORD.full),
    widenTitle: word('oauthConnectedApps.widenTitle', { name: '{name}' }),
    failed: word('oauthConnectedApps.accessFailed'),
  })}</script>
<script>${CONNECTED_APPS_SCRIPT}</script>
</body>
</html>
`
}
