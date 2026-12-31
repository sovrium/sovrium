/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { connectionLine, nameConnections, planConnections } from './connection-service'
import type { ConnectionCall, LibraryConnection } from './app-call-service'

const GOOGLE: LibraryConnection = {
  env: ['GOOGLE_CLIENT_SECRET', 'GOOGLE_CLIENT_ID'],
  operations: { 'send-email': ['userId', 'raw'] },
  built: ['send-email'],
  entry: (name, extra) => ({ name, type: 'oauth2', extra }),
  oauthApp: 'https://developers.google.com/identity/protocols/oauth2/web-server',
}
const LEMLIST: LibraryConnection = {
  env: ['LEMLIST_API_KEY'],
  operations: { 'post-hooks': ['targetUrl'] },
  built: [],
  entry: (name, extra) => ({ name, type: 'basic', extra }),
}
const LIBRARY: Readonly<Record<string, LibraryConnection>> = { google: GOOGLE, lemlist: LEMLIST }
const connection = (slug: string) => LIBRARY[slug]

const gmail = (credential?: string): ConnectionCall => ({
  origin: 'library',
  slug: 'google',
  operation: 'send-email',
  ...(credential === undefined ? {} : { credential }),
})

describe('nameConnections', () => {
  test('names each credential of an app in order of first appearance', () => {
    const { naming } = nameConnections([gmail('n8n:g:7'), gmail('n8n:g:8'), gmail('n8n:g:7')], {
      connection,
    })
    expect(naming(gmail('n8n:g:7'))).toBe('google')
    expect(naming(gmail('n8n:g:8'))).toBe('google-2')
  })

  test('a step with no credential shares the first one', () => {
    const { naming } = nameConnections([gmail('n8n:g:7'), gmail()], { connection })
    expect(naming(gmail())).toBe('google')
  })

  test("reuses the library's own fragment, and skips a name the operator wrote", () => {
    const reused = nameConnections([gmail('a'), gmail('b')], {
      connection,
      existing: (name) => (name === 'google' ? { library: 'google' } : undefined),
    })
    expect(reused.assigned.map((one) => `${one.name}:${String(one.reused)}`)).toEqual([
      'google:true',
      'google-2:false',
    ])
    const skipped = nameConnections([gmail('a')], {
      connection,
      existing: (name) => (name === 'google' ? {} : undefined),
    })
    expect(skipped.naming(gmail('a'))).toBe('google-2')
  })

  test('an inline connection an earlier import wrote is reused', () => {
    const dropbox: ConnectionCall = {
      origin: 'catalogue',
      slug: 'dropbox',
      operation: 'upload-file',
    }
    const { assigned } = nameConnections([dropbox], {
      connection,
      existing: (name) => (name === 'dropbox' ? {} : undefined),
    })
    expect(assigned[0]).toMatchObject({ name: 'dropbox', reused: true })
  })
})

describe('planConnections', () => {
  test('a library connection keeps what it builds and appends the generated operations called', () => {
    const [lemlist] = planConnections(
      [{ origin: 'library', slug: 'lemlist', operation: 'post-hooks', credential: 'zapier:6' }],
      { connection }
    )
    expect(lemlist).toMatchObject({
      name: 'lemlist',
      origin: 'library',
      operations: ['post-hooks'],
      extra: ['post-hooks'],
      entry: { name: 'lemlist', extra: ['post-hooks'] },
      env: ['LEMLIST_API_KEY'],
      sourceCredential: 'zapier:6',
    })
  })

  test('lists catalogue and skeleton connections with their env, sorted by name', () => {
    const planned = planConnections(
      [
        gmail('n8n:g:7'),
        { origin: 'skeleton', slug: 'app25273', credential: 'zapier:7' },
        { origin: 'catalogue', slug: 'pdffiller' },
      ],
      { connection }
    )
    expect(planned.map(connectionLine)).toEqual([
      {
        name: 'app25273',
        origin: 'skeleton',
        reused: false,
        operations: [],
        env: ['APP25273_BASE_URL', 'APP25273_TOKEN'],
        sourceCredential: 'zapier:7',
      },
      {
        name: 'google',
        library: 'google',
        origin: 'library',
        reused: false,
        operations: ['send-email'],
        env: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
        oauthApp: 'https://developers.google.com/identity/protocols/oauth2/web-server',
        sourceCredential: 'n8n:g:7',
      },
      {
        name: 'pdffiller',
        origin: 'catalogue',
        reused: false,
        operations: [],
        env: ['PDFFILLER_API_TOKEN'],
      },
    ])
  })
})
