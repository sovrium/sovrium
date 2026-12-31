/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { CONTRACT_PDF, completedRequest, createContract, signingApp } from './_signing-app'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the evidence chain of a signing request
 *
 * Source: docs/user-stories/as-developer/signatures/evidence-chain.md
 * User Story: US-SIGNATURES-EVIDENCE-CHAIN
 * Spec ID prefix: APP-SIGNATURES-CHAIN-NNN
 *
 * Every criterion completes Ada's and Grace's contract, then checks what the
 * evidence keeps through `sovrium signature verify`, the offline verifier, so
 * no PDF reader is needed.
 */

test.use({ serverMode: 'inprocess' })

/** Download the export of `requestId` into a fresh directory; its path. */
const downloadExport = async (request: APIRequestContext, requestId: string): Promise<string> => {
  const response = await request.get(`/api/signatures/requests/${requestId}/export`)
  expect(response.status()).toBe(200)
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-signature-export-'))
  const path = join(dir, `${requestId}.json`)
  await writeFile(path, await response.body())
  return path
}

/** Run the offline verifier on an export; its exit code and JSON report. */
const verifyExport = async (path: string) => {
  const { exitCode, stdout } = await captureCliCommand('signature', ['verify', path, '--json'])
  return {
    exitCode,
    report: JSON.parse(stdout) as {
      valid: boolean
      erasures: number
      checks: { check: string; outcome: string }[]
    },
  }
}

test.describe('US-SIGNATURES-EVIDENCE-CHAIN: Keep a chained evidence log that survives deletion and honours erasure', () => {
  test(
    'APP-SIGNATURES-CHAIN-001: the export of a completed request verifies offline, its evidence listing every event and no contact in clear',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: Ada's contract, signed by Ada then Grace
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)

      // WHEN: the evidence file is read and the export verified offline
      const evidence = await (
        await request.get(`/api/signatures/requests/${requestId}/evidence`)
      ).text()
      const path = await downloadExport(request, requestId)
      const { exitCode, report } = await verifyExport(path)
      await rm(join(path, '..'), { recursive: true, force: true })

      // THEN: the events run sent, signed by each signer, completed, in order,
      // followed only by the delivery of each signer's copy
      const types = (JSON.parse(evidence).events as { type: string }[]).map((e) => e.type)
      expect(types[0]).toBe('sent')
      expect(types.filter((t) => t === 'signed')).toHaveLength(2)
      expect(types.filter((t) => t !== 'delivered').at(-1)).toBe('completed')
      expect(types.slice(types.indexOf('completed') + 1)).toEqual(['delivered', 'delivered'])

      // THEN: no address appears in clear
      expect(evidence).not.toContain(mailpit.email('ada'))
      expect(evidence).not.toContain(mailpit.email('grace'))

      // THEN: every check passes and the verifier exits 0
      expect(exitCode).toBe(0)
      expect(report.valid).toBe(true)
      expect(report.checks.find((c) => c.check === 'chain')?.outcome).toBe('pass')
    }
  )

  test(
    'APP-SIGNATURES-CHAIN-002: editing one stored event row makes the export fail verification at the chain check',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a completed request
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)

      // WHEN: someone with database access tries to backdate the first signature event
      // THEN: the store refuses the edit
      await expect(
        executeQuery(
          "UPDATE system.signature_evidence SET created_at = created_at - INTERVAL '3 days' WHERE request_id = $1",
          [requestId]
        )
      ).rejects.toThrow()

      // WHEN: the same edit is made in an exported copy, the backdated event rewritten in place
      const path = await downloadExport(request, requestId)
      const bundle = JSON.parse(await readFile(path, 'utf8'))
      const firstSigned = bundle.evidence.events.find((e: { type: string }) => e.type === 'signed')
      firstSigned.at = '2026-01-01T09:00:00.000Z'
      await writeFile(path, JSON.stringify(bundle))
      const { exitCode, report } = await verifyExport(path)
      await rm(join(path, '..'), { recursive: true, force: true })

      // THEN: the verifier exits 1, naming the chain check
      expect(exitCode).toBe(1)
      expect(report.valid).toBe(false)
      expect(report.checks.find((c) => c.check === 'chain')?.outcome).toBe('fail')
    }
  )

  test(
    'APP-SIGNATURES-CHAIN-003: after a signer is erased her contact data is gone, her cell redacted, an erased event appended, and the export still verifies',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a completed request
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)

      // WHEN: the operator erases Ada as a signer of that request
      const erased = await request.post(`/api/signatures/requests/${requestId}/erasures`, {
        data: { signer: 'employee' },
      })
      expect(erased.status()).toBe(200)

      // THEN: no subject row of hers remains, and her signature cell names no signer
      const subjects = await executeQuery(
        "SELECT COUNT(*)::int AS c FROM system.signature_subjects WHERE request_id = $1 AND signer_id IN (SELECT id FROM system.signature_signers WHERE request_id = $1 AND signer_name = 'employee')",
        [requestId]
      )
      expect(subjects.rows[0]?.c).toBe(0)
      const cell = await executeQuery('SELECT employee_signature FROM contracts WHERE id = $1', [
        recordId,
      ])
      expect(JSON.stringify(cell.rows[0]?.employee_signature)).not.toContain('Ada Lovelace')

      // THEN: the chain ends with an erased event and still verifies
      const evidence = await (
        await request.get(`/api/signatures/requests/${requestId}/evidence`)
      ).json()
      expect(evidence.events.at(-1).type).toBe('erased')
      const path = await downloadExport(request, requestId)
      const { exitCode, report } = await verifyExport(path)
      await rm(join(path, '..'), { recursive: true, force: true })
      expect(exitCode).toBe(0)
      expect(report.erasures).toBe(1)
    }
  )

  test(
    'APP-SIGNATURES-CHAIN-004: deleting the record before the retention ends leaves every evidence file in the export',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a completed request
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)

      // WHEN: the contract record is deleted and purged from the trash
      expect((await request.delete(`/api/tables/contracts/records/${recordId}`)).status()).toBe(204)
      await request.delete(`/api/tables/contracts/records/${recordId}?purge=true`)

      // THEN: the export still carries the frozen document, both marks, the signed document and the proof
      const path = await downloadExport(request, requestId)
      const { exitCode, report } = await verifyExport(path)
      await rm(join(path, '..'), { recursive: true, force: true })
      expect(exitCode).toBe(0)
      expect(report.checks.find((c) => c.check === 'files')?.outcome).toBe('pass')
    }
  )

  test(
    'APP-SIGNATURES-CHAIN-005: deleting an evidence file through the bucket route answers 404 and keeps the file',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a completed request and the key of its signed document
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      await completedRequest(request, mailpit, browser, recordId)
      const signed = await executeQuery('SELECT signed_pdf FROM contracts WHERE id = $1', [
        recordId,
      ])
      const key = String(signed.rows[0]?.signed_pdf)

      // WHEN: an admin deletes that file through the bucket file route
      const deleted = await request.delete(
        `/api/buckets/contracts/files/${encodeURIComponent(key)}`
      )

      // THEN: the answer is 404 and the file can still be downloaded
      expect(deleted.status()).toBe(404)
      expect(
        (await request.get(`/api/buckets/contracts/files/${encodeURIComponent(key)}`)).status()
      ).toBe(200)
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-SIGNATURES-CHAIN-REGRESSION: a signed contract keeps verifiable evidence through deletion and erasure',
    { tag: ['@regression', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)

      await test.step('APP-SIGNATURES-CHAIN-001: the export verifies offline', async () => {
        const path = await downloadExport(request, requestId)
        expect((await verifyExport(path)).exitCode).toBe(0)
        await rm(join(path, '..'), { recursive: true, force: true })
      })

      await test.step('APP-SIGNATURES-CHAIN-002: a backdated event is refused by the store and fails the chain check in an export', async () => {
        await expect(
          executeQuery(
            "UPDATE system.signature_evidence SET created_at = created_at - INTERVAL '3 days' WHERE request_id = $1",
            [requestId]
          )
        ).rejects.toThrow()
        const path = await downloadExport(request, requestId)
        const bundle = JSON.parse(await readFile(path, 'utf8'))
        const firstSigned = bundle.evidence.events.find(
          (e: { type: string }) => e.type === 'signed'
        )
        firstSigned.at = '2026-01-01T09:00:00.000Z'
        await writeFile(path, JSON.stringify(bundle))
        const { exitCode, report } = await verifyExport(path)
        await rm(join(path, '..'), { recursive: true, force: true })
        expect(exitCode).toBe(1)
        expect(report.checks.find((c) => c.check === 'chain')?.outcome).toBe('fail')
      })

      await test.step('APP-SIGNATURES-CHAIN-005: the bucket route cannot delete evidence', async () => {
        const signed = await executeQuery('SELECT signed_pdf FROM contracts WHERE id = $1', [
          recordId,
        ])
        const key = encodeURIComponent(String(signed.rows[0]?.signed_pdf))
        expect((await request.delete(`/api/buckets/contracts/files/${key}`)).status()).toBe(404)
        expect((await request.get(`/api/buckets/contracts/files/${key}`)).status()).toBe(200)
      })

      await test.step('APP-SIGNATURES-CHAIN-003: an erasure keeps the chain verifying', async () => {
        await request.post(`/api/signatures/requests/${requestId}/erasures`, {
          data: { signer: 'employee' },
        })
        const path = await downloadExport(request, requestId)
        expect((await verifyExport(path)).report.erasures).toBe(1)
        await rm(join(path, '..'), { recursive: true, force: true })
      })

      await test.step('APP-SIGNATURES-CHAIN-004: deleting the record keeps the evidence', async () => {
        await request.delete(`/api/tables/contracts/records/${recordId}`)
        const path = await downloadExport(request, requestId)
        expect((await verifyExport(path)).exitCode).toBe(0)
        await rm(join(path, '..'), { recursive: true, force: true })
      })
    }
  )
})
