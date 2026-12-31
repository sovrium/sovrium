/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildFailureReport,
  databaseKindOf,
  failureName,
  installChannelOf,
  isSecretEnvName,
  parseFailureTitle,
  reportDomainOf,
  signatureSearchUrl,
  redactEnvDefaults,
  secretEnvDefaultsOf,
  scrubReportText,
  secretEnvValues,
} from './issue-report-failure'

const FACTS = {
  version: '1.2.3',
  os: 'linux x64',
  installChannel: 'Binary',
  database: 'SQLite',
} as const

describe('installChannelOf', () => {
  test('a marker wins, worded as the form words it', () => {
    const probe = { execPath: '/usr/local/bin/sovrium', compiled: true }
    expect(installChannelOf({ ...probe, marker: 'docker' })).toBe('Docker')
    expect(installChannelOf({ ...probe, marker: 'desktop' })).toBe('Desktop app')
    expect(installChannelOf({ ...probe, marker: 'scoop' })).toBe('Scoop')
  })

  test('the source tree, a package manager, or a binary', () => {
    expect(installChannelOf({ marker: undefined, execPath: '/x/bun', compiled: false })).toBe(
      'Built from source'
    )
    expect(
      installChannelOf({
        marker: undefined,
        execPath: '/opt/homebrew/Cellar/sovrium/1.0.0/bin/sovrium',
        compiled: true,
      })
    ).toBe('Homebrew')
    expect(
      installChannelOf({
        marker: undefined,
        execPath: 'C:\\Users\\a\\scoop\\apps\\sovrium\\current\\sovrium.exe',
        compiled: true,
      })
    ).toBe('Scoop')
    expect(installChannelOf({ marker: '', execPath: '/usr/bin/sovrium', compiled: true })).toBe(
      'Binary'
    )
  })
})

describe('databaseKindOf', () => {
  test('reads the scheme only', () => {
    expect(databaseKindOf('postgres://u:p@h/db')).toBe('PostgreSQL')
    expect(databaseKindOf('postgresql://h/db')).toBe('PostgreSQL')
    expect(databaseKindOf('file:./x.db')).toBe('SQLite')
    expect(databaseKindOf(undefined)).toBe('SQLite')
  })
})

describe('secrets and paths', () => {
  test('secret names', () => {
    expect(isSecretEnvName('SHOP_WEBHOOK_SECRET')).toBe(true)
    expect(isSecretEnvName('SOVRIUM_ENCRYPTION_KEY')).toBe(true)
    expect(isSecretEnvName('GITHUB_TOKEN')).toBe(true)
    expect(isSecretEnvName('DATABASE_URL')).toBe(true)
    expect(isSecretEnvName('PORT')).toBe(false)
    expect(isSecretEnvName('KEYBOARD')).toBe(false)
  })

  // The read replicas' addresses carry passwords.
  test('the read replica addresses are a secret name', () => {
    expect(isSecretEnvName('DATABASE_READ_REPLICA_URLS')).toBe(true)
  })

  test('a value holding a URL with a password is secret, whatever its name', () => {
    const secrets = secretEnvValues({
      ANALYTICS_SINK: 'postgres://reporter:Sink-pw-4417@db.internal/stats',
    })
    expect(secrets).toContain('postgres://reporter:Sink-pw-4417@db.internal/stats')
    expect(secrets).toContainEqual({ word: 'Sink-pw-4417' })
  })

  test('each address of a replica list is scrubbed on its own', () => {
    const first = 'postgresql://reader:Rpl-one-881@replica-1.example.com/app'
    const second = 'postgresql://reader:Rpl-two-552@replica-2.example.com/app'
    const secrets = secretEnvValues({ DATABASE_READ_REPLICA_URLS: `${first},${second}` })
    expect(secrets).toContain(first)
    expect(secrets).toContain(second)
    expect(secretEnvValues({ HOME_PAGE: 'https://shop.example.com' })).toEqual([])
  })

  // A password can be logged alone, and an address percent-encoded: both are scrubbed too.
  test("an address's password alone and its percent-encoded form are scrubbed wherever they appear", () => {
    const replica = 'postgresql://reader:Rpl%2Fone%40881@replica-1.example.com/app'
    const secrets = secretEnvValues({ DATABASE_READ_REPLICA_URLS: replica })
    const text = [
      'password authentication failed, tried Rpl/one@881',
      'raw form Rpl%2Fone%40881',
      `connect=${encodeURIComponent(replica)}`,
    ].join('\n')
    const scrubbed = scrubReportText(text, {
      secretValues: secrets,
      projectDirs: [],
      home: undefined,
    })
    expect(scrubbed).not.toContain('Rpl/one@881')
    expect(scrubbed).not.toContain('Rpl%2Fone%40881')
    expect(scrubbed).not.toContain(encodeURIComponent(replica))
  })

  test('collects secret values, longest first, ignoring short ones', () => {
    expect(
      secretEnvValues({ A_TOKEN: 'abcdef', B_SECRET: 'abcdefgh', C_KEY: '1', PORT: '3000000' })
    ).toEqual(['abcdefgh', 'abcdef'])
  })

  test('scrubs secrets, the project directory, the home and the source checkout', () => {
    const text =
      'failed in /home/ada/shop with whsec_123456\n    at run (/home/ada/src/sovrium/src/index.ts:12:3)'
    const scrubbed = scrubReportText(text, {
      secretValues: ['whsec_123456'],
      projectDirs: ['/home/ada/shop'],
      home: '/home/ada',
    })
    expect(scrubbed).toBe('failed in . with [redacted]\n    at run (src/index.ts:12:3)')
  })
})

describe('buildFailureReport', () => {
  test('titles with the command, the class and the signature, and fills the facts', () => {
    const report = buildFailureReport({
      command: 'build',
      failure: { name: 'DatabaseConnectionError', stack: 'Error\n    at f (/a/src/x.ts:1:1)' },
      logs: 'DatabaseConnectionError: no database',
      facts: FACTS,
    })
    expect(report.title).toBe(`build: DatabaseConnectionError [sig:${report.signature}]`)
    const url = new URL(report.url)
    expect(url.searchParams.get('template')).toBe('bug.yml')
    expect(url.searchParams.get('version')).toBe('1.2.3')
    expect(url.searchParams.get('logs')).toBe('DatabaseConnectionError: no database')
    expect(url.searchParams.get('steps')).toContain('- install-channel: Binary')
  })

  test('names a caught value by its class or its tag', () => {
    expect(failureName(new TypeError('x'))).toBe('TypeError')
    expect(failureName({ _tag: 'NotFound' })).toBe('NotFound')
    expect(failureName('text')).toBe('Error')
  })

  test('never names a failure by a value that is not class-shaped', () => {
    expect(failureName({ name: 'Lucie Martin', _tag: 'RecordError' })).toBe('RecordError')
    expect(failureName({ name: 'Lucie Martin' })).toBe('Error')
    const renamed = Object.assign(new Error('x'), { name: 'secret value 92500' })
    expect(failureName(renamed)).toBe('Error')
    expect(failureName({ _tag: 'a'.repeat(200) })).toBe('Error')
  })
})

/** The report a crash of `command` offers, parsed. */
const crashOf = (command: string): URL => {
  const report = buildFailureReport({
    command,
    failure: { name: 'InjectedFaultError', stack: 'Error\n    at f (/a/src/x.ts:1:1)' },
    logs: 'InjectedFaultError: injected',
    facts: FACTS,
  })
  return new URL(report.url)
}

/**
 * A crash report knows two of the bug form's required choices already: the
 * kind is always `crash-or-data-loss`, and the domain follows from WHERE it
 * failed, the title's first word. It also knows how to verify the fix: run the
 * same command again and see no failure with that signature.
 *
 * The inference table, by the surface that titles the report:
 *
 * | surface                       | domain        |
 * | ----------------------------- | ------------- |
 * | `automation`                  | `automations` |
 * | `migrate`                     | `migrations`  |
 * | `table`, `record`             | `tables`      |
 * | `page`                        | `pages`       |
 * | `request`                     | `api`         |
 * | anything else (`start`, `build`, `validate`, …) | `cli` |
 */
describe('buildFailureReport prefills the domain, the kind and a verification line', () => {
  test('the kind of a crash report is crash-or-data-loss, mirrored into steps', () => {
    const url = crashOf('build')
    expect(url.searchParams.get('bug-kind')).toBe('crash-or-data-loss')
    expect(url.searchParams.get('steps')).toContain('- bug-kind: crash-or-data-loss')
  })

  test('a command with no domain of its own reports under cli, mirrored into steps', () => {
    for (const command of ['start', 'build', 'validate', 'seed']) {
      const url = crashOf(command)
      expect(url.searchParams.get('domain'), command).toBe('cli')
      expect(url.searchParams.get('steps'), command).toContain('- domain: cli')
    }
  })

  test('migrate reports under migrations, table and record under tables, page under pages', () => {
    expect(crashOf('migrate').searchParams.get('domain')).toBe('migrations')
    expect(crashOf('table').searchParams.get('domain')).toBe('tables')
    expect(crashOf('record').searchParams.get('domain')).toBe('tables')
    expect(crashOf('page').searchParams.get('domain')).toBe('pages')
  })

  test('the verification re-runs the command and expects no failure with the signature', () => {
    const report = buildFailureReport({
      command: 'build',
      failure: { name: 'DatabaseConnectionError', stack: 'Error\n    at f (/a/src/x.ts:1:1)' },
      logs: 'DatabaseConnectionError: no database',
      facts: FACTS,
    })
    expect(new URL(report.url).searchParams.get('verification')).toBe(
      `Re-run \`sovrium build\`; the \`[sig:${report.signature}]\` failure no longer appears.`
    )
  })
})

describe('the signature search and the title read back', () => {
  test('searches every issue, open and closed, for the signature as a phrase', () => {
    const url = new URL(signatureSearchUrl('3f9a1c07'))
    expect(url.origin + url.pathname).toBe('https://github.com/sovrium/sovrium/issues')
    expect(url.searchParams.get('q')).toBe('is:issue "sig:3f9a1c07"')
    expect(signatureSearchUrl('3f9a1c07')).toBe(
      'https://github.com/sovrium/sovrium/issues?q=is%3Aissue%20%22sig%3A3f9a1c07%22'
    )
  })

  test('reads the surface and the signature back from a title', () => {
    expect(parseFailureTitle('build: DatabaseConnectionError [sig:3f9a1c07]')).toEqual({
      surface: 'build',
      signature: '3f9a1c07',
    })
    expect(parseFailureTitle('no signature here')).toBeUndefined()
  })

  test('an automation reports under automations, an unknown surface under cli', () => {
    expect(reportDomainOf('automation')).toBe('automations')
    expect(reportDomainOf('request')).toBe('api')
    expect(reportDomainOf('constructor')).toBe('cli')
  })
})

describe('an attached configuration', () => {
  test('a secret env default is redacted at its default key only', () => {
    const config = {
      env: [
        { key: 'PAYMENTS_TOKEN', default: 'tok_default_Zr81Kq' },
        { key: 'REGION', default: 'eu-west', secret: false },
      ],
    }
    expect(secretEnvDefaultsOf(config)).toEqual(['tok_default_Zr81Kq'])
    const text =
      '  - { key: PAYMENTS_TOKEN, default: tok_default_Zr81Kq }\n  - { key: REGION, default: eu-west, secret: false }'
    expect(redactEnvDefaults(text, ['tok_default_Zr81Kq'])).toBe(
      '  - { key: PAYMENTS_TOKEN, default: [redacted] }\n  - { key: REGION, default: eu-west, secret: false }'
    )
    expect(redactEnvDefaults('"default": "3000", "port": 3000', ['3000'])).toBe(
      '"default": "[redacted]", "port": 3000'
    )
  })
})

/** An address assembled at run time, so no credential-shaped literal is committed. */
const addressWith = (password: string): string =>
  ['postgres://app', `${password}@db.cornershop.example/catalog`].join(':')

/**
 * A database password found on its own in a report. The whole address is
 * always removed; the password alone is removed where it stands as a word of
 * its own, from 8 characters, so a common word used as a password does not
 * blank that word across the report.
 */
describe('a database password found alone', () => {
  test('under 8 characters, it is not searched for on its own: the word stays readable elsewhere', () => {
    const address = addressWith('kettle')
    const scrubbed = scrubReportText(
      ['Copper kettle sold out', `connect ${address} failed`].join('\n'),
      {
        secretValues: secretEnvValues({ DATABASE_URL: address }),
        projectDirs: [],
        home: undefined,
      }
    )
    expect(scrubbed).not.toContain(address)
    expect(scrubbed).toContain('Copper kettle sold out')
  })

  test('from 8 characters, it is removed where it stands alone, not inside another word', () => {
    const address = addressWith('postgres')
    const scrubbed = scrubReportText(
      [
        'tried postgres as the password',
        'replica postgresql://reader@replica-1.cornershop.example/catalog',
      ].join('\n'),
      {
        secretValues: secretEnvValues({ DATABASE_URL: address }),
        projectDirs: [],
        home: undefined,
      }
    )
    expect(scrubbed).not.toContain('tried postgres as')
    expect(scrubbed).toContain('postgresql://reader@replica-1.cornershop.example/catalog')
  })
})
