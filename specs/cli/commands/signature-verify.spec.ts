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
import {
  CONTRACT_PDF,
  completedRequest,
  createContract,
  signingApp,
} from '@/specs/signatures/_signing-app'

/**
 * E2E Tests for `sovrium signature verify`
 *
 * Source: docs/user-stories/as-developer/cli/commands/signature-verify.md
 * User Story: US-CLI-COMMANDS-SIGNATURE-VERIFY
 * Spec ID prefix: CLI-SIGNATURE-VERIFY-NNN
 *
 * A completed contract's export is downloaded, then checked by the CLI with no
 * server involved; a copy with one altered byte must fail.
 */

test.use({ serverMode: 'inprocess' })

test.describe('US-CLI-COMMANDS-SIGNATURE-VERIFY: Check a signing export offline', () => {
  test(
    'CLI-SIGNATURE-VERIFY-001: an untouched export passes every check and exits 0, seal and timestamp absent without a key',
    { tag: ['@spec', '@domain:cli'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: the export of Ada's contract, signed by Ada and Grace on a server with no seal key
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-verify-'))
      const path = join(dir, 'contract-ada.json')
      await writeFile(
        path,
        await (await request.get(`/api/signatures/requests/${requestId}/export`)).body()
      )

      // WHEN: the CLI verifies it
      const { exitCode, stdout } = await captureCliCommand('signature', ['verify', path, '--json'])
      await rm(dir, { recursive: true, force: true })

      // THEN: it exits 0; every check passes, the seal and timestamp are absent
      expect(exitCode).toBe(0)
      const report = JSON.parse(stdout) as {
        valid: boolean
        checks: { check: string; outcome: string }[]
      }
      expect(report.valid).toBe(true)
      const outcome = (check: string) => report.checks.find((c) => c.check === check)?.outcome
      expect(outcome('files')).toBe('pass')
      expect(outcome('chain')).toBe('pass')
      expect(outcome('document')).toBe('pass')
      expect(outcome('seal')).toBe('absent')
      expect(outcome('timestamp')).toBe('absent')
    }
  )

  test(
    'CLI-SIGNATURE-VERIFY-002: an export whose signed document was altered exits 1 naming the files check',
    { tag: ['@spec', '@domain:cli'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      // GIVEN: the export of a completed contract
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-verify-'))
      const path = join(dir, 'contract-ada.json')
      await writeFile(
        path,
        await (await request.get(`/api/signatures/requests/${requestId}/export`)).body()
      )

      // WHEN: one byte of the signed document inside it is changed
      const bundle = JSON.parse(await readFile(path, 'utf8'))
      const signed = bundle.files.find((f: { role: string }) => f.role === 'signed-document')
      const bytes = Buffer.from(signed.contentBase64, 'base64')
      bytes[bytes.length - 20] = (bytes[bytes.length - 20] ?? 0) ^ 0xff
      signed.contentBase64 = bytes.toString('base64')
      await writeFile(path, JSON.stringify(bundle))
      const { exitCode, stdout } = await captureCliCommand('signature', ['verify', path])
      await rm(dir, { recursive: true, force: true })

      // THEN: it exits 1 and names the failed check
      expect(exitCode).toBe(1)
      expect(stdout).toMatch(/files.*fail/i)
    }
  )

  // ─── @regression test ─────────────────────────────────────────────────────

  test(
    'CLI-SIGNATURE-VERIFY-REGRESSION: a third party checks a contract export, then a tampered copy',
    { tag: ['@regression', '@domain:cli'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit, browser }) => {
      await startServerWithSchema(signingApp())
      await createAuthenticatedAdmin()
      const recordId = await createContract(request, mailpit, await CONTRACT_PDF())
      const requestId = await completedRequest(request, mailpit, browser, recordId)
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-verify-'))
      const path = join(dir, 'contract-ada.json')
      await writeFile(
        path,
        await (await request.get(`/api/signatures/requests/${requestId}/export`)).body()
      )

      await test.step('CLI-SIGNATURE-VERIFY-001: the untouched export verifies', async () => {
        expect((await captureCliCommand('signature', ['verify', path])).exitCode).toBe(0)
      })

      await test.step('CLI-SIGNATURE-VERIFY-002: a tampered copy fails', async () => {
        const bundle = JSON.parse(await readFile(path, 'utf8'))
        const signed = bundle.files.find((f: { role: string }) => f.role === 'signed-document')
        signed.contentBase64 = Buffer.from('not the signed document').toString('base64')
        await writeFile(path, JSON.stringify(bundle))
        expect((await captureCliCommand('signature', ['verify', path])).exitCode).toBe(1)
      })

      await rm(dir, { recursive: true, force: true })
    }
  )
})
