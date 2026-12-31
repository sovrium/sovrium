/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  WITHHELD_INVITATION_LINK,
  invitationLine,
  withholdInvitationLinks,
} from './invitation-lines'

describe('withholdInvitationLinks', () => {
  test('replaces the link of an invitation line and keeps its email', () => {
    const lines = [
      'accounts: created 1, invited 1, 0 already present',
      invitationLine('chloe@northwind.example', 'https://crm.example/join?token=abc123'),
      'contacts: created 3 records',
    ]
    expect(withholdInvitationLinks(lines)).toEqual([
      'accounts: created 1, invited 1, 0 already present',
      `invitation: chloe@northwind.example → ${WITHHELD_INVITATION_LINK}`,
      'contacts: created 3 records',
    ])
  })

  test('leaves the line of a table named invitation alone', () => {
    expect(withholdInvitationLinks(['invitation: created 2 records'])).toEqual([
      'invitation: created 2 records',
    ])
  })

  test('withholding twice gives the same lines', () => {
    const once = withholdInvitationLinks([invitationLine('a@b.example', '/join?token=x')])
    expect(withholdInvitationLinks(once)).toEqual(once)
    expect(once.join('\n')).not.toContain('token=')
  })
})
