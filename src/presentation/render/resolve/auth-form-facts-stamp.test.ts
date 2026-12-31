/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { credentialErrorStamp } from './auth-form-facts-stamp'

const declared = {
  title: 'Email or password didn’t match.',
  description: 'Check both, or reset your password.',
  descriptionWithoutMail: 'Check both, or ask an administrator.',
  recovery: { label: 'reset your password', href: '/forgot-password' },
}

const signIn = (action: Record<string, unknown>) => ({
  type: 'form',
  action: { type: 'auth', strategy: 'email', ...action },
})

const stamped = (node: Record<string, unknown>, canSendMail: boolean) =>
  (credentialErrorStamp(canSendMail)(node)['action'] as Record<string, unknown>)['_credentialError']

describe('credentialErrorStamp', () => {
  test('where mail can leave, keeps the description and the recovery link', () => {
    expect(stamped(signIn({ method: 'login', credentialError: declared }), true)).toEqual({
      title: declared.title,
      description: declared.description,
      recovery: declared.recovery,
    })
  })

  test('with no mail, draws the mail-less line and drops the link', () => {
    expect(stamped(signIn({ credentialError: declared }), false)).toEqual({
      title: declared.title,
      description: declared.descriptionWithoutMail,
    })
  })

  test('with no mail and no mail-less line, falls back to the description', () => {
    const { descriptionWithoutMail: _omitted, ...rest } = declared
    expect(stamped(signIn({ credentialError: rest }), false)).toEqual({
      title: declared.title,
      description: declared.description,
    })
  })

  test('leaves a form declaring none, and any other method, untouched', () => {
    const plain = signIn({ method: 'login' })
    expect(credentialErrorStamp(true)(plain)).toBe(plain)
    const signUp = signIn({ method: 'signup', credentialError: declared })
    expect(credentialErrorStamp(true)(signUp)).toBe(signUp)
  })
})
