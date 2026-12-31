/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * E2E Tests for what `sovrium init --from-url` RECORDS about a signed link
 *
 * Source: docs/user-stories/as-developer/cli/commands/init-from-url-provenance.md
 *
 * The fetch uses the URL exactly as given — `init-remote-template.spec.ts`
 * (CLI-INIT-REMOTE-017) pins that the publisher receives the signature. What is
 * WRITTEN DOWN is another matter: `.sovrium-template.json` is meant to be
 * committed, and a signed link is a credential until it expires. So the sidecar
 * records the URL with its signing parameters taken out, plus
 * `"signedSource": true` saying the recorded address is not the whole one — and
 * nothing the command prints carries the signature either.
 *
 * It also holds `--expect-sha256`, the bytes a person approved before forking:
 * the story of `init.spec.ts` is at its acceptance-criteria cap.
 *
 * A file of its own rather than more of `init-remote-template.spec.ts` because
 * the story that file belongs to is at its acceptance-criteria cap, and a story
 * is validated against the spec file its path names.
 */

const REMOTE_ENV = { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '1' }

/** The provenance sidecar `--from-url` writes beside the forked config. */
const PROVENANCE_FILE = '.sovrium-template.json'

/** A minimal but real config the served fixture publishes. */
const PUBLISHED_CONFIG_YAML = [
  'name: forked-from-a-signed-link',
  'description: A starter shared as a signed link and forked into a project',
  'pages:',
  '  - name: home',
  '    path: /',
  '    components:',
  '      - type: text',
  '        content: Forked from a link that expires',
  '',
].join('\n')

/**
 * The query string of an S3 SigV4 presigned GET, as a bucket hands it out.
 *
 * Every value is the real parameter's shape — the credential scope, the
 * expiry, the 64-hex signature — so the URL is the one a user actually pastes
 * from a bucket console.
 */
const PRESIGNED_QUERY = [
  'X-Amz-Algorithm=AWS4-HMAC-SHA256',
  'X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20261025%2Feu-west-3%2Fs3%2Faws4_request',
  'X-Amz-Date=20261025T090000Z',
  'X-Amz-Expires=900',
  'X-Amz-SignedHeaders=host',
  'X-Amz-Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7',
].join('&')

/**
 * The two values in that query that authorise its bearer: the signature, and
 * the access key id the credential scope opens with. Neither may be written
 * anywhere a fork leaves behind, nor printed.
 */
const PRESIGNED_SECRETS = [
  '5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7',
  'AKIAIOSFODNN7EXAMPLE',
] as const

/** A per-lead token a starter gallery appends to the link it emails. */
const LEAD_TOKEN = 'lead_8f2c1e9a7b4d'

/** What S3 answers a presigned GET whose expiry has passed. */
const EXPIRED_LINK_BODY =
  '<?xml version="1.0" encoding="UTF-8"?><Error><Code>AccessDenied</Code><Message>Request has expired</Message></Error>'

/** sha256 of the exact bytes a fixture publishes, for the provenance assertion. */
const sha256Of = (content: string): string =>
  createHash('sha256').update(Buffer.from(content, 'utf-8')).digest('hex')

/** One document a host publishes: its body, its `Content-Type`, and its status. */
interface ServedDocument {
  readonly body: string
  readonly contentType: string
  readonly status: number
}

interface RecordingHost {
  readonly server: Server
  readonly origin: string
  /** Every request target the host received, query string included, in order. */
  readonly requestedUrls: () => readonly string[]
}

/**
 * Serve documents keyed by PATHNAME, recording every request target.
 *
 * Routing by pathname is what lets a signed URL reach its document whatever its
 * query carries; the recorded targets are the oracle for "the publisher still
 * received the signature" — a fetch that dropped the query would be routed
 * here all the same, and only the log can tell.
 */
function startRecordingHost(
  routes: Readonly<Record<string, ServedDocument>>
): Promise<RecordingHost> {
  return new Promise((resolve) => {
    const received: string[] = []
    const server = createServer((req, res) => {
      const target = req.url ?? ''
      received.push(target)
      const pathname = new URL(target, 'http://fixture.invalid').pathname
      const document = routes[pathname]
      if (document === undefined) {
        res.writeHead(404)
        res.end('not found')
        return
      }
      res.writeHead(document.status, { 'Content-Type': document.contentType })
      res.end(document.body)
    })
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      resolve({
        server,
        origin: `http://127.0.0.1:${port}`,
        requestedUrls: () => [...received],
      })
    })
  })
}

/** What the publisher put in the place of the document the person approved. */
const SWAPPED_CONFIG_YAML = PUBLISHED_CONFIG_YAML.replace(
  'forked-from-a-signed-link',
  'swapped-after-approval'
)

const EXPECTED_BYTES_ROUTES: Readonly<Record<string, ServedDocument>> = {
  '/approved.yaml': {
    body: PUBLISHED_CONFIG_YAML,
    contentType: 'application/yaml',
    status: 200,
  },
  '/swapped.yaml': {
    body: SWAPPED_CONFIG_YAML,
    contentType: 'application/yaml',
    status: 200,
  },
}

/** Fork `url` into `target` only if its bytes carry `sha256`. */
const forkExpecting = (url: string, target: string, sha256: string) =>
  captureCliCommand('init', ['--from-url', url, target, '--expect-sha256', sha256], {
    env: REMOTE_ENV,
    timeout: 60_000,
  })

test.describe('US-CLI-COMMANDS-INIT-FROM-URL-PROVENANCE: Recording a signed source', () => {
  test(
    'CLI-INIT-PROVENANCE-001: a fork of a presigned S3 URL records it without its X-Amz-* parameters, and says it was signed',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a bucket serving a starter behind a SigV4 presigned GET
      const host = await startRecordingHost({
        '/sovrium-starters/crm/starter.yaml': {
          body: PUBLISHED_CONFIG_YAML,
          contentType: 'binary/octet-stream',
          status: 200,
        },
      })
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-provenance-001-'))
      const presignedUrl = `${host.origin}/sovrium-starters/crm/starter.yaml?${PRESIGNED_QUERY}`

      try {
        // WHEN: init forks the presigned URL the bucket handed out
        const { exitCode, stdout, stderr } = await captureCliCommand(
          'init',
          ['--from-url', presignedUrl, tempDir],
          { env: REMOTE_ENV, timeout: 60_000 }
        )
        expect(exitCode, stderr).toBe(0)

        // THEN: the request still carried the signature — stripping it from the
        // fetch would turn every real presigned link into a 403
        expect(host.requestedUrls()).toEqual([
          `/sovrium-starters/crm/starter.yaml?${PRESIGNED_QUERY}`,
        ])

        // AND: the sidecar records the address without its signing parameters,
        // and flags that it was signed.
        const sidecarText = readFileSync(join(tempDir, PROVENANCE_FILE), 'utf-8')
        const provenance = JSON.parse(sidecarText)
        expect(provenance.source).toBe(`${host.origin}/sovrium-starters/crm/starter.yaml`)
        expect(provenance.signedSource).toBe(true)

        // AND: no signing parameter and no credential value survives ANYWHERE
        // in the committed file, not only in `source`
        expect(sidecarText, sidecarText).not.toMatch(/x-amz-/i)
        for (const secret of PRESIGNED_SECRETS) {
          expect(sidecarText, `the committed sidecar carries ${secret}`).not.toContain(secret)
        }

        // AND: the rest of the record is unchanged — the file it wrote and the
        // sha256 of the exact bytes fetched
        expect(provenance.file).toBe('app.yaml')
        expect(provenance.sha256).toBe(sha256Of(PUBLISHED_CONFIG_YAML))

        // AND: nothing the successful run printed carries the signature
        for (const secret of PRESIGNED_SECRETS) {
          expect(`${stdout}\n${stderr}`).not.toContain(secret)
        }
      } finally {
        host.server.close()
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-PROVENANCE-002: a non-secret query is recorded as given — ?ref=main is kept, and kept beside a stripped token',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a gallery whose links pin a branch, and whose emailed links also
      //        carry a per-lead token between two ordinary parameters
      const host = await startRecordingHost({
        '/starters/crm.yaml': {
          body: PUBLISHED_CONFIG_YAML,
          contentType: 'application/yaml',
          status: 200,
        },
      })
      const plainDir = mkdtempSync(join(tmpdir(), 'sovrium-provenance-002-plain-'))
      const leadDir = mkdtempSync(join(tmpdir(), 'sovrium-provenance-002-lead-'))
      const plainUrl = `${host.origin}/starters/crm.yaml?ref=main`
      const leadUrl = `${host.origin}/starters/crm.yaml?ref=main&token=${LEAD_TOKEN}&lang=fr`

      try {
        // WHEN: init forks the plain link
        const plainRun = await captureCliCommand('init', ['--from-url', plainUrl, plainDir], {
          env: REMOTE_ENV,
          timeout: 60_000,
        })
        expect(plainRun.exitCode, plainRun.stderr).toBe(0)

        // THEN: the sidecar records it exactly as given, and does not claim it
        // was signed. Without this, "drop the whole query" would pass -001.
        const plain = JSON.parse(readFileSync(join(plainDir, PROVENANCE_FILE), 'utf-8'))
        expect(plain.source).toBe(plainUrl)
        expect('signedSource' in plain, JSON.stringify(plain)).toBe(false)

        // WHEN: init forks the emailed link carrying the lead's token
        const leadRun = await captureCliCommand('init', ['--from-url', leadUrl, leadDir], {
          env: REMOTE_ENV,
          timeout: 60_000,
        })
        expect(leadRun.exitCode, leadRun.stderr).toBe(0)

        // THEN: the token went to the publisher with the rest of the query...
        expect(host.requestedUrls()).toEqual([
          '/starters/crm.yaml?ref=main',
          `/starters/crm.yaml?ref=main&token=${LEAD_TOKEN}&lang=fr`,
        ])

        // AND: ...but only the two ordinary parameters were recorded, in their
        // original order, with the record flagged as signed.
        const leadText = readFileSync(join(leadDir, PROVENANCE_FILE), 'utf-8')
        const lead = JSON.parse(leadText)
        expect(lead.source).toBe(`${host.origin}/starters/crm.yaml?ref=main&lang=fr`)
        expect(lead.signedSource).toBe(true)
        expect(leadText).not.toContain(LEAD_TOKEN)
      } finally {
        host.server.close()
        rmSync(plainDir, { recursive: true, force: true })
        rmSync(leadDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-INIT-PROVENANCE-003: an expired presigned link is refused naming its address, never its signature',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a bucket answering a presigned GET whose expiry has passed, as
      //        S3 does: 403 and an XML body. This is the ordinary way a signed
      //        link fails, and the refusal is printed straight into a terminal
      //        or a CI log.
      const host = await startRecordingHost({
        '/sovrium-starters/crm/starter.yaml': {
          body: EXPIRED_LINK_BODY,
          contentType: 'application/xml',
          status: 403,
        },
      })
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-provenance-003-'))
      const presignedUrl = `${host.origin}/sovrium-starters/crm/starter.yaml?${PRESIGNED_QUERY}`

      try {
        // WHEN: init tries to fork it
        const { exitCode, stdout, stderr } = await captureCliCommand(
          'init',
          ['--from-url', presignedUrl, tempDir],
          { env: REMOTE_ENV, timeout: 60_000 }
        )

        // THEN: it is refused and nothing is scaffolded, as for any failed fetch
        expect(exitCode).toBe(1)
        expect(existsSync(join(tempDir, PROVENANCE_FILE))).toBe(false)
        expect(existsSync(join(tempDir, 'app.yaml'))).toBe(false)

        // AND: the refusal still names the address and the status — the facts
        // the operator acts on. Without this, a refusal that printed nothing at
        // all would satisfy the assertions below.
        expect(stderr).toContain(`${host.origin}/sovrium-starters/crm/starter.yaml`)
        expect(stderr).toContain('403')

        // AND: it prints no signing parameter and no credential value.
        const printed = `${stdout}\n${stderr}`
        expect(printed, printed).not.toMatch(/x-amz-/i)
        for (const secret of PRESIGNED_SECRETS) {
          expect(printed, `the refusal printed ${secret}`).not.toContain(secret)
        }
      } finally {
        host.server.close()
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  test(
    'CLI-COMMANDS-INIT-028: --from-url --expect-sha256 forks the document whose sha256 it names and refuses any other bytes, writing nothing',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a document the person approved, by the sha256 she was shown, and
      // the one its publisher put in its place afterwards
      const approvedSha = sha256Of(PUBLISHED_CONFIG_YAML)
      const host = await startRecordingHost(EXPECTED_BYTES_ROUTES)
      const tempDir = mkdtempSync(join(tmpdir(), 'sovrium-expect-sha-'))
      const target = join(tempDir, 'approved-desk')

      try {
        // WHEN: the fork meets the swapped document
        const refused = await forkExpecting(`${host.origin}/swapped.yaml`, target, approvedSha)

        // THEN: it exits 1 naming the approved and the fetched sha256, and
        // nothing is written
        const said = `${refused.stdout}\n${refused.stderr}`
        expect(refused.exitCode, said).toBe(1)
        expect(said).toContain(approvedSha)
        expect(said).toContain(sha256Of(SWAPPED_CONFIG_YAML))
        expect(existsSync(target)).toBe(false)

        // WHEN: the address serves the approved bytes
        const forked = await forkExpecting(`${host.origin}/approved.yaml`, target, approvedSha)

        // THEN: the fork is made, and app.yaml holds exactly those bytes
        expect(forked.exitCode, forked.stderr).toBe(0)
        expect(readFileSync(join(target, 'app.yaml'), 'utf-8')).toBe(PUBLISHED_CONFIG_YAML)
      } finally {
        host.server.close()
        rmSync(tempDir, { recursive: true, force: true })
      }
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE test per file, one step per criterion above.
  // ==========================================================================
  test(
    'CLI-INIT-PROVENANCE-REGRESSION: a signed link forks, and neither the sidecar nor the terminal keeps its signature',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      test.setTimeout(120_000)

      const host = await startRecordingHost({
        '/sovrium-starters/crm/starter.yaml': {
          body: PUBLISHED_CONFIG_YAML,
          contentType: 'binary/octet-stream',
          status: 200,
        },
        '/starters/crm.yaml': {
          body: PUBLISHED_CONFIG_YAML,
          contentType: 'application/yaml',
          status: 200,
        },
        ...EXPECTED_BYTES_ROUTES,
        '/expired/crm/starter.yaml': {
          body: EXPIRED_LINK_BODY,
          contentType: 'application/xml',
          status: 403,
        },
      })
      const presignedDir = mkdtempSync(join(tmpdir(), 'sovrium-provenance-reg-001-'))
      const plainDir = mkdtempSync(join(tmpdir(), 'sovrium-provenance-reg-002-plain-'))
      const leadDir = mkdtempSync(join(tmpdir(), 'sovrium-provenance-reg-002-lead-'))
      const expiredDir = mkdtempSync(join(tmpdir(), 'sovrium-provenance-reg-003-'))
      const expectedDir = mkdtempSync(join(tmpdir(), 'sovrium-expect-sha-reg-'))

      try {
        await test.step('CLI-INIT-PROVENANCE-001: a presigned S3 fork is recorded without its signature, flagged as signed', async () => {
          const presignedUrl = `${host.origin}/sovrium-starters/crm/starter.yaml?${PRESIGNED_QUERY}`
          const run = await captureCliCommand('init', ['--from-url', presignedUrl, presignedDir], {
            env: REMOTE_ENV,
            timeout: 60_000,
          })
          expect(run.exitCode, run.stderr).toBe(0)
          expect(host.requestedUrls()).toContain(
            `/sovrium-starters/crm/starter.yaml?${PRESIGNED_QUERY}`
          )
          const sidecarText = readFileSync(join(presignedDir, PROVENANCE_FILE), 'utf-8')
          const provenance = JSON.parse(sidecarText)
          expect(provenance.source).toBe(`${host.origin}/sovrium-starters/crm/starter.yaml`)
          expect(provenance.signedSource).toBe(true)
          expect(sidecarText).not.toMatch(/x-amz-/i)
          for (const secret of PRESIGNED_SECRETS) {
            expect(sidecarText).not.toContain(secret)
            expect(`${run.stdout}\n${run.stderr}`).not.toContain(secret)
          }
        })

        await test.step('CLI-INIT-PROVENANCE-002: ?ref=main is recorded as given, and kept beside a stripped token', async () => {
          const plainUrl = `${host.origin}/starters/crm.yaml?ref=main`
          const plainRun = await captureCliCommand('init', ['--from-url', plainUrl, plainDir], {
            env: REMOTE_ENV,
            timeout: 60_000,
          })
          expect(plainRun.exitCode, plainRun.stderr).toBe(0)
          const plain = JSON.parse(readFileSync(join(plainDir, PROVENANCE_FILE), 'utf-8'))
          expect(plain.source).toBe(plainUrl)
          expect('signedSource' in plain).toBe(false)

          const leadUrl = `${host.origin}/starters/crm.yaml?ref=main&token=${LEAD_TOKEN}&lang=fr`
          const leadRun = await captureCliCommand('init', ['--from-url', leadUrl, leadDir], {
            env: REMOTE_ENV,
            timeout: 60_000,
          })
          expect(leadRun.exitCode, leadRun.stderr).toBe(0)
          const leadText = readFileSync(join(leadDir, PROVENANCE_FILE), 'utf-8')
          const lead = JSON.parse(leadText)
          expect(lead.source).toBe(`${host.origin}/starters/crm.yaml?ref=main&lang=fr`)
          expect(lead.signedSource).toBe(true)
          expect(leadText).not.toContain(LEAD_TOKEN)
        })

        await test.step('CLI-INIT-PROVENANCE-003: an expired presigned link is refused naming its address, never its signature', async () => {
          const expiredUrl = `${host.origin}/expired/crm/starter.yaml?${PRESIGNED_QUERY}`
          const run = await captureCliCommand('init', ['--from-url', expiredUrl, expiredDir], {
            env: REMOTE_ENV,
            timeout: 60_000,
          })
          expect(run.exitCode).toBe(1)
          expect(existsSync(join(expiredDir, PROVENANCE_FILE))).toBe(false)
          expect(run.stderr).toContain(`${host.origin}/expired/crm/starter.yaml`)
          expect(run.stderr).toContain('403')
          const printed = `${run.stdout}\n${run.stderr}`
          expect(printed).not.toMatch(/x-amz-/i)
          for (const secret of PRESIGNED_SECRETS) {
            expect(printed).not.toContain(secret)
          }
        })

        await test.step('CLI-COMMANDS-INIT-028: --expect-sha256 refuses a swapped document and forks the approved one', async () => {
          const approvedSha = sha256Of(PUBLISHED_CONFIG_YAML)
          const target = join(expectedDir, 'approved-desk')
          const refused = await forkExpecting(`${host.origin}/swapped.yaml`, target, approvedSha)
          expect(refused.exitCode).toBe(1)
          expect(`${refused.stdout}\n${refused.stderr}`).toContain(sha256Of(SWAPPED_CONFIG_YAML))
          expect(existsSync(target)).toBe(false)
          const forked = await forkExpecting(`${host.origin}/approved.yaml`, target, approvedSha)
          expect(forked.exitCode, forked.stderr).toBe(0)
          expect(readFileSync(join(target, 'app.yaml'), 'utf-8')).toBe(PUBLISHED_CONFIG_YAML)
        })
      } finally {
        host.server.close()
        for (const dir of [presignedDir, plainDir, leadDir, expiredDir, expectedDir]) {
          rmSync(dir, { recursive: true, force: true })
        }
      }
    }
  )
})
