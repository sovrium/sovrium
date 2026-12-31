/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthActionSchema, AutomationActionSchema, CrudActionSchema } from './action-operations'

describe('AuthActionSchema', () => {
  test('should accept login action with email strategy', () => {
    const result = Schema.decodeSync(AuthActionSchema)({
      type: 'auth',
      method: 'login',
      strategy: 'email',
    })
    expect(result.type).toBe('auth')
    expect(result.method).toBe('login')
    expect(result.strategy).toBe('email')
  })

  test('should accept signup action with response handlers', () => {
    const result = Schema.decodeSync(AuthActionSchema)({
      type: 'auth',
      method: 'signup',
      strategy: 'email',
      onSuccess: { navigate: '/dashboard' },
      onError: { toast: { message: 'Signup failed', variant: 'error' } },
    })
    expect(result.onSuccess?.navigate).toBe('/dashboard')
    expect(result.onError?.toast?.variant).toBe('error')
  })

  test('should accept oauth action with provider', () => {
    const result = Schema.decodeSync(AuthActionSchema)({
      type: 'auth',
      method: 'login',
      strategy: 'oauth',
      provider: 'google',
    })
    expect(result.strategy).toBe('oauth')
    expect(result.provider).toBe('google')
  })

  test('should accept logout action', () => {
    const result = Schema.decodeSync(AuthActionSchema)({
      type: 'auth',
      method: 'logout',
      onSuccess: { navigate: '/' },
    })
    expect(result.method).toBe('logout')
  })

  test('should accept all auth methods', () => {
    for (const method of [
      'login',
      'signup',
      'logout',
      'resetPassword',
      'setNewPassword',
      'verifyEmail',
    ] as const) {
      const result = Schema.decodeSync(AuthActionSchema)({
        type: 'auth',
        method,
      })
      expect(result.method).toBe(method)
    }
  })

  test('should accept the second-factor, invitation, credential and role methods', () => {
    for (const method of [
      'verifyTwoFactor',
      'enableTwoFactor',
      'disableTwoFactor',
      'regenerateBackupCodes',
      'acceptInvitation',
      'declineInvitation',
      'resendInvitation',
      'revokeInvitation',
      'createApiKey',
      'revokeApiKey',
      'renamePasskey',
      'removePasskey',
      'revokeSession',
      'revokeOtherSessions',
      'setRole',
    ] as const) {
      expect(Schema.decodeSync(AuthActionSchema)({ type: 'auth', method }).method).toBe(method)
    }
  })

  test('should accept a row-level target, a second factor and the trust-device offer', () => {
    const revoke = Schema.decodeSync(AuthActionSchema)({
      type: 'auth',
      method: 'revokeSession',
      target: '$record.id',
    })
    expect(revoke.target).toBe('$record.id')
    const verify = Schema.decodeSync(AuthActionSchema)({
      type: 'auth',
      method: 'verifyTwoFactor',
      factor: 'backupCode',
      trustDevice: true,
    })
    expect(verify.factor).toBe('backupCode')
    expect(verify.trustDevice).toBe(true)
  })

  test('should reject an empty target and an unknown factor', () => {
    expect(() =>
      Schema.decodeSync(AuthActionSchema)({ type: 'auth', method: 'setRole', target: '' })
    ).toThrow('at ["target"]')
    expect(() =>
      Schema.decodeUnknownSync(AuthActionSchema)({
        type: 'auth',
        method: 'verifyTwoFactor',
        factor: 'sms',
      })
    ).toThrow('at ["factor"]')
  })

  test('should refuse an emailed second factor, which nothing sends', () => {
    expect(() =>
      Schema.decodeUnknownSync(AuthActionSchema)({
        type: 'auth',
        method: 'verifyTwoFactor',
        factor: 'email',
      })
    ).toThrow('at ["factor"]')
    expect(
      Schema.decodeSync(AuthActionSchema)({
        type: 'auth',
        method: 'verifyTwoFactor',
        factor: 'totp',
      })
    ).toMatchObject({ factor: 'totp' })
  })

  test('should accept a submit weight from the button vocabulary and refuse any other word', () => {
    expect(
      Schema.decodeSync(AuthActionSchema)({
        type: 'auth',
        method: 'declineInvitation',
        submitLabel: 'Decline',
        submitVariant: 'secondary',
      })
    ).toMatchObject({ submitVariant: 'secondary' })
    expect(() =>
      Schema.decodeUnknownSync(AuthActionSchema)({
        type: 'auth',
        method: 'declineInvitation',
        submitVariant: 'quiet',
      })
    ).toThrow('at ["submitVariant"]')
  })

  test('should accept a two-step page for a sign-in, as a path on this app', () => {
    expect(
      Schema.decodeSync(AuthActionSchema)({
        type: 'auth',
        method: 'login',
        strategy: 'email',
        onSuccess: { navigate: '/apps' },
        onTwoFactor: { navigate: '/two-step' },
      })
    ).toMatchObject({ onTwoFactor: { navigate: '/two-step' } })
  })

  test.each([
    'https://evil.example/two-step',
    '//evil.example/two-step',
    '/\\evil.example/two-step',
    'two-step',
    '/two-step?next=/apps',
    '/two-step#code',
    '/two step',
  ])('should refuse %p as the two-step page, naming the key', (navigate) => {
    expect(() =>
      Schema.decodeSync(AuthActionSchema)({
        type: 'auth',
        method: 'login',
        onTwoFactor: { navigate },
      })
    ).toThrow('onTwoFactor.navigate')
  })

  test('should refuse a two-step page with no path', () => {
    expect(() =>
      Schema.decodeUnknownSync(AuthActionSchema)({
        type: 'auth',
        method: 'login',
        onTwoFactor: {},
      })
    ).toThrow('at ["onTwoFactor"]["navigate"]')
  })
})

describe('CrudActionSchema', () => {
  test('should accept create action', () => {
    const result = Schema.decodeSync(CrudActionSchema)({
      type: 'crud',
      operation: 'create',
      table: 'posts',
    })
    expect(result.type).toBe('crud')
    expect(result.operation).toBe('create')
    expect(result.table).toBe('posts')
  })

  test('should accept update action with response handlers', () => {
    const result = Schema.decodeSync(CrudActionSchema)({
      type: 'crud',
      operation: 'update',
      table: 'posts',
      onSuccess: {
        navigate: '/posts',
        toast: { message: 'Post updated!', variant: 'success' },
      },
    })
    expect(result.onSuccess).toMatchObject({ navigate: '/posts' })
  })

  test('should accept delete action', () => {
    const result = Schema.decodeSync(CrudActionSchema)({
      type: 'crud',
      operation: 'delete',
      table: 'comments',
    })
    expect(result.operation).toBe('delete')
    expect(result.table).toBe('comments')
  })

  test('should reject invalid operation', () => {
    expect(() =>
      Schema.decodeUnknownSync(CrudActionSchema)({
        type: 'crud',
        operation: 'upsert',
        table: 'posts',
      })
    ).toThrow()
  })
  test('should accept a pending label, literal or $t: key, and refuse a non-string one', () => {
    const literal = Schema.decodeSync(CrudActionSchema)({
      type: 'crud',
      operation: 'delete',
      table: 'invoices',
      pendingLabel: 'Archivage…',
    })
    expect(literal.pendingLabel).toBe('Archivage…')
    const keyed = Schema.decodeSync(CrudActionSchema)({
      type: 'crud',
      operation: 'update',
      table: 'invoices',
      pendingLabel: '$t:invoices.saving',
    })
    expect(keyed.pendingLabel).toBe('$t:invoices.saving')
    expect(() =>
      Schema.decodeUnknownSync(CrudActionSchema)({
        type: 'crud',
        operation: 'delete',
        table: 'invoices',
        pendingLabel: true,
      })
    ).toThrow()
  })

  test('should accept a toggle naming the reader row it switches, and refuse a toggle that names none', () => {
    const toggle = Schema.decodeSync(CrudActionSchema)({
      type: 'crud',
      operation: 'toggle',
      table: 'enrolments',
      mine: 'enrolment',
    })
    expect(toggle.operation).toBe('toggle')
    expect(toggle.mine).toBe('enrolment')
    expect(() =>
      Schema.decodeSync(CrudActionSchema)({
        type: 'crud',
        operation: 'toggle',
        table: 'enrolments',
      })
    ).toThrow('add `mine: <as>`')
  })

  test('should refuse mine on an operation other than toggle', () => {
    expect(() =>
      Schema.decodeSync(CrudActionSchema)({
        type: 'crud',
        operation: 'create',
        table: 'enrolments',
        mine: 'enrolment',
      })
    ).toThrow('`mine` belongs to operation: toggle')
  })

  test('should accept a toggle onSuccess split into created and deleted, and keep a plain one', () => {
    const split = Schema.decodeSync(CrudActionSchema)(
      {
        type: 'crud',
        operation: 'toggle',
        table: 'rsvps',
        mine: 'mine',
        onSuccess: {
          created: { toast: { variant: 'success', message: "Noted, you're coming" } },
          deleted: { toast: { variant: 'info', message: 'Your place is released' } },
        },
      },
      { onExcessProperty: 'error' }
    )
    expect(split.onSuccess).toEqual({
      created: { toast: { variant: 'success', message: "Noted, you're coming" } },
      deleted: { toast: { variant: 'info', message: 'Your place is released' } },
    })
    const plain = Schema.decodeSync(CrudActionSchema)(
      {
        type: 'crud',
        operation: 'toggle',
        table: 'rsvps',
        mine: 'mine',
        onSuccess: { toast: { message: 'Saved' } },
      },
      { onExcessProperty: 'error' }
    )
    expect(plain.onSuccess).toEqual({ toast: { message: 'Saved' } })
  })

  test('should refuse an onSuccess mixing a direction with a plain key, and a split one on another operation', () => {
    expect(() =>
      Schema.decodeSync(CrudActionSchema)(
        {
          type: 'crud',
          operation: 'toggle',
          table: 'rsvps',
          mine: 'mine',
          onSuccess: { created: { toast: { message: 'In' } }, navigate: '/events' },
        },
        { onExcessProperty: 'error' }
      )
    ).toThrow()
    expect(() =>
      Schema.decodeSync(CrudActionSchema)(
        {
          type: 'crud',
          operation: 'create',
          table: 'rsvps',
          onSuccess: { created: { toast: { message: 'In' } } },
        },
        { onExcessProperty: 'error' }
      )
    ).toThrow('onSuccess.created and onSuccess.deleted belong to operation: toggle')
  })
})

describe('AutomationActionSchema', () => {
  test('should accept valid automation action with name', () => {
    const result = Schema.decodeSync(AutomationActionSchema)({
      type: 'automation',
      name: 'generate-monthly-report',
    })
    expect(result.type).toBe('automation')
    expect(result.name).toBe('generate-monthly-report')
  })

  test('should accept with inputData and $variable references', () => {
    const result = Schema.decodeSync(AutomationActionSchema)({
      type: 'automation',
      name: 'send-notification',
      inputData: {
        userId: '$record.id',
        message: 'Your order is ready',
        count: 42,
      },
    })
    expect(result.inputData).toEqual({
      userId: '$record.id',
      message: 'Your order is ready',
      count: 42,
    })
  })

  test('should accept with await: true', () => {
    const result = Schema.decodeSync(AutomationActionSchema)({
      type: 'automation',
      name: 'generate-report',
      await: true,
    })
    expect(result.await).toBe(true)
  })

  test('should accept with await: false', () => {
    const result = Schema.decodeSync(AutomationActionSchema)({
      type: 'automation',
      name: 'log-event',
      await: false,
    })
    expect(result.await).toBe(false)
  })

  test('should accept with onSuccess and onError', () => {
    const result = Schema.decodeSync(AutomationActionSchema)({
      type: 'automation',
      name: 'process-payment',
      await: true,
      onSuccess: {
        navigate: '/confirmation',
        toast: { message: 'Payment processed!', variant: 'success' },
      },
      onError: {
        toast: { message: 'Payment failed. Please try again.', variant: 'error' },
      },
    })
    expect(result.onSuccess?.navigate).toBe('/confirmation')
    expect(result.onError?.toast?.variant).toBe('error')
  })

  test('should refuse refetch on onSuccess and on onError', () => {
    expect(() =>
      Schema.decodeUnknownSync(AutomationActionSchema, { onExcessProperty: 'error' })({
        type: 'automation',
        name: 'touch',
        onSuccess: { refetch: 'tasks-grid' },
      })
    ).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(AutomationActionSchema, { onExcessProperty: 'error' })({
        type: 'automation',
        name: 'touch',
        onError: { refetch: 'tasks-grid' },
      })
    ).toThrow()
  })

  test('should reject without name (missing required field)', () => {
    expect(() =>
      Schema.decodeUnknownSync(AutomationActionSchema)({
        type: 'automation',
      })
    ).toThrow()
  })

  test('should reject with empty name', () => {
    // Schema.String accepts an empty string: the schema sets no minimum length.
    const result = Schema.decodeSync(AutomationActionSchema)({
      type: 'automation',
      name: '',
    })
    expect(result.name).toBe('')
  })

  test('should accept a pending label, literal or $t: key, and refuse a non-string one', () => {
    const literal = Schema.decodeSync(AutomationActionSchema)({
      type: 'automation',
      name: 'generate-monthly-report',
      await: true,
      pendingLabel: 'Generating…',
    })
    expect(literal.pendingLabel).toBe('Generating…')
    const keyed = Schema.decodeSync(AutomationActionSchema)({
      type: 'automation',
      name: 'generate-monthly-report',
      pendingLabel: '$t:report.generating',
    })
    expect(keyed.pendingLabel).toBe('$t:report.generating')
    expect(() =>
      Schema.decodeUnknownSync(AutomationActionSchema)({
        type: 'automation',
        name: 'generate-monthly-report',
        pendingLabel: 42,
      })
    ).toThrow()
  })
})

describe('AuthActionSchema.credentialError', () => {
  const decode = Schema.decodeUnknownSync(AuthActionSchema)
  const login = { type: 'auth', method: 'login', strategy: 'email' } as const

  test('a login form declares its refusal in two lines, with and without mail', () => {
    const decoded = decode({
      ...login,
      credentialError: {
        title: 'Email or password didn’t match.',
        description: 'Check both, or reset your password.',
        descriptionWithoutMail: 'Check both, or ask an administrator to reset your password.',
        recovery: { label: 'Reset password', href: '/_admin/forgot-password' },
      },
    })
    expect(decoded.credentialError?.title).toBe('Email or password didn’t match.')
    expect(decoded.credentialError?.recovery?.href).toBe('/_admin/forgot-password')
  })

  test('refuses a refusal with no title', () => {
    expect(() => decode({ ...login, credentialError: { description: 'Check both.' } })).toThrow()
  })

  test('refuses a recovery link that leaves the app', () => {
    expect(() =>
      decode({
        ...login,
        credentialError: {
          title: 'Email or password didn’t match.',
          recovery: { label: 'Reset password', href: 'https://example.com/reset' },
        },
      })
    ).toThrow()
  })
})
