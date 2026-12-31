/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  areaOf,
  coverageOutcome,
  DOOR_PROBES,
  isCovered,
  isDocumented,
  lostProbes,
  outsideOperationsOf,
  runWriteReceiptCoverage,
  writeKindOf,
  writeOperationsOf,
} from './check-write-receipt-coverage'

describe('writeKindOf: the door’s own answer, on the paths the reference writes', () => {
  test.each([
    ['POST', '/api/tables/{tableId}/records', 'write'],
    ['PATCH', '/api/tables/{tableId}/records/{recordId}', 'write'],
    ['DELETE', '/api/tables/{tableId}/records/batch', 'write'],
    ['POST', '/api/forms/{name}/submissions', 'write'],
    ['PUT', '/api/forms/{name}/submissions/edit/{token}', 'write'],
    ['POST', '/api/buckets/{bucketName}/files', 'write'],
    ['DELETE', '/api/buckets/{bucketName}/files/{filename}', 'write'],
    ['POST', '/api/automations/{name}/webhook', 'entry-point'],
    ['GET', '/api/automations/{name}/webhook', 'entry-point'],
    ['POST', '/api/automations/{name}/trigger', 'entry-point'],
    ['POST', '/api/automations/{name}/form-action', 'entry-point'],
    ['POST', '/api/automations/runs/{runId}/approvals/{approvalId}/approve', 'entry-point'],
    ['GET', '/fn/quote', 'entry-point'],
    ['POST', '/api/auth/admin/ban-user', 'directory'],
    ['PUT', '/api/admin/users/{userId}/groups', 'directory'],
    ['POST', '/api/account/delete', 'directory'],
  ] as const)('%s %s is a %s operation', (method, path, kind) => {
    expect(writeKindOf(method, path)).toBe(kind)
  })

  test.each([
    ['GET', '/api/tables/{tableId}/records'],
    ['HEAD', '/api/tables/{tableId}/records/{recordId}'],
    ['OPTIONS', '/api/tables/{tableId}/records'],
    ['GET', '/api/forms/{name}/submissions/edit/{token}'],
    ['POST', '/api/forms/{name}/steps/{stepId}/advance'],
    ['POST', '/api/automations/runs/{id}/replay'],
    ['POST', '/api/automations/{name}/runs/{id}/replay'],
    ['POST', '/api/internal/automations/tick'],
    ['POST', '/api/auth/sign-in/email'],
    ['POST', '/api/auth/sign-out'],
  ] as const)('%s %s is not a write operation', (method, path) => {
    expect(writeKindOf(method, path)).toBeUndefined()
  })
})

/** A door that lost the writes about a person. */
const withoutDirectory = (method: string, path: string) => {
  const kind = writeKindOf(method, path)
  return kind === 'directory' ? undefined : kind
}

const probe = (method: string, path: string) => ({ method, path, kind: 'write' }) as const

describe('the door probes: the families the reference may not hold', () => {
  test('the door lists every probe as its kind', () => {
    expect(lostProbes(DOOR_PROBES)).toEqual([])
  })

  test('a door that lost a family names each probe it no longer lists', () => {
    const lost = lostProbes(DOOR_PROBES, withoutDirectory)
    expect(lost).toHaveLength(DOOR_PROBES.filter((probe) => probe.kind === 'directory').length)
    expect(lost[0]).toContain(
      'POST /api/auth/admin/ban-user (expected directory, the door says undefined)'
    )
  })

  test('a probe is documented when a reference path of its method serves it', () => {
    const doc = {
      paths: {
        '/api/tables/{tableId}/records': { post: {}, get: {} },
        '/api/admin/users/{userId}/groups': { get: {} },
      },
    }
    expect(isDocumented(probe('POST', '/api/tables/orders/records'), doc)).toBe(true)
    expect(isDocumented(probe('POST', '/api/tables/orders/records/41'), doc)).toBe(false)
    expect(isDocumented(probe('PUT', '/api/admin/users/u1/groups'), doc)).toBe(false)
    expect(isDocumented(probe('POST', '/fn/quote'), doc)).toBe(false)
  })
})

describe('outsideOperationsOf: the non-read operations the door does not list', () => {
  test('lists a writing operation outside the contract, never a read or a contract route', () => {
    expect(
      outsideOperationsOf({
        paths: {
          '/api/tables/{tableId}/records': { get: {}, post: {} },
          '/api/automations/runs/{id}/replay': { post: {} },
          '/api/auth/sign-out': { post: {} },
          '/api/auth/admin/ban-user': { post: {} },
        },
      })
    ).toEqual(['POST /api/auth/sign-out', 'POST /api/automations/runs/{id}/replay'])
  })
})

describe('areaOf: the part of the API an operation belongs to', () => {
  test.each([
    ['/api/tables/{tableId}/records', 'tables'],
    ['/api/auth/admin/ban-user', 'auth'],
    ['/fn/quote', 'fn'],
  ] as const)('%s is in %s', (path, area) => {
    expect(areaOf(path)).toBe(area)
  })
})

describe('writeOperationsOf: what each write operation declares', () => {
  test('inline and $ref declarations are both read, header names case-insensitively', () => {
    const operations = writeOperationsOf({
      paths: {
        '/api/tables/{tableId}/records': {
          parameters: [{ $ref: '#/components/parameters/MutationId' }],
          get: { responses: { '200': {} } },
          post: { responses: { '201': { $ref: '#/components/responses/Wrote' } } },
        },
        '/api/automations/{name}/webhook': {
          post: {
            parameters: [{ in: 'header', name: 'X-SOVRIUM-MUTATION-ID' }],
            responses: { '200': { headers: { 'X-Sovrium-Read-Set': {} } } },
          },
        },
      },
      components: {
        parameters: { MutationId: { in: 'header', name: 'X-Sovrium-Mutation-Id' } },
        responses: { Wrote: { headers: { 'x-sovrium-wrote': {} } } },
      },
    })
    expect(operations).toEqual([
      {
        id: 'POST /api/tables/{tableId}/records',
        kind: 'write',
        mutationId: true,
        wrote: true,
        readSet: false,
      },
      {
        id: 'POST /api/automations/{name}/webhook',
        kind: 'entry-point',
        mutationId: true,
        wrote: false,
        readSet: true,
      },
    ])
    expect(operations.map(isCovered)).toEqual([true, false])
  })

  test('a query parameter of the same name is not the header', () => {
    const [operation] = writeOperationsOf({
      paths: {
        '/api/tables/{tableId}/records': {
          post: { parameters: [{ in: 'query', name: 'X-Sovrium-Mutation-Id' }], responses: {} },
        },
      },
    })
    expect(operation?.mutationId).toBe(false)
  })

  test('an unresolvable $ref declares nothing', () => {
    const [operation] = writeOperationsOf({
      paths: {
        '/api/tables/{tableId}/records': {
          post: {
            parameters: [{ $ref: '#/components/parameters/Missing' }],
            responses: { '201': { $ref: '#/components/responses/Missing' } },
          },
        },
      },
    })
    expect(operation).toMatchObject({ mutationId: false, wrote: false })
  })
})

describe('coverageOutcome: the enforcing verdict', () => {
  const covered = {
    id: 'POST /api/tables/{tableId}/records',
    kind: 'write',
    mutationId: true,
    wrote: true,
    readSet: false,
  } as const

  test('passes when every write operation declares both halves', () => {
    expect(coverageOutcome([covered]).ok).toBe(true)
  })

  test('fails naming each operation that lacks a half, and the fix', () => {
    const outcome = coverageOutcome([
      covered,
      { ...covered, id: 'DELETE /api/tables/{tableId}/records/{recordId}', wrote: false },
      { ...covered, id: 'POST /api/forms/{name}/submissions', mutationId: false },
    ])
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('2 write operation(s) without the full contract')
    expect(outcome.report).toContain(
      'DELETE /api/tables/{tableId}/records/{recordId}: missing X-Sovrium-Wrote'
    )
    expect(outcome.report).toContain(
      'POST /api/forms/{name}/submissions: missing X-Sovrium-Mutation-Id'
    )
    expect(outcome.report).toContain('writeContractRouteOf')
  })
})

describe('runWriteReceiptCoverage on the real API reference', () => {
  test('every write operation declares the contract', () => {
    const outcome = runWriteReceiptCoverage()
    expect(outcome.report).toMatch(/^Write Receipt Coverage: \d+ write operation/)
    expect(outcome.report).not.toContain('without the full contract')
    expect(outcome.ok).toBe(true)
  })

  test('the census holds every write family, floored at 30', () => {
    const count = Number(/: (\d+) write operation/.exec(runWriteReceiptCoverage().report)?.[1])
    expect(count).toBeGreaterThanOrEqual(30)
  })
})
