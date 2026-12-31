/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the OAuth consent document.
 *
 * The E2E spec proves the page renders and names the
 * registered origin for one realistic client. These cover the shapes a live
 * registration can produce but a single E2E run will not reach: an adversarial
 * client name, an attested client, several redirect URIs, an unparseable one.
 */

import { runInNewContext } from 'node:vm'
import { describe, expect, test } from 'bun:test'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { renderOAuthConsentDocument } from './oauth-consent-document'
import type { OAuthConsentPage } from './oauth-consent-document'

/** The page in English, its words from the engine's interface vocabulary. */
const page: OAuthConsentPage = {
  appName: 'crm',
  lang: 'en',
  word: (key, values = {}) => fillPlaceholders(resolveInterpreterString(key, 'en'), values),
}

const request = { scopes: ['openid', 'profile'], oauthQuery: 'client_id=abc&scope=openid' }

/** The consent page for a person of these organisations; without them, of an app serving none. */
const consentOf = (organizations?: ReadonlyArray<{ readonly id: string; readonly name: string }>) =>
  renderOAuthConsentDocument(
    { name: 'Claude', redirectUris: ['https://app.example.com/cb'] },
    { ...request, ...(organizations === undefined ? {} : { organizations }) },
    page
  )

/**
 * Run the page's own consent script against stand-ins for the DOM, `fetch`
 * and `window.location`, click Allow, and report where the page navigated.
 *
 * `/api/auth/oauth2/consent` answers `{ redirect: true, url }` and the
 * script assigns `url` to `window.location.href`. That `url` is built by the
 * authorization server from a REGISTERED redirect URI, so a hostile scheme
 * should never arrive — but assigning a `javascript:` URL runs it in this
 * origin, under the visitor's session, so the page checks the scheme itself
 * rather than trust the one value it would execute.
 */
const navigationAfterAllow = async (
  answeredUrl: string
): Promise<{ readonly href: string; readonly error: string }> => {
  const html = renderOAuthConsentDocument(
    { redirectUris: ['https://app.example.com/cb'] },
    { scopes: ['openid'], oauthQuery: 'client_id=abc&sig=xyz' },
    page
  )
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? ''
  const listeners = new Map<string, () => void>()
  const button = (id: string) => ({
    disabled: false,
    addEventListener: (_type: string, listener: () => void) => listeners.set(id, listener),
  })
  const nodes: Record<string, unknown> = {
    'oauth-consent-query': { textContent: JSON.stringify('client_id=abc&sig=xyz') },
    'oauth-consent-error': { textContent: '' },
    'oauth-consent-allow': button('allow'),
    'oauth-consent-deny': button('deny'),
  }
  const location = { href: 'about:consent', pathname: '/oauth2/consent', search: '?sig=xyz' }
  runInNewContext(script, {
    document: { getElementById: (id: string) => nodes[id] },
    window: { location },
    JSON,
    encodeURIComponent,
    fetch: () =>
      Promise.resolve({
        status: 200,
        json: () => Promise.resolve({ redirect: true, url: answeredUrl }),
      }),
  })
  listeners.get('allow')?.()
  await new Promise((resolve) => setTimeout(resolve, 0))
  const errorNode = nodes['oauth-consent-error'] as { readonly textContent: string }
  return { href: location.href, error: errorNode.textContent }
}

/** What the page says under the organisation chosen, to the end of its content. */
const grantOf = (html: string) =>
  html.match(/<div id="oauth-consent-grant" aria-live="polite">([\s\S]*?)<\/main>/)?.[1] ?? ''

/** The page for a client asking for the console scope, to an admin-tier account or not. */
const consoleRequest = (adminTier: boolean) =>
  renderOAuthConsentDocument(
    { redirectUris: ['https://app.example.com/cb'] },
    {
      scopes: ['openid', 'console'],
      oauthQuery: 'client_id=abc&scope=openid%20console',
      account: { email: 'claire@example.com', role: adminTier ? 'admin' : 'member', adminTier },
    },
    page
  )

describe('renderOAuthConsentDocument', () => {
  test('names the registered redirect origin, not the client-supplied name', () => {
    const html = renderOAuthConsentDocument(
      {
        name: 'Sovrium Official Sync',
        redirectUris: ['http://localhost:33418/callback'],
      },
      request,
      page
    )
    expect(html).toContain('localhost:33418')
  })

  test('marks a registered client unverified, and never calls a metadata-document client verified', () => {
    const registered = renderOAuthConsentDocument(
      { redirectUris: ['https://app.example.com/cb'] },
      request,
      page
    )
    expect(registered).toContain('<span class="badge badge-unverified">Unverified</span>')
    expect(registered).toContain('chose its own name')

    const identified = renderOAuthConsentDocument(
      { redirectUris: ['https://claude.ai/api/mcp/auth_callback'], identifiedBy: 'claude.ai' },
      request,
      page
    )
    expect(identified).toContain('Identified by claude.ai')
    expect(identified).not.toContain('badge-unverified">')
    expect(identified).not.toContain('chose its own name')
    expect(identified).not.toMatch(/(?<!un)verified/i)
  })

  test('escapes a hostile host and name from a metadata document', () => {
    const html = renderOAuthConsentDocument(
      {
        name: '"><img src=x onerror=alert(1)>',
        redirectUris: ['javascript:alert(1)'],
        identifiedBy: '<b>evil</b>',
      },
      request,
      page
    )
    expect(html).not.toContain('<img src=x')
    expect(html).not.toContain('<b>evil</b>')
    expect(html).not.toMatch(/href="javascript:/i)
    expect(html).toContain('&lt;b&gt;evil&lt;/b&gt;')
  })

  test('warns when every redirect is on this computer, and only then', () => {
    const local = renderOAuthConsentDocument(
      { redirectUris: ['http://127.0.0.1:33418/cb', 'http://localhost:33418/cb'] },
      request,
      page
    )
    expect(local).toContain('data-testid="oauth-consent-local-warning"')
    const mixed = renderOAuthConsentDocument(
      { redirectUris: ['http://127.0.0.1:33418/cb', 'https://app.example.com/cb'] },
      request,
      page
    )
    expect(mixed).not.toContain('oauth-consent-local-warning')
  })

  test('names the account, its role and the tables open to AI', () => {
    const html = renderOAuthConsentDocument(
      { redirectUris: ['https://app.example.com/cb'] },
      {
        ...request,
        account: { email: 'margaux@example.com', role: 'member' },
        aiTables: ['deals', 'contacts'],
      },
      page
    )
    expect(html).toContain('margaux@example.com')
    expect(html).toContain('member')
    expect(html).toContain('<li>deals</li><li>contacts</li>')
  })

  test('words the console scope for an administrator, and tells anyone else it adds nothing', () => {
    const admin = consoleRequest(true)
    const member = consoleRequest(false)
    expect(admin).toContain('people, sign-ins, activity and settings, read only')
    expect(admin).not.toContain('Your account gets nothing more.')
    expect(member).toContain('Your account gets nothing more.')
    expect(member).not.toContain('read only')
    expect(admin).toContain('<code>console</code>')
  })

  test('says the client acts as the account even when no table is open to it', () => {
    const html = renderOAuthConsentDocument(
      { redirectUris: ['https://app.example.com/cb'] },
      { ...request, account: { email: 'a@example.com', role: 'viewer' }, aiTables: [] },
      page
    )
    expect(html).toContain('act as your account')
  })

  test('claims no reach when the app serves no AI tools', () => {
    const html = renderOAuthConsentDocument(
      { redirectUris: ['https://app.example.com/cb'] },
      { ...request, account: { email: 'a@example.com', role: 'member' } },
      page
    )
    expect(html).toContain('a@example.com')
    expect(html).not.toContain('AI tools')
    expect(html).not.toContain('oauth-consent-tables')
  })

  test('writes the page in its language, with an author word in place', () => {
    const french: OAuthConsentPage = {
      appName: 'crm',
      lang: 'fr',
      word: (key, values = {}) =>
        fillPlaceholders(
          resolveInterpreterString(key, 'fr', {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
            translations: { fr: { 'sovrium.oauthConsent.allow': 'Donner l’accès' } },
          }),
          values
        ),
    }
    const html = renderOAuthConsentDocument(
      { redirectUris: ['https://app.example.com/cb'] },
      request,
      french
    )
    expect(html).toContain('<html lang="fr">')
    expect(html).toContain('>Refuser</button>')
    expect(html).toContain('>Donner l’accès</button>')
  })

  test('escapes a client name carrying markup rather than rendering it', () => {
    const html = renderOAuthConsentDocument(
      {
        name: '<script>alert(1)</script>',
        redirectUris: ['https://evil.example.com/cb'],
      },
      request,
      page
    )
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;')
    // The real destination is still on screen — escaping the name must not cost
    // the identity the screen exists to show.
    expect(html).toContain('evil.example.com')
  })

  test('shows every distinct registered origin, deduplicated', () => {
    const html = renderOAuthConsentDocument(
      {
        redirectUris: [
          'http://127.0.0.1:33418/cb',
          'http://127.0.0.1:33418/other',
          'https://app.example.com/cb',
        ],
      },
      request,
      page
    )
    expect(html.match(/127\.0\.0\.1:33418/g)).toHaveLength(1)
    expect(html).toContain('app.example.com')
  })

  test('shows an unparseable redirect URI verbatim rather than dropping it', () => {
    const html = renderOAuthConsentDocument({ redirectUris: ['not a url at all'] }, request, page)
    expect(html).toContain('not a url at all')
  })

  test('carries the signed query through as JSON the page can hand back', () => {
    const html = renderOAuthConsentDocument(
      { redirectUris: ['https://app.example.com/cb'] },
      { scopes: [], oauthQuery: 'client_id=abc&sig=xyz&exp=1' },
      page
    )
    // A `<script>` body is raw text: the browser never decodes entities in it,
    // so `JSON.parse(node.textContent)` must read the query back exactly. An
    // HTML-escaped body (`&quot;…&amp;…`) would throw there and leave both
    // buttons dead.
    const body = html.match(
      /<script type="application\/json" id="oauth-consent-query">(.*?)<\/script>/
    )
    expect(JSON.parse(body?.[1] ?? '')).toBe('client_id=abc&sig=xyz&exp=1')
  })

  test('cannot be broken out of by a query carrying a closing script tag', () => {
    const html = renderOAuthConsentDocument(
      { redirectUris: ['https://app.example.com/cb'] },
      { scopes: [], oauthQuery: 'state=</script><script>alert(1)</script>' },
      page
    )
    expect(html).not.toContain('</script><script>alert(1)')
    const body = html.match(
      /<script type="application\/json" id="oauth-consent-query">(.*?)<\/script>/
    )
    expect(JSON.parse(body?.[1] ?? '')).toBe('state=</script><script>alert(1)</script>')
  })

  test('follows the redirect the consent endpoint answers with', async () => {
    // The positive control: without it, every « never navigates » below would
    // pass against a script that never navigates at all.
    const outcome = await navigationAfterAllow('https://app.example.com/cb?code=abc&state=s1')
    expect(outcome.href).toBe('https://app.example.com/cb?code=abc&state=s1')
  })

  test('also follows a native-app redirect on a custom scheme', async () => {
    // RFC 8252 § 7.1: a native client registers a private-use scheme. The
    // check refuses the schemes that EXECUTE, not every scheme but http(s).
    const outcome = await navigationAfterAllow('com.example.app:/oauth2redirect?code=abc')
    expect(outcome.href).toBe('com.example.app:/oauth2redirect?code=abc')
  })

  test.each([
    'javascript:alert(document.cookie)',
    'JavaScript:alert(1)',
    ' javascript:alert(1)',
    'java\tscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
  ])('never navigates to an executable URL (%p) and says the authorization failed', async (url) => {
    const outcome = await navigationAfterAllow(url)
    expect(outcome.href).toBe('about:consent')
    expect(outcome.error).toBe(
      'The authorization did not go through. Try again, or start over from the application.'
    )
  })

  test('never reads an empty scope list as no access', () => {
    const html = renderOAuthConsentDocument(
      { redirectUris: ['https://app.example.com/cb'] },
      { scopes: [], oauthQuery: '' },
      page
    )
    expect(html).not.toContain('No additional access requested')
    expect(html).not.toContain('It also asks to')
  })

  test.each([
    ['/account/sign-in', '/account/sign-in'],
    [undefined, '/login'],
  ])(
    'sends a browser whose session ended to the sign-in page %p, with the way back',
    async (loginPage, expected) => {
      const outcome = await navigationAfterSessionEnded(
        loginPage === undefined ? undefined : JSON.stringify(loginPage)
      )
      expect(outcome).toBe(`${expected}?callbackURL=%2Foauth%2Fconsent%3Fsig%3Dxyz`)
    }
  )

  test.each(['"https://evil.example/login"', '"//evil.example"', '"/\\\\evil.example"', '42'])(
    'never follows a sign-in page that is not a path on this app (%p)',
    async (node) => {
      const outcome = await navigationAfterSessionEnded(node)
      expect(outcome).toBe('/login?callbackURL=%2Foauth%2Fconsent%3Fsig%3Dxyz')
    }
  )

  test('names the one organisation of a person, offers several, and nothing to allow with none', () => {
    const north = { id: 'org-1', name: 'Atelier <Nord>' }
    const south = { id: 'org-2', name: 'Atelier Sud' }

    expect(consentOf()).not.toContain('data-testid="oauth-consent-organization"')
    expect(consentOf()).toContain('id="oauth-consent-allow"')

    expect(consentOf([north])).toContain('data-organization="org-1"')
    expect(consentOf([north])).toContain('Atelier &lt;Nord&gt;')
    expect(consentOf([north])).not.toContain('type="radio" name="oauth-consent-organization"')

    const several = consentOf([north, south])
    expect(several.match(/name="oauth-consent-organization"/g)).toHaveLength(2)
    expect(several).not.toContain('data-organization=')

    expect(consentOf([])).toContain('data-testid="oauth-consent-no-organization"')
    expect(consentOf([])).not.toContain('id="oauth-consent-allow"')
    expect(consentOf([])).toContain('id="oauth-consent-deny"')
  })

  test('says what the client may do under the organisation chosen, and nothing before one is', () => {
    const several = {
      ...request,
      organizations: [
        { id: 'org-1', name: 'Atelier Nord' },
        { id: 'org-2', name: 'Atelier Sud' },
      ],
    }
    const client = { redirectUris: ['https://app.example.com/cb'] }

    const chosen = renderOAuthConsentDocument(
      client,
      { ...several, shownOrganization: 'org-2', aiTables: ['contracts'], access: 'ask' },
      page
    )
    expect(chosen).toMatch(/value="org-2" autocomplete="off" checked>/)
    expect(chosen.match(/value="org-\d" autocomplete="off" checked>/g)).toHaveLength(1)
    expect(grantOf(chosen)).toContain('<li>contracts</li>')
    expect(grantOf(chosen)).toContain('id="oauth-consent-access-read"')

    const unchosen = renderOAuthConsentDocument(client, several, page)
    expect(unchosen).toContain('<div id="oauth-consent-grant" aria-live="polite"></div>')
    expect(unchosen).not.toContain('id="oauth-consent-access-read"')
    expect(unchosen).not.toContain(' checked>')

    // One organisation, or none served: no choice is offered.
    expect(consentOf([{ id: 'org-1', name: 'Atelier Nord' }])).not.toContain('oauth-consent-grant"')
    expect(consentOf()).not.toContain('id="oauth-consent-grant"')
  })

  test('serializes the configured sign-in page beside the signed query', () => {
    const html = renderOAuthConsentDocument(
      { redirectUris: ['https://app.example.com/cb'] },
      { scopes: [], oauthQuery: '', loginPage: '/account/sign-in' },
      page
    )
    expect(html).toContain(
      '<script type="application/json" id="oauth-consent-sign-in">"/account/sign-in"</script>'
    )
  })
})

/**
 * Run the consent script with the consent endpoint answering 401 (the session
 * ended), with `signInNode` as the raw text of the sign-in JSON node (absent
 * when `undefined`), and report where the page navigated.
 */
async function navigationAfterSessionEnded(signInNode: string | undefined): Promise<string> {
  const html = renderOAuthConsentDocument(
    { redirectUris: ['https://app.example.com/cb'] },
    { scopes: ['openid'], oauthQuery: 'sig=xyz' },
    page
  )
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? ''
  const listeners = new Map<string, () => void>()
  const button = (id: string) => ({
    disabled: false,
    addEventListener: (_type: string, listener: () => void) => listeners.set(id, listener),
  })
  const nodes: Record<string, unknown> = {
    'oauth-consent-query': { textContent: JSON.stringify('sig=xyz') },
    'oauth-consent-error': { textContent: '' },
    'oauth-consent-allow': button('allow'),
    'oauth-consent-deny': button('deny'),
    ...(signInNode === undefined ? {} : { 'oauth-consent-sign-in': { textContent: signInNode } }),
  }
  const location = { href: 'about:consent', pathname: '/oauth/consent', search: '?sig=xyz' }
  runInNewContext(script, {
    document: { getElementById: (id: string) => nodes[id] },
    window: { location },
    JSON,
    encodeURIComponent,
    fetch: () => Promise.resolve({ status: 401, json: () => Promise.resolve({}) }),
  })
  listeners.get('allow')?.()
  await new Promise((resolve) => setTimeout(resolve, 0))
  return location.href
}
