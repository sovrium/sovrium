/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { previewAuthEnv } from '../lib/template-hosts'
import {
  createSignalRelay,
  declaresAuth,
  devModeEnv,
  devClockEnv,
  requiredEnvDefaults,
  requiredEnvPlaceholder,
  resolveTemplateSlug,
  seedAccountsOf,
  seedDecision,
  seedPasswordEnv,
  seedSummaryLine,
  SIGINT_SETTLE_MS,
  signalExitCode,
  splitPreviewArgs,
  summariseSeedReport,
  templateDisplayName,
} from './app-template'

const DEFAULTS = { port: undefined, seed: true, fresh: false } as const

describe('splitPreviewArgs', () => {
  test('without --clock, everything after the slug is forwarded as it came', () => {
    expect(splitPreviewArgs(['airtable', '--no-watch'])).toEqual({
      slug: 'airtable',
      clock: undefined,
      ...DEFAULTS,
      passthrough: ['--no-watch'],
    })
  })

  test('takes --clock <iso> out of the forwarded arguments, wherever it sits', () => {
    expect(
      splitPreviewArgs(['airtable', '--no-watch', '--clock', '2026-09-24T10:00:00+02:00', '--x'])
    ).toEqual({
      slug: 'airtable',
      clock: '2026-09-24T10:00:00+02:00',
      ...DEFAULTS,
      passthrough: ['--no-watch', '--x'],
    })
  })

  test('takes the --clock=<iso> form too', () => {
    expect(splitPreviewArgs(['airtable', '--clock=2026-09-24T08:00:00Z'])).toEqual({
      slug: 'airtable',
      clock: '2026-09-24T08:00:00Z',
      ...DEFAULTS,
      passthrough: [],
    })
  })

  test('refuses a --clock with no value rather than booting on the real day', () => {
    expect(() => splitPreviewArgs(['airtable', '--clock'])).toThrow(/needs a value/)
    expect(() => splitPreviewArgs(['airtable', '--clock', '--no-watch'])).toThrow(/needs a value/)
  })

  test('refuses an instant the harness would refuse — the two clocks share one parser', () => {
    expect(() => splitPreviewArgs(['airtable', '--clock', '2026-09-24T10:00:00'])).toThrow(
      /offset or Z/
    )
  })

  test('takes --no-seed, --fresh and --port out, in any order, keeping the rest', () => {
    expect(
      splitPreviewArgs(['airtable', '--fresh', '--no-watch', '--port=5190', '--no-seed', '--x'])
    ).toEqual({
      slug: 'airtable',
      clock: undefined,
      port: 5190,
      seed: false,
      fresh: true,
      passthrough: ['--no-watch', '--x'],
    })
    expect(splitPreviewArgs(['airtable', '--port', '5191']).port).toBe(5191)
  })

  test('refuses a --port that is missing or not a port', () => {
    expect(() => splitPreviewArgs(['airtable', '--port'])).toThrow(/needs a value/)
    expect(() => splitPreviewArgs(['airtable', '--port', 'abc'])).toThrow(/TCP port/)
    expect(() => splitPreviewArgs(['airtable', '--port', '70000'])).toThrow(/TCP port/)
  })
})

/** The names of a template named for its job, and of any other. */
const jobNames = (slug: string): readonly string[] =>
  slug === 'sign-ups' ? [slug, 'tool-a', 'old-slug'] : [slug]

describe('resolveTemplateSlug', () => {
  const slugs = ['crm', 'hello-world', 'projects']

  test('a slug resolves to itself', () => {
    expect(resolveTemplateSlug('crm', slugs)).toEqual({
      slug: 'crm',
    })
    expect(resolveTemplateSlug('hello-world', slugs)).toEqual({ slug: 'hello-world' })
  })

  test('a former slug, or a tool whose data it receives, resolves to the template', () => {
    expect(resolveTemplateSlug('notion', slugs)).toEqual({
      slug: 'projects',
      renamedFrom: 'notion',
    })
  })

  test('a job name resolves the same way, whatever the slug reads', () => {
    expect(resolveTemplateSlug('tool-a', ['sign-ups', 'other'], jobNames)).toEqual({
      slug: 'sign-ups',
      renamedFrom: 'tool-a',
    })
    expect(resolveTemplateSlug('old-slug', ['sign-ups', 'other'], jobNames)).toEqual({
      slug: 'sign-ups',
      renamedFrom: 'old-slug',
    })
  })

  test('a name two templates answer to is unknown, never a guess', () => {
    expect(
      resolveTemplateSlug('tool-a', ['one', 'two'], (slug) => [slug, 'tool-a'])
    ).toBeUndefined()
  })

  test('anything else is unknown', () => {
    expect(resolveTemplateSlug('pipedrive', slugs)).toBeUndefined()
    expect(resolveTemplateSlug('hello', slugs)).toBeUndefined()
  })
})

describe('seedPasswordEnv', () => {
  test('gives every seeded account the preview admin password', () => {
    expect(seedPasswordEnv('airtable')).toEqual({
      SOVRIUM_SEED_PASSWORD: previewAuthEnv('airtable').AUTH_ADMIN_PASSWORD,
    })
  })

  test('an explicit caller value wins, even when empty', () => {
    expect(seedPasswordEnv('airtable', { SOVRIUM_SEED_PASSWORD: 'mine' })).toEqual({})
    expect(seedPasswordEnv('airtable', { SOVRIUM_SEED_PASSWORD: '' })).toEqual({})
  })
})

describe('requiredEnvPlaceholder', () => {
  test('is fixed per slug and key, with the key in lower case', () => {
    expect(requiredEnvPlaceholder('make', 'REQUESTS_WEBHOOK_TOKEN')).toBe(
      'dev-preview-make-requests_webhook_token'
    )
    expect(requiredEnvPlaceholder('make', 'REQUESTS_WEBHOOK_TOKEN')).toBe(
      requiredEnvPlaceholder('make', 'REQUESTS_WEBHOOK_TOKEN')
    )
    expect(requiredEnvPlaceholder('n8n', 'LEADS_WEBHOOK_TOKEN')).not.toBe(
      requiredEnvPlaceholder('zapier', 'LEADS_WEBHOOK_TOKEN')
    )
  })
})

describe('requiredEnvDefaults', () => {
  test('gives every required variable a placeholder when the caller sets none', () => {
    expect(requiredEnvDefaults('make', ['REQUESTS_WEBHOOK_TOKEN', 'OTHER_KEY'])).toEqual({
      REQUESTS_WEBHOOK_TOKEN: 'dev-preview-make-requests_webhook_token',
      OTHER_KEY: 'dev-preview-make-other_key',
    })
  })

  test('the caller wins key by key', () => {
    expect(
      requiredEnvDefaults('make', ['REQUESTS_WEBHOOK_TOKEN', 'OTHER_KEY'], {
        REQUESTS_WEBHOOK_TOKEN: 'mine',
      })
    ).toEqual({ OTHER_KEY: 'dev-preview-make-other_key' })
  })

  test('an empty caller value counts as unset, as it does for the engine', () => {
    expect(
      requiredEnvDefaults('make', ['REQUESTS_WEBHOOK_TOKEN'], { REQUESTS_WEBHOOK_TOKEN: '' })
    ).toEqual({ REQUESTS_WEBHOOK_TOKEN: 'dev-preview-make-requests_webhook_token' })
  })

  test('a template with no required variable adds nothing', () => {
    expect(requiredEnvDefaults('airtable', [], {})).toEqual({})
  })
})

describe('declaresAuth', () => {
  test('sees a top-level auth key, inline or by $ref', () => {
    expect(declaresAuth('name: x\nauth:\n  $ref: ./config/auth.yaml\n')).toBe(true)
    expect(declaresAuth('auth: { strategies: [] }')).toBe(true)
  })

  test('ignores a nested or commented auth key', () => {
    expect(declaresAuth('name: x\npages:\n  auth: true\n# auth: off\n')).toBe(false)
  })
})

describe('seedAccountsOf', () => {
  test('lists sign-in accounts in file order, flagging an own password', () => {
    const yaml = [
      'users:',
      '  - email: ines@x.example',
      '    role: admin',
      '  - email: tom@x.example',
      '    password: own-password',
      '  - email: chloe@x.example',
      '    invited: true',
    ].join('\n')
    expect(seedAccountsOf(yaml)).toEqual([
      { email: 'ines@x.example', sharesPassword: true },
      { email: 'tom@x.example', sharesPassword: false },
    ])
  })

  test('yields none for an absent, broken or listless file', () => {
    expect(seedAccountsOf(undefined)).toEqual([])
    expect(seedAccountsOf('users: [: :')).toEqual([])
    expect(seedAccountsOf('records:\n  - key: a\n')).toEqual([])
  })
})

describe('summariseSeedReport', () => {
  test('totals seeded and skipped tables and the records created', () => {
    const report = JSON.stringify({
      mode: 'if-empty',
      tables: [
        { table: 'companies', outcome: 'seeded', created: 8, updated: 0 },
        { table: 'deals', outcome: 'seeded', created: 13, updated: 0 },
        { table: 'tasks', outcome: 'skipped', present: 11 },
      ],
    })
    expect(summariseSeedReport(report)).toEqual({
      tablesSeeded: 2,
      tablesSkipped: 1,
      recordsCreated: 21,
    })
  })

  test('is undefined for a refused run or unreadable text', () => {
    expect(summariseSeedReport(JSON.stringify({ error: 'refused' }))).toBeUndefined()
    expect(summariseSeedReport(undefined)).toBeUndefined()
    expect(summariseSeedReport('{nope')).toBeUndefined()
  })
})

describe('seedDecision', () => {
  test('seeds a fresh dir by default', () => {
    expect(seedDecision({ seed: true, hasSeedDir: true, markerPresent: false })).toBe('seed')
  })

  test('never seeds a dir that carries the marker, with or without --no-seed', () => {
    expect(seedDecision({ seed: true, hasSeedDir: true, markerPresent: true })).toBe(
      'already-seeded'
    )
    expect(seedDecision({ seed: false, hasSeedDir: true, markerPresent: true })).toBe(
      'already-seeded'
    )
  })

  test('skips under --no-seed, and for a template that ships no seed/', () => {
    expect(seedDecision({ seed: false, hasSeedDir: true, markerPresent: false })).toBe('opted-out')
    expect(seedDecision({ seed: true, hasSeedDir: false, markerPresent: false })).toBe(
      'no-seed-dir'
    )
  })
})

describe('devClockEnv', () => {
  test('sets the engine variable to the instant exactly as given', () => {
    expect(devClockEnv('2026-09-24T10:00:00+02:00')).toEqual({
      SOVRIUM_DEV_CLOCK: '2026-09-24T10:00:00+02:00',
    })
  })

  test('adds nothing without --clock', () => {
    expect(devClockEnv(undefined)).toEqual({})
  })
})

describe('devModeEnv', () => {
  test('turns dev mode on with the credentials the preview actually provisions', () => {
    const auth = previewAuthEnv('airtable')
    expect(devModeEnv('airtable', 'Airtable')).toEqual({
      SOVRIUM_DEV_MODE: 'on',
      SOVRIUM_DEV_NAME: 'Airtable',
      SOVRIUM_DEV_EMAIL: auth.AUTH_ADMIN_EMAIL,
      SOVRIUM_DEV_PASSWORD: auth.AUTH_ADMIN_PASSWORD,
    })
  })

  test('sets no dev URL, so the panel renders without its link', () => {
    expect(devModeEnv('airtable', 'Airtable')).not.toHaveProperty('SOVRIUM_DEV_URL')
  })

  test('an explicit caller value wins, key by key, even when empty', () => {
    const env = devModeEnv('airtable', 'Airtable', {
      SOVRIUM_DEV_MODE: 'off',
      SOVRIUM_DEV_NAME: '',
    })
    expect(env).not.toHaveProperty('SOVRIUM_DEV_MODE')
    expect(env).not.toHaveProperty('SOVRIUM_DEV_NAME')
    expect(env['SOVRIUM_DEV_EMAIL']).toBe(previewAuthEnv('airtable').AUTH_ADMIN_EMAIL)
  })

  test('never touches the shared auth env the behaviour capture reads', () => {
    expect(
      Object.keys(previewAuthEnv('airtable')).some((key) => key.startsWith('SOVRIUM_DEV_'))
    ).toBe(false)
  })
})

describe('templateDisplayName', () => {
  test('reads the catalogue name', () => {
    expect(
      templateDisplayName('airtable', JSON.stringify({ airtable: { name: 'Airtable' } }))
    ).toBe('Airtable')
  })

  test('falls back to the slug when the catalogue is absent, broken or nameless', () => {
    expect(templateDisplayName('airtable', undefined)).toBe('airtable')
    expect(templateDisplayName('airtable', '{not json')).toBe('airtable')
    expect(templateDisplayName('airtable', JSON.stringify({ webflow: { name: 'Webflow' } }))).toBe(
      'airtable'
    )
    expect(templateDisplayName('airtable', JSON.stringify({ airtable: { name: '  ' } }))).toBe(
      'airtable'
    )
  })
})

describe('seedSummaryLine', () => {
  test('names what was seeded, and what was skipped only when something was', () => {
    expect(seedSummaryLine({ tablesSeeded: 4, tablesSkipped: 0, recordsCreated: 42 })).toBe(
      'seeded 42 records into 4 tables'
    )
    expect(seedSummaryLine({ tablesSeeded: 2, tablesSkipped: 1, recordsCreated: 9 })).toBe(
      'seeded 9 records into 2 tables; 1 table already had rows'
    )
  })

  test('says nothing new when every table already had rows', () => {
    expect(seedSummaryLine({ tablesSeeded: 0, tablesSkipped: 4, recordsCreated: 0 })).toBe(
      'nothing new: 4 tables already had rows'
    )
  })
})

const relayHarness = () => {
  const calls = {
    stops: 0,
    scheduled: [] as Array<{ readonly ms: number; readonly run: () => void }>,
  }
  const relay = createSignalRelay(
    () => {
      calls.stops += 1
    },
    (run, ms) => {
      calls.scheduled.push({ ms, run })
    }
  )
  return { calls, relay }
}

describe('createSignalRelay', () => {
  test('SIGTERM addressed to the wrapper stops the preview at once', () => {
    const { calls, relay } = relayHarness()
    relay.receive('SIGTERM')
    expect(calls.stops).toBe(1)
    expect(calls.scheduled).toHaveLength(0)
    expect(relay.received()).toBe('SIGTERM')
  })

  test('SIGHUP stops the preview at once', () => {
    const { calls, relay } = relayHarness()
    relay.receive('SIGHUP')
    expect(calls.stops).toBe(1)
    expect(relay.received()).toBe('SIGHUP')
  })

  test('SIGINT waits past the server watchdog before relaying, so a ^C is never delivered twice', () => {
    const { calls, relay } = relayHarness()
    relay.receive('SIGINT')
    expect(calls.stops).toBe(0)
    expect(calls.scheduled.map((entry) => entry.ms)).toEqual([SIGINT_SETTLE_MS])
    calls.scheduled[0]?.run()
    expect(calls.stops).toBe(1)
  })

  test('a repeated SIGINT schedules nothing new', () => {
    const { calls, relay } = relayHarness()
    relay.receive('SIGINT')
    relay.receive('SIGINT')
    expect(calls.scheduled).toHaveLength(1)
    expect(calls.stops).toBe(0)
  })

  test("a SIGTERM after a SIGINT stops at once, and the exit code stays the first signal's", () => {
    const { calls, relay } = relayHarness()
    relay.receive('SIGINT')
    relay.receive('SIGTERM')
    expect(calls.stops).toBe(1)
    expect(relay.received()).toBe('SIGINT')
  })

  test('nothing received reads as undefined', () => {
    expect(relayHarness().relay.received()).toBeUndefined()
  })
})

describe('signalExitCode', () => {
  test('follows the shell convention of 128 + signum', () => {
    expect(signalExitCode('SIGHUP')).toBe(129)
    expect(signalExitCode('SIGINT')).toBe(130)
    expect(signalExitCode('SIGTERM')).toBe(143)
  })
})
