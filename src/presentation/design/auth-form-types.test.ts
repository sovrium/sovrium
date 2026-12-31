/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  authFormStringPrefixes,
  authPendingLabelKey,
  authSubmitLabelKey,
  authPendingLabel,
  authSubmitLabel,
  defaultAuthFields,
  isAccountFormMethod,
} from './auth-form-types'

describe('defaultAuthFields — account methods', () => {
  test('the second-factor step asks for one code, named by its factor', () => {
    expect(defaultAuthFields('verifyTwoFactor').map((f) => f.label)).toEqual(['Verification code'])
    expect(defaultAuthFields('verifyTwoFactor', 'backupCode').map((f) => f.label)).toEqual([
      'Recovery code',
    ])
  })

  test('a two-step change and an invitation acceptance ask for the password only', () => {
    const methods = [
      'enableTwoFactor',
      'disableTwoFactor',
      'regenerateBackupCodes',
      'acceptInvitation',
    ]
    for (const method of methods) {
      expect(defaultAuthFields(method).map((f) => f.name)).toEqual(['password'])
    }
  })

  test('a new key asks for its name; declining and signing others out ask for nothing', () => {
    expect(defaultAuthFields('createApiKey').map((f) => f.name)).toEqual(['name'])
    expect(defaultAuthFields('declineInvitation')).toEqual([])
    expect(defaultAuthFields('revokeOtherSessions')).toEqual([])
  })

  test('a credential method keeps email and password', () => {
    expect(defaultAuthFields('login').map((f) => f.name)).toEqual(['email', 'password'])
  })
})

describe('auth form labels', () => {
  test('account methods have their own submit labels and a neutral pending label', () => {
    expect(authSubmitLabel('verifyTwoFactor')).toBe('Verify')
    expect(authSubmitLabel('revokeOtherSessions')).toBe('Sign out of other devices')
    expect(authPendingLabel('createApiKey')).toBe('Saving…')
    expect(authPendingLabel('login')).toBe('Signing in…')
    expect(authSubmitLabel(undefined)).toBe('Sign In')
    expect(authSubmitLabel('regenerateBackupCodes')).toBe('Regenerate codes')
  })

  test('the two-step screens, the sign-in banner, the error summary and the field messages name the engine strings they speak', () => {
    const common = ['auth.fixErrors', 'auth.required', 'auth.invalidEmail']
    expect(authFormStringPrefixes('enableTwoFactor')).toEqual(['twoFactor.', ...common])
    expect(authFormStringPrefixes('regenerateBackupCodes')).toEqual(['twoFactor.', ...common])
    expect(authFormStringPrefixes('login')).toEqual([
      'twoFactor.pendingSignIn',
      'auth.magicLinkSent',
      'auth.invalidCredentials',
      ...common,
    ])
    expect(authFormStringPrefixes('signup')).toEqual(['auth.userExists', ...common])
    expect(authFormStringPrefixes('verifyTwoFactor')).toEqual(['auth.trustDevice', ...common])
    expect(authFormStringPrefixes('createApiKey')).toEqual([
      'apiKeys.copyOnce',
      'apiKeys.copiedConfirm',
      'apiKeys.done',
      ...common,
    ])
  })

  test('the built-in submit and in-flight words name their catalogue keys', () => {
    expect(authSubmitLabelKey('login')).toBe('auth.submit.login')
    expect(authSubmitLabelKey(undefined)).toBe('auth.submit.login')
    expect(authSubmitLabelKey('unlinkAccount')).toBe('auth.submit.unlinkAccount')
    expect(authSubmitLabelKey('verifyTwoFactor')).toBe('twoFactor.verify')
    expect(authSubmitLabelKey('unknown')).toBeUndefined()
    expect(authPendingLabelKey('login')).toBe('auth.pending.login')
    expect(authPendingLabelKey('resetPassword')).toBe('form.sending')
    expect(authPendingLabelKey('setNewPassword')).toBe('form.saving')
    expect(authPendingLabelKey('createApiKey')).toBe('form.saving')
    expect(authPendingLabelKey('verifyTwoFactor')).toBe('auth.pending.verifyTwoFactor')
  })

  test('isAccountFormMethod separates account methods from credential ones', () => {
    expect(isAccountFormMethod('enableTwoFactor')).toBe(true)
    expect(isAccountFormMethod('login')).toBe(false)
    expect(isAccountFormMethod(undefined)).toBe(false)
  })
})
