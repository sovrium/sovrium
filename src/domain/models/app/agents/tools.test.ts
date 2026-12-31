/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AgentActionSchema, AgentCapabilitiesSchema } from './tools'

describe('AgentActionSchema', () => {
  const decode = Schema.decodeUnknownSync(AgentActionSchema)

  test('accepts record actions', () => {
    expect(decode('record.read')).toBe('record.read')
    expect(decode('record.create')).toBe('record.create')
    expect(decode('record.update')).toBe('record.update')
    expect(decode('record.delete')).toBe('record.delete')
  })

  test('accepts state actions', () => {
    expect(decode('state.get')).toBe('state.get')
    expect(decode('state.set')).toBe('state.set')
    expect(decode('state.increment')).toBe('state.increment')
    expect(decode('state.delete')).toBe('state.delete')
    expect(decode('state.list')).toBe('state.list')
  })

  test('accepts http, ai, code actions', () => {
    expect(decode('http.request')).toBe('http.request')
    expect(decode('ai.generate')).toBe('ai.generate')
    expect(decode('ai.classify')).toBe('ai.classify')
    expect(decode('ai.extract')).toBe('ai.extract')
    expect(decode('code.runTypescript')).toBe('code.runTypescript')
  })

  test('accepts email and auth actions', () => {
    expect(decode('email.send')).toBe('email.send')
    expect(decode('auth.createUser')).toBe('auth.createUser')
    expect(decode('auth.assignRole')).toBe('auth.assignRole')
    expect(decode('auth.banUser')).toBe('auth.banUser')
    expect(decode('auth.unbanUser')).toBe('auth.unbanUser')
  })

  test('accepts file actions', () => {
    expect(decode('file.upload')).toBe('file.upload')
    expect(decode('file.download')).toBe('file.download')
    expect(decode('file.delete')).toBe('file.delete')
    expect(decode('file.list')).toBe('file.list')
    expect(decode('file.getMetadata')).toBe('file.getMetadata')
  })

  test('rejects invalid action type', () => {
    expect(() => decode('record.execute')).toThrow()
  })

  test('rejects pipeline-only actions not in agent allowlist', () => {
    expect(() => decode('data.set')).toThrow()
    expect(() => decode('flow.stop')).toThrow()
    expect(() => decode('crypto.hash')).toThrow()
    expect(() => decode('digest.collect')).toThrow()
  })

  // An agent decides its own steps from a prompt, so a tool that reaches beyond
  // the app's own process would hand host control to whatever text the model
  // was given. The `instance` family supervises OTHER apps on the host: it is
  // never an agent tool, whatever the operator gate says.
  test('never offers an instance action, whichever operator', () => {
    expect(AgentActionSchema.literals.filter((action) => action.startsWith('instance.'))).toEqual(
      []
    )
    for (const operator of [
      'status',
      'start',
      'stop',
      'restart',
      'apply',
      'rollback',
      'remove',
      'health',
      'logs',
      'backup',
      'restore',
    ]) {
      expect(() => decode(`instance.${operator}`)).toThrow()
    }
  })

  // A command runs on a server of the team under the account of its connection,
  // and the configuration fixes its text. Offering one to an agent asks who may
  // choose the command and its arguments: that is decided before this list changes.
  test('never offers an ssh action', () => {
    expect(AgentActionSchema.literals.filter((action) => action.startsWith('ssh.'))).toEqual([])
    expect(() => decode('ssh.command')).toThrow()
  })
})

const grantFolders = (folders: readonly string[]) =>
  Schema.decodeSync(AgentCapabilitiesSchema)({
    actions: ['computer.list'],
    computer: { folders },
  })

const grantBrowser = (browser: Readonly<Record<string, unknown>>) =>
  Schema.decodeUnknownSync(AgentCapabilitiesSchema)({
    tables: ['invoices'],
    actions: ['browser.use'],
    browser,
  })

describe('AgentCapabilitiesSchema', () => {
  const decode = Schema.decodeUnknownSync(AgentCapabilitiesSchema)

  test('accepts valid capabilities', () => {
    const result = decode({
      tables: ['tickets', 'customers'],
      actions: ['record.read', 'record.update'],
    })
    expect(result.tables).toEqual(['tickets', 'customers'])
    expect(result.actions).toEqual(['record.read', 'record.update'])
  })

  test('accepts a chat-only agent that lists no table, only its actions', () => {
    const result = decode({ actions: ['email.send', 'manual.search'] })
    expect(result.tables).toBeUndefined()
    expect(result.actions).toEqual(['email.send', 'manual.search'])
  })

  test('rejects empty tables array', () => {
    expect(() => decode({ tables: [], actions: ['record.read'] })).toThrow()
  })

  test('rejects empty actions array', () => {
    expect(() => decode({ tables: ['users'], actions: [] })).toThrow()
  })

  test('rejects invalid action in array', () => {
    expect(() => decode({ tables: ['users'], actions: ['record.drop'] })).toThrow()
  })

  describe('browser.use', () => {
    test('accepts browser.use with the hosts and sessions it may reach', () => {
      const result = decode({
        tables: ['invoices'],
        actions: ['record.list', 'browser.use'],
        browser: {
          allowedHosts: ['portal.example.com', '*.cdn.example.com'],
          sessions: ['portal-admin'],
        },
      })
      expect(result.browser?.allowedHosts).toEqual(['portal.example.com', '*.cdn.example.com'])
      expect(result.browser?.sessions).toEqual(['portal-admin'])
    })

    test('refuses browser.use without browser, and browser without browser.use', () => {
      expect(() => decode({ tables: ['invoices'], actions: ['browser.use'] })).toThrow(/browser/)
      expect(() =>
        decode({
          tables: ['invoices'],
          actions: ['record.read'],
          browser: { allowedHosts: ['portal.example.com'] },
        })
      ).toThrow(/browser/)
    })

    test('refuses an empty host list, a URL as a host and a session name that is not a slug', () => {
      expect(() => grantBrowser({ allowedHosts: [] })).toThrow()
      expect(() => grantBrowser({ allowedHosts: ['https://portal.example.com'] })).toThrow()
      expect(() =>
        grantBrowser({ allowedHosts: ['portal.example.com'], sessions: ['Portal Admin'] })
      ).toThrow()
    })
  })

  describe('computer', () => {
    test('accepts computer tools with the folders they may reach', () => {
      const result = decode({
        tables: ['contracts'],
        actions: ['computer.list', 'computer.read', 'computer.move', 'record.create'],
        computer: { folders: ['contracts', 'contracts-filed'] },
      })
      expect(result.computer?.folders).toEqual(['contracts', 'contracts-filed'])
    })

    test('offers each computer tool and no bucket bridge', () => {
      const actions = [
        'computer.list',
        'computer.read',
        'computer.notify',
        'computer.write',
        'computer.move',
        'computer.copy',
        'computer.open',
      ] as const
      expect(decode({ actions, computer: { folders: ['contracts'] } }).actions).toEqual(actions)
      expect(() =>
        decode({ actions: ['computer.import'], computer: { folders: ['contracts'] } })
      ).toThrow()
      expect(() =>
        decode({ actions: ['computer.export'], computer: { folders: ['contracts'] } })
      ).toThrow()
    })

    test('refuses a computer tool without computer, and computer without a computer tool', () => {
      expect(() => decode({ actions: ['computer.read'] })).toThrow(/computer/)
      expect(() =>
        decode({ actions: ['record.read'], computer: { folders: ['contracts'] } })
      ).toThrow(/computer/)
    })

    test('refuses an empty folder list, and a path, upper case or a template as a folder', () => {
      expect(() => grantFolders([])).toThrow()
      expect(() => grantFolders(['/Users/marie/Contracts'])).toThrow(/never a path/)
      expect(() => grantFolders(['Contracts'])).toThrow(/never a path/)
      expect(() => grantFolders(['{{env.FOLDER}}'])).toThrow(/never a path/)
    })
  })
})
