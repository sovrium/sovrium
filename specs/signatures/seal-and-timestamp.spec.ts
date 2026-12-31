/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { createTestSigner } from '@/specs/fixtures/esign-pki'
import { startTsaDouble } from '@/specs/fixtures/tsa-double'
import {
  CONTRACT_PDF,
  completedRequest,
  createContract,
  exportFileOf,
  mailIdsOf,
  sha256Of,
  signingApp,
  signingLinkFor,
  signThroughLink,
} from './_signing-app'
import type { ServerFixtures } from '@/specs/fixtures'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { TsaDouble } from '@/specs/fixtures/tsa-double'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for the organisation seal and the log timestamp
 *
 * Source: docs/user-stories/as-developer/signatures/seal-and-timestamp.md
 * User Story: US-SIGNATURES-SEAL-AND-TIMESTAMP
 * Spec ID prefix: APP-SIGNATURES-SEAL-NNN
 *
 * 001 is read through the request status and the evidence file, so it runs
 * without a PDF reader. 004 to 007 are the sealed half: a throwaway P-256 seal
 * (`esign-pki.ts`) and the RFC 3161 double (`tsa-double.ts`), checked through `sovrium signature verify`, never a PDF
 * reader. 006 to 008 read the delivery links each signer is mailed.
 *
 * 003 reads the first bytes of a signed document, so it needs a completed
 * request.
 */

test.use({ serverMode: 'inprocess' })

/** A throwaway organisation seal: its key and its one-certificate chain, PEM. */
const makeSeal = () => {
  const signer = createTestSigner({ commonName: 'HR Signing Seal' })
  return {
    key: signer.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    chain: signer.certificatePem,
  }
}

/**
 * Boot the HR app spawned with a seal and a timestamp authority, at `at` when
 * given and on a fresh database when `fresh`; the seal it uses.
 */
const bootSealed = async (
  startServerWithSchema: ServerFixtures['startServerWithSchema'],
  tsa: TsaDouble,
  at?: number,
  fresh = false
) => {
  const seal = makeSeal()
  await startServerWithSchema(signingApp(), {
    mode: 'spawn',
    ...(fresh ? { freshDatabase: true } : {}),
    env: {
      SIGNATURE_SEAL_KEY: seal.key,
      SIGNATURE_SEAL_CERT_CHAIN: seal.chain,
      SIGNATURE_TSA_URL: tsa.url,
      ...(at === undefined ? {} : { SOVRIUM_DEV_CLOCK: new Date(at).toISOString() }),
    },
  })
  return seal
}

/** Run the offline verifier on the export of `requestId`, trusting `roots` when given. */
const verifyExportOf = async (request: APIRequestContext, requestId: string, roots?: string) => {
  const exported = await request.get(`/api/signatures/requests/${requestId}/export`)
  expect(exported.status()).toBe(200)
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-sealed-export-'))
  const path = join(dir, `${requestId}.json`)
  await writeFile(path, await exported.body())
  try {
    const { exitCode, stdout } = await captureCliCommand(
      'signature',
      ['verify', path, '--json'],
      roots === undefined ? {} : { env: { SIGNATURE_SEAL_CERT_CHAIN: roots } }
    )
    const report = JSON.parse(stdout) as {
      valid: boolean
      checks: { check: string; outcome: string }[]
    }
    const outcome = (check: string) => report.checks.find((line) => line.check === check)?.outcome
    return { exitCode, valid: report.valid, seal: outcome('seal'), timestamp: outcome('timestamp') }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/**
 * The delivery link mailed to `mailbox` once its request completed: its path,
 * ending in `/` (a file name follows), and the origin the mail named. A mail
 * whose id is in `seen` (`mailIdsOf`) is skipped, for a test that completes
 * more than one request.
 */
const deliveryLinkFor = async (
  mailpit: MailpitHelper,
  mailbox: string,
  seen: readonly string[] = []
): Promise<{ readonly path: string; readonly origin: string | undefined }> => {
  const mail = await mailpit.waitForEmail(
    (e) =>
      e.To[0]?.Address === mailpit.email(mailbox) &&
      e.Subject.includes('your signed document') &&
      !seen.includes(e.ID)
  )
  const found = /(https?:\/\/[^\s/]+)?(\/api\/signatures\/deliveries\/[A-Za-z0-9_-]{43}\/)/.exec(
    mail.Text
  )
  expect(found?.[2], `no delivery link in the mail to ${mailbox}`).toBeDefined()
  return { path: found?.[2] as string, origin: found?.[1] }
}

test.describe('US-SIGNATURES-SEAL-AND-TIMESTAMP: Seal the signed document and timestamp the log', () => {
  test(
    'APP-SIGNATURES-SEAL-001: without a seal key the request completes unsealed and says so in its status and evidence',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a server with no SIGNATURE_SEAL_KEY, and Ada's contract signed by both signers
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)

      // WHEN: the request status and its evidence file are read
      const status = await (await request.get(`/api/signatures/requests/${requestId}`)).json()
      const evidence = await (
        await request.get(`/api/signatures/requests/${requestId}/evidence`)
      ).json()

      // THEN: the request completed, unsealed and untimestamped, and the evidence carries no seal
      expect(status).toMatchObject({ status: 'completed', sealed: false, timestamped: false })
      expect(evidence.seal).toBeUndefined()
      expect(evidence.events.map((e: { type: string }) => e.type)).not.toContain('sealed')
    }
  )

  test(
    'APP-SIGNATURES-SEAL-002: with an unreachable timestamp authority a signed request stays sealing and does not complete',
    { tag: ['@spec', '@domain:signatures'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
      browser,
    }) => {
      // GIVEN: a server whose timestamp authority listens nowhere
      await startServerWithSchema(signingApp(), {
        mode: 'spawn',
        env: { SIGNATURE_TSA_URL: 'http://127.0.0.1:9/tsr' },
      })
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const sent = await request.post('/api/automations/send-contract/webhook', {
        data: { recordId },
      })
      const requestId = (await sent.json()).output.requestId as string

      // WHEN: both signers sign
      await signThroughLink(browser, await signingLinkFor(mailpit, 'ada'), 'Ada Lovelace')
      await signThroughLink(browser, await signingLinkFor(mailpit, 'grace'), 'Grace Hopper')

      // THEN: the request and the record read sealing, and no completed event exists
      await expect
        .poll(
          async () =>
            (await (await request.get(`/api/signatures/requests/${requestId}`)).json()).status
        )
        .toBe('sealing')
      expect(
        (await executeQuery('SELECT signing_status FROM contracts WHERE id = $1', [recordId]))
          .rows[0]?.signing_status
      ).toBe('sealing')
      const evidence = await (
        await request.get(`/api/signatures/requests/${requestId}/evidence`)
      ).json()
      expect(evidence.events.map((e: { type: string }) => e.type)).not.toContain('completed')
    }
  )

  test(
    'APP-SIGNATURES-SEAL-003: the signed document begins with the exact bytes of the frozen copy, so the fingerprint every signer signed covers all she was shown',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: Ada's contract signed by both signers
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)

      // WHEN: the frozen copy and the signed document are read from the export
      const frozen = await exportFileOf(request, requestId, 'frozen-document')
      const signed = await exportFileOf(request, requestId, 'signed-document')
      const status = await (await request.get(`/api/signatures/requests/${requestId}`)).json()

      // THEN: the frozen copy is the fingerprint the request reports
      expect(sha256Of(frozen)).toBe(status.documentHash)

      // THEN: the signed document is the frozen copy, byte for byte, followed by one update
      expect(signed.length).toBeGreaterThan(frozen.length)
      expect(signed.subarray(0, frozen.length).equals(frozen)).toBe(true)
      const appended = signed.subarray(frozen.length).toString('latin1')
      expect(appended.match(/%%EOF/g) ?? []).toHaveLength(1)
    }
  )

  test(
    'APP-SIGNATURES-SEAL-004: with a seal key and a timestamp authority, the request completes sealed and timestamped, and the verifier passes the seal and the timestamp when given their roots',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: the HR app with an organisation seal and a timestamp authority
      const tsa = await startTsaDouble()
      try {
        const seal = await bootSealed(startServerWithSchema, tsa)
        await createAuthenticatedAdmin()
        const recordId = await createContract(request, mailpit, await CONTRACT_PDF())

        // WHEN: Ada and Grace sign, and the export is checked trusting the seal's and the authority's certificates
        const requestId = await completedRequest(request, mailpit, browser, recordId)
        const status = await (await request.get(`/api/signatures/requests/${requestId}`)).json()
        const verdict = await verifyExportOf(request, requestId, seal.chain + tsa.certificatePem)

        // THEN: the status says sealed and timestamped, and the authority was asked once at least
        expect(status).toMatchObject({ status: 'completed', sealed: true, timestamped: true })
        expect(tsa.requests.length).toBeGreaterThan(0)

        // THEN: the export is valid, its seal and its timestamp pass
        expect(verdict).toEqual({ exitCode: 0, valid: true, seal: 'pass', timestamp: 'pass' })
      } finally {
        await tsa.stop()
      }
    }
  )

  test(
    'APP-SIGNATURES-SEAL-005: a verifier not given the roots reports the seal and the timestamp untrusted, and the export still valid',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a request completed under a self-signed seal and a timestamp authority
      const tsa = await startTsaDouble()
      try {
        await bootSealed(startServerWithSchema, tsa)
        await createAuthenticatedAdmin()
        const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
        const requestId = await completedRequest(request, mailpit, browser, recordId)

        // WHEN: the export is checked on a machine that trusts neither certificate
        const verdict = await verifyExportOf(request, requestId)

        // THEN: the cryptography holds but the roots are unknown: untrusted, not failed
        expect(verdict).toEqual({
          exitCode: 0,
          valid: true,
          seal: 'untrusted',
          timestamp: 'untrusted',
        })
      } finally {
        await tsa.stop()
      }
    }
  )

  test(
    'APP-SIGNATURES-SEAL-006: each signer is mailed a link of her own that serves the sealed document and the proof file the export holds',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a sealed request completed by Ada and Grace
      const tsa = await startTsaDouble()
      try {
        await bootSealed(startServerWithSchema, tsa)
        await createAuthenticatedAdmin()
        const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
        const requestId = await completedRequest(request, mailpit, browser, recordId)

        // WHEN: Ada opens her delivery link with no session, for both files
        const link = await deliveryLinkFor(mailpit, 'ada')
        const anonymous = await browser.newContext(
          link.origin === undefined ? {} : { baseURL: link.origin }
        )
        const signed = await anonymous.request.get(`${link.path}signed.pdf`)
        const proof = await anonymous.request.get(`${link.path}proof.pdf`)
        // The bodies are read before the context closes: closing it disposes them.
        const signedBytes = await signed.body()
        const proofBytes = await proof.body()
        await anonymous.close()

        // THEN: both are PDFs, byte for byte the sealed document and the proof the export holds
        expect(signed.status()).toBe(200)
        expect(signed.headers()['content-type']).toContain('application/pdf')
        expect(proof.status()).toBe(200)
        expect(sha256Of(signedBytes)).toBe(
          sha256Of(await exportFileOf(request, requestId, 'signed-document'))
        )
        expect(sha256Of(proofBytes)).toBe(sha256Of(await exportFileOf(request, requestId, 'proof')))

        // THEN: Grace was mailed a link of her own
        expect((await deliveryLinkFor(mailpit, 'grace')).path).not.toBe(link.path)
      } finally {
        await tsa.stop()
      }
    }
  )

  test(
    'APP-SIGNATURES-SEAL-007: a delivery link past its seven days answers the same not-found as a link nobody issued',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a sealed request completed today, Ada's delivery link in hand
      const tsa = await startTsaDouble()
      try {
        await bootSealed(startServerWithSchema, tsa)
        await createAuthenticatedAdmin()
        const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
        const completedAt = Date.now()
        await completedRequest(request, mailpit, browser, recordId)
        const link = await deliveryLinkFor(mailpit, 'ada')
        const seen = await mailIdsOf(mailpit)

        // WHEN: the server restarts eight days later on the same database, and the link is opened
        await bootSealed(startServerWithSchema, tsa, completedAt + 8 * 24 * 60 * 60_000)
        const expired = await request.get(`${link.path}signed.pdf`)
        const unknown = await request.get(`/api/signatures/deliveries/${'u'.repeat(43)}/signed.pdf`)

        // THEN: the expired link answers 404 with the body of a link nobody issued, and nothing is mailed again
        expect(expired.status()).toBe(404)
        expect(await expired.text()).toBe(await unknown.text())
        expect((await mailpit.getEmails()).filter((e) => !seen.includes(e.ID))).toHaveLength(0)
      } finally {
        await tsa.stop()
      }
    }
  )

  test(
    'APP-SIGNATURES-SEAL-008: once she has signed, a signer’s signing link opens neither the page nor a delivered file, and only her own delivery token serves her copy',
    { tag: ['@spec', '@domain:signatures'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: a contract Ada then Grace signed, Ada's signing link and both delivery links in hand
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const seen = await mailIdsOf(mailpit)
      await request.post('/api/automations/send-contract/webhook', { data: { recordId } })
      const signingLink = await signingLinkFor(mailpit, 'ada', seen)
      await signThroughLink(browser, signingLink, 'Ada Lovelace')
      await signThroughLink(browser, await signingLinkFor(mailpit, 'grace', seen), 'Grace Hopper')
      const ada = await deliveryLinkFor(mailpit, 'ada')
      const grace = await deliveryLinkFor(mailpit, 'grace')
      const signingToken = signingLink.split('/').at(-1) as string
      const adaToken = ada.path.split('/').at(-2) as string
      const unknown = await request.get(`/api/signatures/deliveries/${'u'.repeat(43)}/signed.pdf`)
      const notFound = await unknown.text()

      // WHEN: her old signing link is opened, and its token is tried on the delivery route
      const reopened = await request.get(signingLink, { maxRedirects: 0 })
      const asDelivery = await request.get(`/api/signatures/deliveries/${signingToken}/signed.pdf`)

      // THEN: both answer the uniform not-found
      expect(reopened.status()).toBe(404)
      expect(asDelivery.status()).toBe(404)
      expect(await asDelivery.text()).toBe(notFound)

      // WHEN: her delivery token is altered by one character
      const altered = `${adaToken.slice(0, -1)}${adaToken.endsWith('A') ? 'B' : 'A'}`
      const forged = await request.get(`/api/signatures/deliveries/${altered}/signed.pdf`)

      // THEN: it is not found, while her own and Grace's links each serve, and differ
      expect(forged.status()).toBe(404)
      expect(await forged.text()).toBe(notFound)
      expect((await request.get(`${ada.path}signed.pdf`)).status()).toBe(200)
      expect((await request.get(`${grace.path}signed.pdf`)).status()).toBe(200)
      expect(grace.path).not.toBe(ada.path)
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-SIGNATURES-SEAL-REGRESSION: a deployment seals, timestamps and delivers its signed documents honestly',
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
      const seen = await mailIdsOf(mailpit)
      const sent = await request.post('/api/automations/send-contract/webhook', {
        data: { recordId },
      })
      const requestId = String((await sent.json()).output.requestId)
      const signingLink = await signingLinkFor(mailpit, 'ada', seen)
      await signThroughLink(browser, signingLink, 'Ada Lovelace')
      await signThroughLink(browser, await signingLinkFor(mailpit, 'grace', seen), 'Grace Hopper')
      await expect
        .poll(
          async () =>
            (await (await request.get(`/api/signatures/requests/${requestId}`)).json()).status
        )
        .toBe('completed')

      await test.step('APP-SIGNATURES-SEAL-001: the status says unsealed', async () => {
        const status = await (await request.get(`/api/signatures/requests/${requestId}`)).json()
        expect(status.sealed).toBe(false)
      })

      await test.step('APP-SIGNATURES-SEAL-003: the signed document starts with the frozen copy', async () => {
        const frozen = await exportFileOf(request, requestId, 'frozen-document')
        const signed = await exportFileOf(request, requestId, 'signed-document')
        expect(signed.subarray(0, frozen.length).equals(frozen)).toBe(true)
      })

      await test.step('APP-SIGNATURES-SEAL-008: a used signing link and a forged delivery token are not found, own links serve', async () => {
        const ada = await deliveryLinkFor(mailpit, 'ada', seen)
        const grace = await deliveryLinkFor(mailpit, 'grace', seen)
        const notFound = await (
          await request.get(`/api/signatures/deliveries/${'u'.repeat(43)}/signed.pdf`)
        ).text()
        const signingToken = signingLink.split('/').at(-1) as string
        expect((await request.get(signingLink, { maxRedirects: 0 })).status()).toBe(404)
        const asDelivery = await request.get(
          `/api/signatures/deliveries/${signingToken}/signed.pdf`
        )
        expect(asDelivery.status()).toBe(404)
        expect(await asDelivery.text()).toBe(notFound)
        const adaToken = ada.path.split('/').at(-2) as string
        const altered = `${adaToken.slice(0, -1)}${adaToken.endsWith('A') ? 'B' : 'A'}`
        const forged = await request.get(`/api/signatures/deliveries/${altered}/signed.pdf`)
        expect(forged.status()).toBe(404)
        expect(await forged.text()).toBe(notFound)
        expect((await request.get(`${ada.path}signed.pdf`)).status()).toBe(200)
        expect((await request.get(`${grace.path}signed.pdf`)).status()).toBe(200)
        expect(grace.path).not.toBe(ada.path)
      })

      const tsa = await startTsaDouble()
      try {
        const seal = await bootSealed(startServerWithSchema, tsa, undefined, true)
        await createAuthenticatedAdmin()
        const sealedSeen = await mailIdsOf(mailpit)
        const sealedRecord = await createContract(request, mailpit, await CONTRACT_PDF())
        const completedAt = Date.now()
        const sealedId = await completedRequest(request, mailpit, browser, {
          recordId: sealedRecord,
          seen: sealedSeen,
        })

        await test.step('APP-SIGNATURES-SEAL-004: sealed and timestamped, the verifier passes both given their roots', async () => {
          const status = await (await request.get(`/api/signatures/requests/${sealedId}`)).json()
          expect(status).toMatchObject({ status: 'completed', sealed: true, timestamped: true })
          expect(tsa.requests.length).toBeGreaterThan(0)
          expect(await verifyExportOf(request, sealedId, seal.chain + tsa.certificatePem)).toEqual({
            exitCode: 0,
            valid: true,
            seal: 'pass',
            timestamp: 'pass',
          })
        })

        await test.step('APP-SIGNATURES-SEAL-005: without the roots both are untrusted and the export valid', async () => {
          expect(await verifyExportOf(request, sealedId)).toEqual({
            exitCode: 0,
            valid: true,
            seal: 'untrusted',
            timestamp: 'untrusted',
          })
        })

        const link = await deliveryLinkFor(mailpit, 'ada', sealedSeen)

        await test.step('APP-SIGNATURES-SEAL-006: each signer is mailed her own link serving the exported files', async () => {
          const anonymous = await browser.newContext(
            link.origin === undefined ? {} : { baseURL: link.origin }
          )
          const signed = await anonymous.request.get(`${link.path}signed.pdf`)
          const proof = await anonymous.request.get(`${link.path}proof.pdf`)
          const signedBytes = await signed.body()
          const proofBytes = await proof.body()
          await anonymous.close()
          expect(signed.status()).toBe(200)
          expect(signed.headers()['content-type']).toContain('application/pdf')
          expect(sha256Of(signedBytes)).toBe(
            sha256Of(await exportFileOf(request, sealedId, 'signed-document'))
          )
          expect(sha256Of(proofBytes)).toBe(
            sha256Of(await exportFileOf(request, sealedId, 'proof'))
          )
          expect((await deliveryLinkFor(mailpit, 'grace', sealedSeen)).path).not.toBe(link.path)
        })

        await test.step('APP-SIGNATURES-SEAL-007: eight days later the link answers the unknown-link 404, nothing re-mailed', async () => {
          const before = await mailIdsOf(mailpit)
          await bootSealed(startServerWithSchema, tsa, completedAt + 8 * 24 * 60 * 60_000)
          const expired = await request.get(`${link.path}signed.pdf`)
          const unknown = await request.get(
            `/api/signatures/deliveries/${'u'.repeat(43)}/signed.pdf`
          )
          expect(expired.status()).toBe(404)
          expect(await expired.text()).toBe(await unknown.text())
          expect((await mailpit.getEmails()).filter((e) => !before.includes(e.ID))).toHaveLength(0)
        })
      } finally {
        await tsa.stop()
      }

      await test.step('APP-SIGNATURES-SEAL-002: an unreachable timestamp authority holds the request in sealing', async () => {
        await startServerWithSchema(signingApp(), {
          mode: 'spawn',
          freshDatabase: true,
          env: { SIGNATURE_TSA_URL: 'http://127.0.0.1:9/tsr' },
        })
        await createAuthenticatedAdmin()
        const heldSeen = await mailIdsOf(mailpit)
        const held = await createContract(request, mailpit, await CONTRACT_PDF())
        const heldSent = await request.post('/api/automations/send-contract/webhook', {
          data: { recordId: held },
        })
        const heldId = (await heldSent.json()).output.requestId as string
        await signThroughLink(
          browser,
          await signingLinkFor(mailpit, 'ada', heldSeen),
          'Ada Lovelace'
        )
        await signThroughLink(
          browser,
          await signingLinkFor(mailpit, 'grace', heldSeen),
          'Grace Hopper'
        )
        await expect
          .poll(
            async () =>
              (await (await request.get(`/api/signatures/requests/${heldId}`)).json()).status
          )
          .toBe('sealing')
        expect(
          (await executeQuery('SELECT signing_status FROM contracts WHERE id = $1', [held])).rows[0]
            ?.signing_status
        ).toBe('sealing')
      })
    }
  )
})
