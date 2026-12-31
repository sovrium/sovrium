/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import {
  AUTH_INTERNAL_TABLES,
  SYSTEM_INTERNAL_TABLES,
  InternalTableRegistry,
  getDenylistFields,
  isReservedInternalPrefix,
} from './internal-tables'

describe('InternalTableRegistry', () => {
  test('combines auth and system entries', () => {
    // GIVEN: AUTH_INTERNAL_TABLES (10) + SYSTEM_INTERNAL_TABLES (32)
    // WHEN: Reading the combined registry
    // THEN: Total length matches sum of parts
    expect(InternalTableRegistry.length).toBe(
      AUTH_INTERNAL_TABLES.length + SYSTEM_INTERNAL_TABLES.length
    )
  })

  test('all entries have a non-empty description', () => {
    // GIVEN: The full registry
    // WHEN: Iterating
    // THEN: Every entry has a description (AI-readable; never empty)
    for (const entry of InternalTableRegistry) {
      expect(entry.description.length).toBeGreaterThan(0)
    }
  })

  test('table names are unique within each schema', () => {
    // GIVEN: The full registry
    // WHEN: Grouping by schema
    const authNames = AUTH_INTERNAL_TABLES.map((e) => e.name)
    const systemNames = SYSTEM_INTERNAL_TABLES.map((e) => e.name)

    // THEN: No duplicates within either schema
    expect(new Set(authNames).size).toBe(authNames.length)
    expect(new Set(systemNames).size).toBe(systemNames.length)
  })
})

describe('AUTH_INTERNAL_TABLES — security-critical denylists', () => {
  test('session table denylists session token, ip, and user agent', () => {
    // GIVEN: The session table entry
    const session = AUTH_INTERNAL_TABLES.find((e) => e.name === 'session')

    // THEN: session.token MUST be denylisted (session-hijack prevention)
    expect(session).toBeDefined()
    expect(session?.denylistFields).toContain('token')
    expect(session?.denylistFields).toContain('ipAddress')
    expect(session?.denylistFields).toContain('userAgent')
  })

  test('account table denylists all credential columns', () => {
    // GIVEN: The account table entry
    const account = AUTH_INTERNAL_TABLES.find((e) => e.name === 'account')

    // THEN: All credential-bearing columns are denylisted
    expect(account?.denylistFields).toContain('accessToken')
    expect(account?.denylistFields).toContain('refreshToken')
    expect(account?.denylistFields).toContain('idToken')
    expect(account?.denylistFields).toContain('password')
  })

  test('two_factor table denylists secret and backup codes', () => {
    // GIVEN: The 2FA enrollment table
    const twoFactor = AUTH_INTERNAL_TABLES.find((e) => e.name === 'two_factor')

    // THEN: Exposing TOTP secret would defeat 2FA — must be denylisted
    expect(twoFactor?.denylistFields).toContain('secret')
    expect(twoFactor?.denylistFields).toContain('backupCodes')
  })

  test('verification table denylists OTP value', () => {
    // GIVEN: Email/identity verification table
    const verification = AUTH_INTERNAL_TABLES.find((e) => e.name === 'verification')

    // THEN: The OTP value column is denylisted to prevent replay
    expect(verification?.denylistFields).toContain('value')
  })
})

describe('SYSTEM_INTERNAL_TABLES — security-critical denylists', () => {
  test('webhook_configs denylists the signing secret', () => {
    // GIVEN: Webhook configs table
    const wh = SYSTEM_INTERNAL_TABLES.find((e) => e.name === 'webhook_configs')

    // THEN: secret is denylisted — would let AI forge signed payloads
    expect(wh?.denylistFields).toContain('secret')
  })

  test('ai_messages withholds the text people typed and the answers', () => {
    // GIVEN: AI conversation messages table
    const msgs = SYSTEM_INTERNAL_TABLES.find((e) => e.name === 'ai_messages')

    // THEN: the text, its parts and its tool calls are withheld from the raw
    // tools; a transcript is read through the audited conversation read
    expect(msgs?.denylistFields).toEqual(['content', 'parts', 'toolCalls'])
  })

  test('file_storage_bytea denylists raw bytes column', () => {
    // GIVEN: PostgreSQL bytea fallback storage
    const bytea = SYSTEM_INTERNAL_TABLES.find((e) => e.name === 'file_storage_bytea')

    // THEN: the content column holding the file bytes is denylisted
    expect(bytea?.denylistFields).toContain('content')
  })
})

describe('Secret-bearing tables added with the ordered lists', () => {
  test('form_submissions denylists its share token and submitter identifiers', () => {
    // GIVEN: The form submissions entry
    const submissions = SYSTEM_INTERNAL_TABLES.find((e) => e.name === 'form_submissions')

    // THEN: The four withheld columns are denylisted
    expect(submissions?.denylistFields).toEqual(
      expect.arrayContaining(['shareToken', 'ipAddress', 'submitterIpHash', 'userAgent'])
    )
  })

  test('form_submissions denylists its body and the guest email', () => {
    // GIVEN: The form submissions entry
    const submissions = SYSTEM_INTERNAL_TABLES.find((e) => e.name === 'form_submissions')

    // THEN: Both body columns and the guest email are withheld from raw reads
    expect(submissions?.denylistFields).toEqual(
      expect.arrayContaining(['data', 'submittedData', 'guestEmail'])
    )
    expect(submissions?.description).toContain('guest email')
  })

  test('automation_approval_requests denylists the proposed action payload', () => {
    // GIVEN: The approval requests entry
    const approvals = SYSTEM_INTERNAL_TABLES.find((e) => e.name === 'automation_approval_requests')

    // THEN: The proposed write is denylisted, the approver-facing message is not
    expect(approvals?.denylistFields).toEqual(['actionPayload'])
    expect(approvals?.denylistFields).not.toContain('message')
  })

  test('links denylists its password hash', () => {
    // GIVEN: The links entry
    const links = SYSTEM_INTERNAL_TABLES.find((e) => e.name === 'links')

    // THEN: The password hash is denylisted
    expect(links?.denylistFields).toEqual(['passwordHash'])
  })

  test('connection token tables are never registered', () => {
    // GIVEN: The full registry
    const names = InternalTableRegistry.map((e) => e.name)

    // THEN: Neither OAuth token table is readable, with or without a denylist
    expect(names).not.toContain('connection_tokens')
    expect(names).not.toContain('connection_app_tokens')
  })

  test('signature evidence never exposes a secret verifier or the signer', () => {
    // GIVEN: The five signature evidence tables
    const fields = (name: string) => getDenylistFields('system', name)

    // THEN: The token digest, the code HMAC and the attempt count are stripped
    expect(fields('signature_signers')).toEqual(['tokenHash'])
    expect(fields('signature_challenges')).toEqual(['codeHmac', 'attempts'])
    // AND: The chain's bytes, and every identifying field with its salt
    expect(fields('signature_evidence')).toEqual(['canonicalBytes'])
    expect(fields('signature_subjects')).toEqual([
      'name',
      'email',
      'phone',
      'ipAddress',
      'userAgent',
      'salts',
    ])
    expect(getDenylistFields('system', 'signature_requests')).toEqual([])
  })
})

describe('Coverage of expected tables', () => {
  test('all 10 expected auth tables are registered', () => {
    // GIVEN: Better Auth schema includes user, session, account, verification,
    // two_factor, organization, member, invitation, team, team_member
    const expected = [
      'user',
      'session',
      'account',
      'verification',
      'two_factor',
      'organization',
      'member',
      'invitation',
      'team',
      'team_member',
    ]

    // WHEN: Inspecting the registry
    const registered = AUTH_INTERNAL_TABLES.map((e) => e.name)

    // THEN: Every expected auth table is present
    for (const name of expected) {
      expect(registered).toContain(name)
    }
    expect(registered.length).toBe(expected.length)
  })

  test('all 32 expected system tables are registered', () => {
    // GIVEN: System schema includes audit, automation, webhook, storage,
    // search, migration, analytics, ai, favorites, user_access
    const expected = [
      'activity_logs',
      'automation_definitions',
      'automation_runs',
      'automation_run_steps',
      'automation_approval_requests',
      'automation_pauses',
      'form_submissions',
      'links',
      'webhook_configs',
      'webhook_deliveries',
      'file_storage_metadata',
      'file_storage_bytea',
      'search_indexes',
      'search_index',
      'migration_history',
      'migration_log',
      'schema_checksum',
      'analytics_events',
      'ai_conversations',
      'ai_messages',
      'ai_tool_calls',
      'ai_activity_logs',
      'user_favorites',
      'user_recent_items',
      'user_access',
      'design_system_shares',
      'boot_ledger',
      'signature_requests',
      'signature_signers',
      'signature_challenges',
      'signature_evidence',
      'signature_subjects',
    ]

    // WHEN: Inspecting the registry
    const registered = SYSTEM_INTERNAL_TABLES.map((e) => e.name)

    // THEN: Every expected system table is present
    for (const name of expected) {
      expect(registered).toContain(name)
    }
    expect(registered.length).toBe(expected.length)
  })
})

describe('getDenylistFields()', () => {
  test('returns denylist for known table', () => {
    // GIVEN: The session table is in the registry
    // WHEN: Querying for its denylist
    const fields = getDenylistFields('auth', 'session')

    // THEN: Returns the same set
    expect(fields).toContain('token')
    expect(fields).toContain('ipAddress')
  })

  test('returns empty array for unknown table', () => {
    // GIVEN: A table not in the registry
    // WHEN: Querying
    const fields = getDenylistFields('auth', 'nonexistent')

    // THEN: Empty array (not undefined)
    expect(fields).toEqual([])
  })

  test('schema mismatch returns empty array', () => {
    // GIVEN: 'session' exists in auth, not in system
    // WHEN: Querying with the wrong schema
    const fields = getDenylistFields('system', 'session')

    // THEN: No match, empty
    expect(fields).toEqual([])
  })
})

describe('isReservedInternalPrefix()', () => {
  test('returns true for auth_-prefixed names', () => {
    expect(isReservedInternalPrefix('auth_user')).toBe(true)
    expect(isReservedInternalPrefix('auth_session')).toBe(true)
  })

  test('returns true for system_-prefixed names', () => {
    expect(isReservedInternalPrefix('system_activity_logs')).toBe(true)
    expect(isReservedInternalPrefix('system_anything')).toBe(true)
  })

  test('returns false for ordinary user-defined table names', () => {
    expect(isReservedInternalPrefix('customers')).toBe(false)
    expect(isReservedInternalPrefix('orders')).toBe(false)
    expect(isReservedInternalPrefix('user')).toBe(false) // No underscore = not reserved
    expect(isReservedInternalPrefix('authors')).toBe(false) // 'auth' but not 'auth_'
    expect(isReservedInternalPrefix('systems')).toBe(false)
    expect(isReservedInternalPrefix('Systems Inventory')).toBe(false)
  })

  test('reads the name the table is stored under, not the name as written', () => {
    expect(isReservedInternalPrefix('Auth User')).toBe(true)
    expect(isReservedInternalPrefix('System Activity Logs')).toBe(true)
    expect(isReservedInternalPrefix('system-notes')).toBe(true)
  })
})
