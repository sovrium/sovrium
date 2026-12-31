/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderWeeklyDigestEmail } from './weekly-digest-email'
import type { WeeklyDigest } from '@/domain/models/api/admin/notifications/weekly-digest'
import type { App } from '@/domain/models/app'

const app = { name: 'acme-ops', version: '2.3.1' } as unknown as App

/** The email of an install `sovrium update` upgrades. */
const render = (of: App, summary: WeeklyDigest, env: { readonly BASE_URL?: string }) =>
  renderWeeklyDigestEmail(of, summary, env, 'sovrium update')

/** A period starting 23:30 UTC on the 16th — already the 17th in Paris. */
const digest = (overrides: Partial<WeeklyDigest> = {}): WeeklyDigest => ({
  v: 1,
  app: { name: 'acme-ops', version: '2.3.1', engineVersion: '0.28.0' },
  period: {
    start: '2026-09-16T23:30:00.000Z',
    end: '2026-09-25T06:00:00.000Z',
    timezone: 'Europe/Paris',
    baseline: false,
  },
  automations: {
    runs: 4,
    failures: 2,
    timedOut: 1,
    interrupted: 0,
    successRate: 0.5,
    topFailing: [{ name: 'order-sync', failures: 2, lastError: '<b>HTTP 500</b>' }],
    paused: [{ name: 'order-sync', automatic: true, since: '2026-09-24T10:00:00.000Z' }],
  },
  data: {
    tables: [{ name: 'contacts', rows: 5, rowsDelta: 3, written: 3 }],
    newUsers: 3,
    activeUsers: 2,
    submissions: 1,
    uploads: { files: 1, bytes: 2048 },
  },
  system: {
    databaseBytes: 9 * 1024 * 1024,
    databaseBytesDelta: 1024 * 1024,
    storageBytes: 2048,
    storageBytesDelta: -1024,
    connections: { healthy: 1, total: 1 },
    versionChanges: [{ at: '2026-09-20T09:00:00.000Z', from: '0.27.0', to: '0.28.0' }],
    errors: [{ action: 'webhook.delivery.failed', count: 4 }],
  },
  attention: { unsetVariables: 1, expiredTokens: 0, pendingInvitations: 2 },
  previous: { periodEnd: '2026-09-16T23:30:00.000Z' },
  ...overrides,
})

describe('renderWeeklyDigestEmail', () => {
  test('the subject opens with the app name; the identity is in the footer', () => {
    const email = render(app, digest(), {})
    expect(email.subject).toMatch(/^\[acme-ops\] Weekly summary/)
    expect(email.text).toContain('acme-ops v2.3.1 (Sovrium v0.28.0)')
  })

  test('a table is named by its plural label, translated in the app language', () => {
    const labelled = {
      ...app,
      languages: {
        default: 'fr',
        supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
        translations: { fr: { 'tables.contacts.other': 'Contacts clients' } },
      },
      tables: [{ name: 'contacts', labelPlural: '$t:tables.contacts.other', fields: [] }],
    } as unknown as App
    const { text } = render(labelled, digest(), {})
    expect(text).toContain('- Contacts clients: 5 rows')
    expect(text).not.toContain('- contacts:')
  })

  test('dates are written on the operator calendar, never on UTC', () => {
    const email = render(app, digest(), {})
    for (const body of [email.text, email.html]) {
      expect(body).toContain('2026-09-17')
      expect(body).toContain('2026-09-25')
      expect(body).toContain('Europe/Paris')
      expect(body.split('2026-09-25').length).toBe(2)
      expect(body).not.toContain('2026-09-16')
    }
  })

  test('the figures are in the email, sizes in readable units', () => {
    const { text } = render(app, digest(), {})
    expect(text).toContain('contacts: 5 rows (+3 this week), 3 added or edited')
    expect(text).toContain('4 runs, 2 failed (50% succeeded) (1 timed out, 0 interrupted)')
    expect(text).toContain('Failing most:')
    expect(text).toContain(
      'order-sync: paused automatically on 2026-09-24 after repeated failures. Resume it from the console.'
    )
    expect(text).toContain('Accounts that signed in: 2')
    expect(text).toContain('Database: 9 MB (+1 MB)')
    expect(text).toContain('File storage: 2 KB (-1 KB)')
    expect(text).toContain('webhook.delivery.failed: 4')
    expect(text).toContain('Engine updates:\n- 0.27.0 to 0.28.0 on 2026-09-20')
  })

  test('a size below 10 in its unit keeps one decimal', () => {
    const { text } = render(
      app,
      digest({
        system: {
          ...digest().system,
          databaseBytes: 1.5 * 1024 * 1024,
          databaseBytesDelta: 12 * 1024,
          storageBytes: 9.8 * 1024,
          storageBytesDelta: null,
        },
      }),
      {}
    )
    expect(text).toContain('Database: 1.5 MB (+12 KB)')
    expect(text).toContain('File storage: 9.8 KB\n')
  })

  test('list lines reach the HTML part as list items', () => {
    const { html } = render(app, digest(), {})
    expect(html).toContain('<li>contacts: 5 rows (+3 this week), 3 added or edited</li>')
    expect(html).toContain('<li>webhook.delivery.failed: 4</li>')
    expect(html).not.toContain('- contacts:')
  })

  test('a connection waiting on a sign-in is counted as one to reconnect', () => {
    const { text } = render(
      app,
      digest({ attention: { unsetVariables: 0, expiredTokens: 2, pendingInvitations: 0 } }),
      {}
    )
    expect(text).toContain('2 connections to reconnect')
  })

  test('the headline counts what needs the operator, attention section first', () => {
    const { text } = render(app, digest(), {})
    expect(text).toContain(
      '4 things need you: 1 automation paused after repeated failures, 1 unset environment variable, 2 pending invitations.'
    )
    expect(text).not.toContain('connection to reconnect')
    expect(text.indexOf('Waiting on you')).toBeLessThan(text.indexOf('Automations'))
    expect(text).toContain("Figures in brackets are the change since last week's summary.")
  })

  test('a quiet week says nothing needs the operator, and zero states read as none', () => {
    const quiet = digest()
    const { text } = render(
      app,
      digest({
        automations: { ...quiet.automations, timedOut: 0, paused: [] },
        data: { ...quiet.data, uploads: { files: 0, bytes: 0 } },
        system: { ...quiet.system, connections: { healthy: 0, total: 0 } },
        attention: { unsetVariables: 0, expiredTokens: 0, pendingInvitations: 0 },
      }),
      {}
    )
    expect(text).toContain('Nothing needs you this week.')
    expect(text).toContain('Nothing is waiting on you.')
    expect(text).toContain('4 runs, 2 failed (50% succeeded)\n')
    expect(text).toContain('Uploads: none')
    expect(text).toContain('Connections: none declared')
  })

  test('an operator pause is listed but does not count as needing the operator', () => {
    const { text } = render(
      app,
      digest({
        automations: {
          ...digest().automations,
          paused: [{ name: 'nightly-export', automatic: false, since: '2026-09-24T10:00:00.000Z' }],
        },
        attention: { unsetVariables: 0, expiredTokens: 0, pendingInvitations: 0 },
      }),
      {}
    )
    expect(text).toContain('Nothing needs you this week.')
    expect(text).toContain('nightly-export: paused by an operator on 2026-09-24.')
  })

  test('a baseline week says there is nothing to compare with', () => {
    const { text } = render(
      app,
      digest({ previous: null, period: { ...digest().period, baseline: true } }),
      {}
    )
    expect(text).toContain('This is the first summary, so there are no week-on-week changes yet.')
  })

  test('every interpolation is escaped in the HTML part', () => {
    const { html } = render(app, digest(), {})
    expect(html).not.toContain('<b>HTTP 500</b>')
    expect(html).toContain('&lt;b&gt;HTTP 500&lt;/b&gt;')
  })

  test('links to the console and the profile only when BASE_URL is set', () => {
    expect(render(app, digest(), {}).text).not.toContain('/_admin')
    const { text } = render(app, digest(), {
      BASE_URL: 'https://ops.example.com/',
    })
    expect(text).toContain('Stop or change these emails: https://ops.example.com/_admin/profile')
  })

  describe('the engine and its releases', () => {
    const quiet = { unsetVariables: 0, expiredTokens: 0, pendingInvitations: 0 }
    const checkedAt = '2026-09-24T09:58:14.000Z'
    const withRelease = (release: WeeklyDigest['system']['release']): string =>
      render(
        app,
        digest({
          automations: { ...digest().automations, paused: [] },
          system: { ...digest().system, ...(release === undefined ? {} : { release }) },
          attention: quiet,
        }),
        {}
      ).text
    const high = { id: 'GHSA-r7q2-4m8x-9vfc', severity: 'high', fixedIn: '0.29.0' }
    const unfixed = { id: 'GHSA-m3x7-w9rq-c2jh', severity: 'critical', fixedIn: null }

    test('a newer version is one line with the upgrade command, and nobody’s chore', () => {
      const text = withRelease({
        status: 'update-available',
        checkedAt,
        latestVersion: '0.29.0',
        securityAdvisories: [],
      })
      expect(text).toContain(
        'Engine: v0.29.0 is available, this instance runs v0.28.0. To upgrade: sovrium update'
      )
      expect(text).toContain('Nothing needs you this week.')
    })

    test('an update whose advisories were not read says so', () => {
      expect(
        withRelease({
          status: 'update-available',
          checkedAt,
          latestVersion: '0.29.0',
          securityAdvisories: null,
        })
      ).toContain(
        'this instance runs v0.28.0. Security advisories could not be checked. To upgrade: sovrium update'
      )
    })

    test('alerts lead the headline and are named gravest first', () => {
      const text = withRelease({
        status: 'security-update',
        checkedAt,
        latestVersion: '0.29.0',
        securityAdvisories: [high, unfixed],
      })
      expect(text).toContain('2 things need you: 2 security alerts.')
      expect(text).toContain('- 2 security alerts')
      expect(text).toContain(
        'Engine: 2 security alerts cover v0.28.0: GHSA-m3x7-w9rq-c2jh (critical), no fixed release yet · GHSA-r7q2-4m8x-9vfc (high), fixed in v0.29.0. Upgrade now: sovrium update'
      )
    })

    test('an alert no release fixes gives no command', () => {
      const text = withRelease({
        status: 'security-update',
        checkedAt,
        latestVersion: '0.29.0',
        securityAdvisories: [unfixed],
      })
      expect(text).toContain('GHSA-m3x7-w9rq-c2jh (critical), no fixed release yet.')
      expect(text).not.toContain('sovrium update')
    })

    test('a version or an alert that outlived a failed check says so before its command', () => {
      const checkFailedAt = '2026-09-25T09:58:14.000Z'
      const note = 'The last check failed, so this comes from an earlier one.'
      const update = { status: 'update-available', checkedAt, latestVersion: '0.29.0' } as const
      expect(withRelease({ ...update, checkFailedAt, securityAdvisories: null })).toContain(
        `Security advisories could not be checked. ${note} To upgrade: sovrium update`
      )
      const alert = { ...update, status: 'security-update', checkFailedAt } as const
      const text = withRelease({ ...alert, securityAdvisories: [high] })
      expect(text).toContain(`fixed in v0.29.0. ${note} Upgrade now: sovrium update`)
      expect(text).toContain('1 thing needs you: 1 security alert.')
      expect(withRelease({ ...alert, securityAdvisories: [unfixed] })).toContain(
        `no fixed release yet. ${note}\n`
      )
    })

    test('a failed check is said; an up-to-date engine and no check at all are not', () => {
      expect(
        withRelease({
          status: 'unknown',
          checkedAt,
          latestVersion: null,
          securityAdvisories: null,
        })
      ).toContain(
        'Engine: this instance runs v0.28.0, and the last check for a newer version failed.'
      )
      const upToDate = {
        status: 'up-to-date',
        checkedAt,
        latestVersion: '0.28.0',
        securityAdvisories: [],
      } as const
      for (const release of [upToDate, undefined]) {
        expect(withRelease(release)).not.toContain('Engine: ')
      }
    })
  })
})
