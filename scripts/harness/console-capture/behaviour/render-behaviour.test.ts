/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { exploreTotalsOf, hasEntry, withRole, type PageBehaviour } from './explore-record'
import { renderBehaviour } from './render-behaviour'

const page: PageBehaviour = {
  page: '/users',
  host: 'kitchen-sink',
  dataset: 'seeded',
  roles: [
    {
      role: 'admin',
      items: [
        {
          key: 'button:invite',
          role: 'button',
          name: 'Invite',
          verdict: 'dialog',
          opened: ['Invite a teammate'],
          requests: [],
          errors: { console: [], page: [] },
          evidence: {
            before: 'captures/explore/admin/users/button-invite/before.png',
            after: 'captures/explore/admin/users/button-invite/after.png',
          },
          durationMs: 10,
        },
        {
          key: 'button:export',
          role: 'button',
          name: 'Export',
          verdict: 'nothing',
          opened: [],
          requests: [],
          errors: { console: [], page: [] },
          durationMs: 10,
        },
        {
          key: 'button:copy',
          role: 'button',
          name: 'Copy',
          verdict: 'clipboard',
          opened: [],
          requests: [],
          errors: { console: [], page: [] },
          signals: {
            urlAfter: 'http://h/_admin/users',
            documentLoads: 0,
            pixelDiff: 0.0123,
            popups: [],
            fileChoosers: 0,
            clipboardWrites: 1,
            downloads: [],
            requestsByType: { fetch: 2, xhr: 0, document: 0, other: 1 },
            why: ['clipboard', 'pixels', 'requests'],
          },
          durationMs: 10,
        },
        {
          key: 'button:sign-out',
          role: 'menuitem',
          name: 'Sign out',
          verdict: 'not-executed',
          notExecuted: 'ends-session',
          opened: [],
          requests: [],
          errors: { console: [], page: [] },
          durationMs: 0,
        },
      ],
      forms: [
        {
          form: 'Invite a teammate',
          run: 'bad-email',
          field: 'email',
          verdict: 'inline',
          refusedBy: 'native',
          fieldErrors: ['email'],
          alerts: [],
        },
        {
          form: 'Invite a teammate',
          run: 'valid',
          verdict: 'nav',
          fieldErrors: [],
          alerts: [],
          request: { method: 'POST', path: '/api/invite', status: 200 },
          signals: {
            urlAfter: 'http://h/_admin/users/invitations',
            documentLoads: 1,
            pixelDiff: 0.5,
            popups: [],
            fileChoosers: 0,
            clipboardWrites: 0,
            downloads: [],
            requestsByType: { fetch: 1, xhr: 0, document: 1, other: 0 },
            why: ['url', 'document', 'pixels', 'requests'],
          },
        },
      ],
      coverage: {
        declaredNotInDom: ['href /users/invitations'],
        inDomNotDeclared: ['button:theme'],
      },
    },
  ],
}

describe('renderBehaviour', () => {
  const text = renderBehaviour({ folder: 'docs/x/reviews/r', runId: 'r', pages: [page] })

  test('per page and role: the items table, the forms table, both coverage lines', () => {
    expect(text).toContain('## `/users` — admin')
    expect(text).toContain('| 1 | button / Invite | dialog · opened “Invite a teammate” |')
    expect(text).toContain('| 2 | button / Export | nothing |')
    expect(text).toContain(
      '| 3 | button / Copy | clipboard · why: clipboard ×1, pixels 1.2%, requests fetch 2, other 1 |'
    )
    expect(text).toContain('not-executed: ends-session')
    expect(text).toContain('| Invite a teammate | bad-email (email) | native | email |')
    // A record written before form signals: its verdict alone.
    expect(text).toContain(
      '| Invite a teammate | bad-email (email) | native | email | — | — | inline |'
    )
    expect(text).toContain(
      '| Invite a teammate | valid | — | — | `POST /api/invite 200` | — | nav · why: url `http://h/_admin/users/invitations`, document load ×1, pixels 50.0%, requests fetch 1, document 1 |'
    )
    expect(text).toContain('Declared, not in DOM: `href /users/invitations`.')
    expect(text).toContain('In DOM, not declared: `button:theme`.')
  })

  test('image-only links; site paths as code', () => {
    const links = [...text.matchAll(/(!?)\[[^\]]*\]\(([^)]*)\)/g)]
    expect(links.length).toBe(2)
    for (const [, bang, target] of links) {
      expect(bang).toBe('!')
      expect(target).toStartWith('captures/')
    }
  })

  test('the totals line counts what did nothing and what was not executed', () => {
    expect(text).toContain('4 item(s): 3 executed, 1 not executed · 1 did nothing')
    expect(exploreTotalsOf([page]).formRuns).toBe(2)
  })

  test('request counts by type: per route under its heading, and in the totals', () => {
    expect(text).toContain(
      '## `/users` — admin · kitchen-sink (seeded)\n\nRequests: fetch 2 · xhr 0 · document 0 · other 1.'
    )
    expect(text).toContain(
      '> Requests caused by the executed items: fetch 2 · xhr 0 · document 0 · other 1.'
    )
    expect(exploreTotalsOf([page]).requestsByType).toEqual({
      fetch: 2,
      xhr: 0,
      document: 0,
      other: 1,
    })
  })

  test('a record written before the signals renders without request lines', () => {
    const old = renderBehaviour({
      folder: 'f',
      runId: 'r',
      pages: [{ ...page, roles: [{ ...page.roles[0]!, items: page.roles[0]!.items.slice(0, 2) }] }],
    })
    expect(old).not.toContain('Requests:')
    expect(old).not.toContain('Requests caused')
    expect(exploreTotalsOf([{ ...page, roles: [] }]).requestsByType).toBeUndefined()
  })

  test('a search-only URL change reads inline with its search', () => {
    const copy = page.roles[0]!.items[2]!
    const tab = {
      ...copy,
      key: 'tab:clients',
      role: 'tab',
      name: 'Clients',
      verdict: 'inline' as const,
      signals: {
        ...copy.signals!,
        urlAfter: 'http://h/_admin/mcp?tab=clients',
        clipboardWrites: 0,
        pixelDiff: 0,
        requestsByType: { fetch: 0, xhr: 0, document: 0, other: 0 },
        why: ['url-search' as const],
      },
    }
    const text = renderBehaviour({
      folder: 'f',
      runId: 'r',
      pages: [{ ...page, roles: [{ ...page.roles[0]!, items: [tab], forms: [] }] }],
    })
    expect(text).toContain('| 1 | tab / Clients | inline · why: url search `?tab=clients` |')
  })

  test('withRole replaces one role entry and keeps roles sorted', () => {
    const viewer = { ...page.roles[0]!, role: 'viewer', items: [] }
    const merged = withRole(withRole(page, viewer), { ...page.roles[0]!, items: [] })
    expect(merged.roles.map((r) => [r.role, r.items.length])).toEqual([
      ['admin', 0],
      ['viewer', 0],
    ])
  })

  test('a second host or dataset adds its own entries; the first is kept', () => {
    const crm = { ...page.roles[0]!, host: 'crm', dataset: 'seeded', items: [] }
    const empty = { ...page.roles[0]!, host: 'kitchen-sink', dataset: 'empty', items: [] }
    const merged = withRole(withRole(page, crm), empty)
    expect(merged.schema).toBe(2)
    expect(merged.roles.map((r) => `${r.host ?? ''}/${r.dataset ?? ''}/${r.role}`)).toEqual([
      'crm/seeded/admin',
      'kitchen-sink/empty/admin',
      'kitchen-sink/seeded/admin',
    ])
    expect(hasEntry(merged, { role: 'admin', host: 'crm', dataset: 'seeded' })).toBe(true)
    expect(hasEntry(page, { role: 'admin', host: 'crm', dataset: 'seeded' })).toBe(false)
    expect(hasEntry(page, { role: 'admin', host: 'kitchen-sink', dataset: 'seeded' })).toBe(true)
  })

  test('a version-1 file renders each entry under its page host and dataset', () => {
    const text = renderBehaviour({ folder: 'f', runId: 'r', pages: [page] })
    expect(text).toContain('## `/users` — admin · kitchen-sink (seeded)')
  })
})
