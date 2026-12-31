/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withConsoleSignInLink, withConsoleSignedInWays } from './console-sign-in-link'

const link = { loginPath: '/_admin/login', label: 'Sign in' }

describe('withConsoleSignInLink', () => {
  test('adds one link to the sign-in page at the end of <main>', () => {
    const html = withConsoleSignInLink('<body><main><h1>404</h1></main></body>', link)
    expect(html.match(/<a /g)).toHaveLength(1)
    expect(html).toContain('href="/_admin/login">Sign in</a>')
    expect(html.indexOf('Sign in')).toBeLessThan(html.indexOf('</main>'))
  })

  test('falls back to the end of <body>, then to the end of the document', () => {
    expect(withConsoleSignInLink('<body><p>x</p></body>', link)).toMatch(/Sign in<\/a>.*<\/body>$/s)
    expect(withConsoleSignInLink('<p>x</p>', link)).toMatch(/<\/script>$/)
  })

  test('the server bytes never carry an address, and the script names it encoded', () => {
    const html = withConsoleSignInLink('<main></main>', link)
    expect(html).not.toContain('next=/')
    expect(html).toContain('"?next="+encodeURIComponent(location.pathname+location.search)')
  })

  test('escapes the label and keeps the script literal unclosable', () => {
    const html = withConsoleSignInLink('<main></main>', {
      loginPath: '/_admin/login</script>',
      label: '<b>Sign in</b>',
    })
    expect(html).toContain('&lt;b&gt;Sign in&lt;/b&gt;')
    expect(html).not.toContain('login</script>')
  })
})

describe('withConsoleSignedInWays', () => {
  const ways = { toAppLabel: 'Go to the app', signOutLabel: 'Sign out' }

  test('offers the app root and a sign-out button, never a sign-in link', () => {
    const html = withConsoleSignedInWays('<body><main><h1>404</h1></main></body>', ways)
    expect(html).toContain('href="/">Go to the app</a>')
    expect(html).toMatch(/<button type="button"[^>]*>Sign out<\/button>/)
    expect(html).not.toContain('/_admin')
    expect(html).not.toContain('Sign in')
    expect(html.indexOf('Sign out')).toBeLessThan(html.indexOf('</main>'))
  })

  test('escapes both labels', () => {
    const html = withConsoleSignedInWays('<main></main>', {
      toAppLabel: '<i>app</i>',
      signOutLabel: '<i>out</i>',
    })
    expect(html).toContain('&lt;i&gt;app&lt;/i&gt;')
    expect(html).toContain('&lt;i&gt;out&lt;/i&gt;')
  })
})
