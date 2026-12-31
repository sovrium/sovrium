/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAccountDeletionTemplateLink } from './account-deletion-template-validation'

const notice = {
  subject: 'Your account has been deleted',
  text: 'Hi $name, the account $email has been deleted.',
  html: '<p>Hi $name, the account $email has been deleted.</p>',
}

describe('validateAccountDeletionTemplateLink', () => {
  test('accepts a config with no custom accountDeletion template', () => {
    expect(validateAccountDeletionTemplateLink({})).toBeUndefined()
    expect(validateAccountDeletionTemplateLink({ emailTemplates: {} })).toBeUndefined()
  })

  test('does not check the template when immediate deletion is off', () => {
    expect(
      validateAccountDeletionTemplateLink({
        immediateAccountDeletion: false,
        emailTemplates: { accountDeletion: notice },
      })
    ).toBeUndefined()
    expect(
      validateAccountDeletionTemplateLink({
        immediateAccountDeletion: false,
        emailTemplates: { accountDeletion: { subject: 'Bye' } },
      })
    ).toBeUndefined()
  })

  test('checks the template when immediate deletion is explicitly on', () => {
    expect(
      validateAccountDeletionTemplateLink({
        immediateAccountDeletion: true,
        emailTemplates: { accountDeletion: notice },
      })
    ).toContain('auth.emailTemplates.accountDeletion.text')
  })

  test('refuses a template with no body', () => {
    const message = validateAccountDeletionTemplateLink({
      emailTemplates: { accountDeletion: { subject: 'Confirm with $url' } },
    })
    expect(message).toContain('auth.emailTemplates.accountDeletion')
    expect(message).toContain('no body')
    expect(message).toContain('$url')
    expect(message).toContain('immediateAccountDeletion: false')
  })

  test('refuses a text part without $url, naming it', () => {
    const message = validateAccountDeletionTemplateLink({
      emailTemplates: {
        accountDeletion: { subject: 'Confirm', text: 'No link here', html: '<a href="$url">x</a>' },
      },
    })
    expect(message).toContain('accountDeletion.text')
    expect(message).not.toContain('accountDeletion.html')
  })

  test('refuses an html part without $url, naming it', () => {
    const message = validateAccountDeletionTemplateLink({
      emailTemplates: {
        accountDeletion: { subject: 'Confirm', text: 'Open $url', html: '<p>No link</p>' },
      },
    })
    expect(message).toContain('accountDeletion.html')
  })

  test('does not count $urls as the $url variable', () => {
    expect(
      validateAccountDeletionTemplateLink({
        emailTemplates: { accountDeletion: { subject: 'Confirm', text: 'See $urls' } },
      })
    ).toContain('accountDeletion.text')
  })

  test('accepts a template carrying $url in every part it supplies', () => {
    expect(
      validateAccountDeletionTemplateLink({
        emailTemplates: {
          accountDeletion: { subject: 'Confirm', text: 'Open $url.', html: '<a href="$url">x</a>' },
        },
      })
    ).toBeUndefined()
    expect(
      validateAccountDeletionTemplateLink({
        emailTemplates: { accountDeletion: { subject: 'Confirm', html: '<a href="$url">x</a>' } },
      })
    ).toBeUndefined()
  })

  test('does not quote template content in the message', () => {
    const message = validateAccountDeletionTemplateLink({
      emailTemplates: { accountDeletion: notice },
    })
    expect(message).not.toContain('has been deleted')
  })
})
