/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  frozenSigners,
  isSigningSessionLive,
  isUnendedRequest,
  mayReplaySignature,
  positionsInvitedAtSend,
  requestStatusOf,
  signatureTriggerPayload,
  signerStatusOf,
  signerWithoutContact,
  signerWithoutPhone,
  signingLinkPath,
  signingPagePaths,
  statusAfterSignatures,
  requestEndedAtMs,
  signerAccountLinks,
} from './signature-request-service'
import type { App } from '@/domain/models/app'

const NOW = Date.parse('2026-11-03T10:00:00.000Z')
const LATER = '2026-11-04T10:00:00.000Z'
const EARLIER = '2026-11-02T10:00:00.000Z'

const flow = {
  name: 'employment_contract',
  signers: [
    {
      ...{ name: 'employee', email: '$record.employee_email' },
      ...{ displayName: '$record.employee_name', field: 'employee_signature' },
    },
    { name: 'manager', email: 'grace@example.com', field: 'manager_signature' },
  ],
}

/** A stand-in for the record substitution the send runs: `$record.<field>` read from `row`. */
const resolve =
  (row: Readonly<Record<string, string>>) =>
  (template: string): string =>
    template.replace(/\$record\.(\w+)/g, (_match, field: string) => row[field] ?? '')

const record = { title: 'Senior engineer', employee_email: 'ada@example.com', employee_name: 'Ada' }

describe('request and signer statuses', () => {
  test('reads the stored statuses as the API says them', () => {
    expect(requestStatusOf('pending')).toBe('sent')
    expect(requestStatusOf('signing')).toBe('in-progress')
    expect(requestStatusOf('completed')).toBe('completed')
    expect(signerStatusOf('invited')).toBe('sent')
    expect(signerStatusOf('verified')).toBe('sent')
    expect(signerStatusOf('signed')).toBe('signed')
    expect(signerStatusOf('waiting')).toBe('waiting')
  })

  test('tells an unended request from one that ended', () => {
    expect(['pending', 'signing', 'sealing'].map(isUnendedRequest)).toEqual([true, true, true])
    expect(['completed', 'declined', 'cancelled', 'expired'].map(isUnendedRequest)).toEqual([
      false,
      false,
      false,
      false,
    ])
  })

  test('moves to sealing once every signer has signed', () => {
    expect(statusAfterSignatures(1, 2)).toBe('signing')
    expect(statusAfterSignatures(2, 2)).toBe('sealing')
  })

  test('invites the first signer in sequence, every signer in parallel', () => {
    expect(positionsInvitedAtSend('sequential', 3)).toEqual([0])
    expect(positionsInvitedAtSend('parallel', 3)).toEqual([0, 1, 2])
  })
})

describe('what a send freezes', () => {
  test('reads each signer’s address and name once, the address standing in for a missing name', () => {
    expect(frozenSigners(flow, resolve(record))).toEqual([
      {
        ...{ name: 'employee', position: 0, field: 'employee_signature' },
        ...{ email: 'ada@example.com', displayName: 'Ada' },
      },
      {
        ...{ name: 'manager', position: 1, field: 'manager_signature' },
        ...{ email: 'grace@example.com', displayName: 'grace@example.com' },
      },
    ])
  })

  test('names the first signer with no address to write to', () => {
    const signers = frozenSigners(flow, resolve({ ...record, employee_email: '' }))
    expect(signerWithoutContact(signers)?.name).toBe('employee')
    expect(signerWithoutContact(frozenSigners(flow, resolve(record)))).toBeUndefined()
  })

  test('reads each phone only for a flow texting its codes, in international format', () => {
    const texting = {
      name: 'employment_contract',
      verify: { sms: { connection: 'twilio-main' } },
      signers: [
        { ...flow.signers[0]!, phone: '$record.employee_phone' },
        { ...flow.signers[1]!, phone: '+44 (20) 7946-0018' },
      ],
    }
    const withPhones = frozenSigners(
      texting,
      resolve({ ...record, employee_phone: '+33 6 39 98 56 78' })
    )
    expect(withPhones.map((signer) => signer.phone)).toEqual(['+33639985678', '+442079460018'])
    expect(signerWithoutPhone(texting, withPhones)).toBeUndefined()
    const { verify: _verify, ...emailOnly } = texting
    expect(frozenSigners(emailOnly, resolve(record))[0]).not.toHaveProperty('phone')
  })

  test('names the first texted signer whose phone is missing or local', () => {
    const texting = {
      name: 'employment_contract',
      verify: { sms: { connection: 'twilio-main' } },
      signers: [{ ...flow.signers[0]!, phone: '$record.employee_phone' }],
    }
    const blank = frozenSigners(texting, resolve(record))
    expect(signerWithoutPhone(texting, blank)?.name).toBe('employee')
    const local = frozenSigners(texting, resolve({ ...record, employee_phone: '06 39 98 56 78' }))
    expect(signerWithoutPhone(texting, local)?.name).toBe('employee')
    expect(signerWithoutPhone({}, local)).toBeUndefined()
  })
})

describe('links and pages', () => {
  test('puts the token in the :token segment of the page path', () => {
    expect(signingLinkPath('/sign/:token', 'abc')).toBe('/sign/abc')
    expect(signingLinkPath('/contracts/:token/sign', 'abc')).toBe('/contracts/abc/sign')
  })

  test('lists the paths of the pages a flow opens, when they carry a token', () => {
    const app = {
      signatures: [{ surface: { page: 'contract_signing' } }],
      pages: [
        { name: 'contract_signing', path: '/sign/:token' },
        { name: 'home', path: '/' },
      ],
    } as unknown as App
    expect(signingPagePaths(app)).toEqual(['/sign/:token'])
  })
})

describe('signing sessions', () => {
  const live = {
    requestStatus: 'pending',
    signerStatus: 'invited',
    tokenExpiresAt: LATER,
    requestExpiresAt: LATER,
  }

  test('acts while the request is open, the signer invited and nothing past its deadline', () => {
    expect(isSigningSessionLive(live, NOW)).toBe(true)
    expect(isSigningSessionLive({ ...live, requestStatus: 'signing' }, NOW)).toBe(true)
  })

  test('answers as unknown once the request ended, the signer acted or a deadline passed', () => {
    expect(isSigningSessionLive({ ...live, requestStatus: 'cancelled' }, NOW)).toBe(false)
    expect(isSigningSessionLive({ ...live, requestStatus: 'sealing' }, NOW)).toBe(false)
    expect(isSigningSessionLive({ ...live, signerStatus: 'signed' }, NOW)).toBe(false)
    expect(isSigningSessionLive({ ...live, tokenExpiresAt: EARLIER }, NOW)).toBe(false)
    expect(isSigningSessionLive({ ...live, requestExpiresAt: EARLIER }, NOW)).toBe(false)
  })

  test('answers a signature again only while its request was not declined, cancelled or expired', () => {
    const signed = { ...live, signerStatus: 'signed' }
    expect(mayReplaySignature({ ...signed, requestStatus: 'signing' })).toBe(true)
    expect(mayReplaySignature({ ...signed, requestStatus: 'completed' })).toBe(true)
    expect(mayReplaySignature({ ...signed, requestStatus: 'cancelled' })).toBe(false)
    expect(mayReplaySignature(live)).toBe(false)
  })
})

describe('signatureTriggerPayload', () => {
  test('carries the signer and a reason only when there is one', () => {
    expect(signatureTriggerPayload({ requestId: 'r', event: 'sent', status: 'sent' })).toEqual({
      requestId: 'r',
      event: 'sent',
      status: 'sent',
    })
    expect(
      signatureTriggerPayload({
        ...{ requestId: 'r', event: 'declined', status: 'declined' },
        ...{ signer: 'manager', reason: '' },
      })
    ).toEqual({ requestId: 'r', event: 'declined', status: 'declined', signer: 'manager' })
  })
})

describe('requestEndedAtMs', () => {
  test('an expired request ended at its deadline, any other end when it was made', () => {
    expect(requestEndedAtMs({ status: 'expired', expiresAtMs: 1000, nowMs: 9000 })).toBe(1000)
    expect(requestEndedAtMs({ status: 'cancelled', expiresAtMs: 1000, nowMs: 9000 })).toBe(9000)
    expect(requestEndedAtMs({ status: 'expired', expiresAtMs: undefined, nowMs: 9000 })).toBe(9000)
    // A deadline still ahead is never an end in the future.
    expect(requestEndedAtMs({ status: 'expired', expiresAtMs: 9500, nowMs: 9000 })).toBe(9000)
  })
})

describe('signerAccountLinks', () => {
  test('links a signer to the account holding her address, case ignored, and no one else', () => {
    const accounts = new Map([['ada@example.com', 'u-ada']])
    expect(
      signerAccountLinks(
        [
          { name: 'employee', email: ' Ada@Example.com ' },
          { name: 'manager', email: 'grace@example.com' },
        ],
        accounts
      )
    ).toEqual([{ signerName: 'employee', userId: 'u-ada' }])
  })
})

describe('signerWithoutContact, address length', () => {
  test('a signer whose address is longer than 254 characters cannot be written to', () => {
    const signers = frozenSigners(
      flow,
      resolve({ ...record, employee_email: `${'a'.repeat(250)}@example.org` })
    )
    expect(signerWithoutContact(signers)?.name).toBe('employee')
  })
})
