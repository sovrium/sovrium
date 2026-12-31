/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import type { MockServer } from '@/specs/fixtures/mock-server'

// Stays on the spawned server: an environment variable it sets per boot (office, storage, pause or provider) does not reach the in-process server's module state.

/**
 * E2E specs for `file:*` automation-action SSRF guarding (`resolveSource`
 * outbound-URL validation).
 *
 * User Story: US-SECURITY-FILE-ACTION-SSRF
 *
 * Source: src/application/use-cases/automations/action-handlers/file/support.ts
 *         (`resolveSource` → `fetchRemote` → `fetch`),
 *         src/infrastructure/egress/validate-outbound-url.ts
 *
 * ──────────────────────────────────────────────────────────────────────────
 * SECURITY CONTRACT — file-action source resolution must not be an SSRF
 * primitive.
 * ──────────────────────────────────────────────────────────────────────────
 * The `file:upload` action accepts a `source` prop; when that string is an
 * `http(s)://` URL, `resolveSource` fetches it and stores the bytes. A `source`
 * may be templated via `{{steps.X.Y}}` / `{{trigger.data.*}}`, so
 * `validateOutboundUrl(source)` runs inside `resolveSource` before any fetch, as
 * in `http.ts` and `webhook.ts`; private/loopback/link-local targets are
 * rejected and the action surfaces an `error` outcome (the bytes are never
 * fetched, nothing is stored).
 * SSRF protection is ALWAYS on and only relaxes under the explicit
 * `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` opt-out.
 *
 * HARNESS NOTE: `specs/global-setup.ts` sets
 * `SOVRIUM_ALLOW_PRIVATE_OUTBOUND='1'` so the upload/http/webhook suites can
 * reach the in-process mock server on `127.0.0.1:43xx`. The BLOCKING specs
 * below therefore spawn the CLI server with that flag EXPLICITLY BLANKED
 * (`env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' }`), which the server fixture
 * applies AFTER the inherited parent env, so SSRF enforcement is active and
 * the private-host `source` is rejected. The PERMITTED spec inherits the
 * global opt-out (no override) and proves a (loopback) mock URL still resolves
 * — i.e. the guard blocks only when enforcement is on, never unconditionally.
 *
 * BLOCK-MESSAGE VOCABULARY: the `file:upload` error outcome must surface a message the assertion
 * regex matches — `/blocked|not allowed|private|loopback|link.?local|ssrf|outbound|
 * invalid_outbound_url/i`. The refusal is `invalid_outbound_url_${reason}` (e.g.
 * `invalid_outbound_url_link-local`), as in `http.ts`. `resolveSource` fetches through
 * `guardedFetch`, which checks the source URL and every redirect hop.
 */

const SSRF_BLOCK_RE =
  /blocked|not allowed|private|loopback|link.?local|ssrf|outbound|invalid_outbound_url/i

// Cloud-metadata link-local (AWS/GCP/Azure IMDS) — the canonical SSRF target.
const METADATA_SOURCE_URL = 'http://169.254.169.254/latest/meta-data/'
// RFC1918 private host.
const RFC1918_SOURCE_URL = 'http://10.0.0.1/internal-secret.png'

/**
 * -004 and -005 — the guard itself.
 *
 * -004 needs a first URL the guard ACCEPTS that still lands on the loopback
 * mock server. Every literal a test machine can reach is private, and a `.localhost` name is
 * refused like `localhost`, so it is the name `partner-hop.example` (RFC 2606: it resolves
 * nowhere), reached because the server under test is booted with `HTTP_PROXY` pointing at the mock
 * server and `NO_PROXY` keeping every loopback address direct — the same arrangement as
 * `outbound-ssrf-surfaces.spec.ts`. The spec asserts the first hop WAS reached, so a proxy the
 * server stopped honouring reddens it loudly instead of making it vacuous.
 */
const PUBLIC_LOOKING_HOST = 'partner-hop.example'

/** Every loopback spelling the server reaches directly, never through the proxy. */
const DIRECT_HOSTS = 'localhost,127.0.0.1,::1'

/** The guard ON, and every request for a NAME sent through the mock server as an HTTP proxy. */
const enforcedBehindPartnerHop = (mockServer: MockServer) => {
  const proxy = new URL(mockServer.getApiUrl('')).origin
  return {
    env: {
      SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '',
      HTTP_PROXY: proxy,
      http_proxy: proxy,
      NO_PROXY: DIRECT_HOSTS,
      no_proxy: DIRECT_HOSTS,
    },
  }
}

/** The mock server's own URL, its loopback literal rewritten to the public-looking name. */
const viaPublicLookingHost = (url: string): string =>
  url.replace('://127.0.0.1:', `://${PUBLIC_LOOKING_HOST}:`)

/** How many requests the mock server recorded on a path. */
const hitsOn = async (mockServer: MockServer, path: string): Promise<number> =>
  (await mockServer.getApiRequests()).filter((r) => r.path.endsWith(`/${path}`)).length

/** A webhook-triggered `file:upload` whose source comes from the caller, answering with its output. */
const uploadAutomation = (name: string, path: string) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'uploadFile',
      type: 'file' as const,
      operator: 'upload' as const,
      props: { source: '{{trigger.data.url}}', path, contentType: 'image/png' },
    },
    respondWithStepOutput('{{steps.uploadFile}}'),
  ],
})

test.describe('US-SECURITY-FILE-ACTION-SSRF: file-action source resolution is SSRF-guarded', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-FILE-SSRF-001: an upload whose source is a link-local (cloud-metadata) URL is blocked, not fetched',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A file:upload action whose `source` is templated from trigger
      // data, with SSRF enforcement ON (the global
      // opt-out explicitly blanked for this server).
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'ssrf-upload-metadata',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'uploadFile',
                  type: 'file',
                  operator: 'upload',
                  props: {
                    source: '{{trigger.data.url}}',
                    path: 'imports/exfil.png',
                    contentType: 'image/png',
                  },
                },
                respondWithStepOutput('{{steps.uploadFile}}'),
              ],
            },
          ],
        },
        { env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: Triggering the automation with a cloud-metadata source URL.
      const response = await request.post('/api/automations/ssrf-upload-metadata/webhook', {
        data: { url: METADATA_SOURCE_URL },
      })

      // THEN: The action surfaces an SSRF/outbound error outcome — the private
      // host is blocked BEFORE any fetch, and nothing is stored.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.error).toBeDefined()
      expect(String(body.output?.error)).toMatch(SSRF_BLOCK_RE)
      await storage.assertFileNotExists('imports/exfil.png')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-SSRF-002: an upload whose source is an RFC1918 private host is blocked, not fetched',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: A file:upload action with a templated `source`, SSRF enforcement ON.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'ssrf-upload-rfc1918',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'uploadFile',
                  type: 'file',
                  operator: 'upload',
                  props: {
                    source: '{{trigger.data.url}}',
                    path: 'imports/internal.png',
                    contentType: 'image/png',
                  },
                },
                respondWithStepOutput('{{steps.uploadFile}}'),
              ],
            },
          ],
        },
        { env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: Triggering with an RFC1918 private source URL.
      const response = await request.post('/api/automations/ssrf-upload-rfc1918/webhook', {
        data: { url: RFC1918_SOURCE_URL },
      })

      // THEN: Blocked with an SSRF/outbound error; no file stored.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.error).toBeDefined()
      expect(String(body.output?.error)).toMatch(SSRF_BLOCK_RE)
      await storage.assertFileNotExists('imports/internal.png')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-SSRF-003: a permitted source still resolves when private outbound is allowed (guard is not unconditional)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      // GIVEN: A file:upload action with a templated `source`. This server
      // INHERITS the global `SOVRIUM_ALLOW_PRIVATE_OUTBOUND='1'` opt-out (no
      // env override), so the loopback mock URL is permitted — proving the
      // guard relaxes under the explicit opt-out and does not block every URL.
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'ssrf-upload-permitted',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'uploadFile',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.url}}',
                  path: 'imports/allowed.png',
                  contentType: 'image/png',
                },
              },
              respondWithStepOutput('{{steps.uploadFile}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggering with the in-process mock server's file URL (loopback,
      // permitted by the inherited opt-out).
      const response = await request.post('/api/automations/ssrf-upload-permitted/webhook', {
        data: { url: mockServer.getFileUrl('image.png') },
      })

      // THEN: The file is fetched and persisted — no SSRF block on the
      // opt-out path.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.error).toBeUndefined()
      expect(body.output?.path).toBe('imports/allowed.png')
      await storage.assertFileExists('imports/allowed.png')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-SSRF-004: an upload does not follow a redirect from a permitted host to a loopback address',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      // GIVEN: an image host the guard accepts that answers `302` to an image
      // on a loopback address, and an upload whose source comes from the
      // caller, with the guard ON.
      const entry = `catalogue-photo-${Date.now()}`
      const internalFile = `internal-${Date.now()}.png`
      await mockServer.seedResponse(entry, { moved: true }, 302, {
        headers: { Location: mockServer.getFileUrl(internalFile) },
      })
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [uploadAutomation('ssrf-upload-redirect', 'imports/redirected.png')],
        },
        enforcedBehindPartnerHop(mockServer)
      )
      await createAuthenticatedAdmin()

      // WHEN: the upload is given the permitted host's URL.
      const response = await request.post('/api/automations/ssrf-upload-redirect/webhook', {
        data: { url: viaPublicLookingHost(mockServer.getApiUrl(entry)) },
      })

      // THEN: the first hop was made, the redirect was not followed, the step
      // reports the refusal, and nothing was stored.
      expect(response.status()).toBe(200)
      expect(await hitsOn(mockServer, entry), 'the permitted first hop').toBe(1)
      expect(await hitsOn(mockServer, internalFile), 'requests that followed the redirect').toBe(0)
      const body = await response.json()
      expect(String(body.output?.error)).toMatch(SSRF_BLOCK_RE)
      await storage.assertFileNotExists('imports/redirected.png')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-SSRF-005: an upload whose source is an IPv4-mapped IPv6 loopback literal is blocked, not fetched',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      // GIVEN: an upload whose source comes from the caller, the guard ON.
      const internalFile = `mapped-${Date.now()}.png`
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [uploadAutomation('ssrf-upload-mapped', 'imports/mapped.png')],
        },
        { env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: the source names the loopback mock server as `[::ffff:127.0.0.1]`.
      const response = await request.post('/api/automations/ssrf-upload-mapped/webhook', {
        data: {
          url: mockServer
            .getFileUrl(internalFile)
            .replace('://127.0.0.1:', '://[::ffff:127.0.0.1]:'),
        },
      })

      // THEN: nothing was fetched, the step reports the refusal, nothing stored.
      expect(response.status()).toBe(200)
      expect(await hitsOn(mockServer, internalFile), 'requests that reached loopback').toBe(0)
      const body = await response.json()
      expect(String(body.output?.error)).toMatch(SSRF_BLOCK_RE)
      await storage.assertFileNotExists('imports/mapped.png')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-SSRF-006: an upload whose source is a name that resolves to a loopback address is blocked, not fetched',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      // GIVEN: an upload whose source comes from the caller, the guard ON,
      // and `assets-cache.test` — a name that spells nothing private —
      // resolving to the loopback mock server. Names leave through the mock
      // as an HTTP proxy, so a source the guard wrongly lets through is
      // fetched and counted rather than failing at the machine's resolver.
      const internalFile = `resolved-${Date.now()}.png`
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [uploadAutomation('ssrf-upload-resolved', 'imports/resolved.png')],
        },
        {
          env: {
            ...enforcedBehindPartnerHop(mockServer).env,
            SOVRIUM_TEST_RESOLVE_HOST: 'assets-cache.test=127.0.0.1',
          },
        }
      )
      await createAuthenticatedAdmin()

      // WHEN: the source names the loopback file by that name.
      const response = await request.post('/api/automations/ssrf-upload-resolved/webhook', {
        data: {
          url: mockServer
            .getFileUrl(internalFile)
            .replace('://127.0.0.1:', '://assets-cache.test:'),
        },
      })

      // THEN: nothing was fetched, the step reports the refusal, nothing stored.
      expect(response.status()).toBe(200)
      expect(await hitsOn(mockServer, internalFile), 'requests that reached loopback').toBe(0)
      const body = await response.json()
      expect(String(body.output?.error)).toMatch(SSRF_BLOCK_RE)
      await storage.assertFileNotExists('imports/resolved.png')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-FILE-SSRF-REGRESSION: file-action sources are SSRF-guarded (block private, allow opt-out)',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage, mockServer }) => {
      test.setTimeout(120_000)

      await test.step('APP-AUTOMATION-ACTION-FILE-SSRF-001: link-local (cloud-metadata) source blocked', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'ssrf-reg-metadata',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'uploadFile',
                    type: 'file',
                    operator: 'upload',
                    props: {
                      source: '{{trigger.data.url}}',
                      path: 'imports/reg-exfil.png',
                      contentType: 'image/png',
                    },
                  },
                  respondWithStepOutput('{{steps.uploadFile}}'),
                ],
              },
            ],
          },
          { env: { SOVRIUM_ALLOW_PRIVATE_OUTBOUND: '' } }
        )
        await createAuthenticatedAdmin()

        const response = await request.post('/api/automations/ssrf-reg-metadata/webhook', {
          data: { url: METADATA_SOURCE_URL },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.error).toBeDefined()
        expect(String(body.output?.error)).toMatch(SSRF_BLOCK_RE)
        await storage.assertFileNotExists('imports/reg-exfil.png')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-SSRF-002: RFC1918 private source blocked', async () => {
        // No third spawn: `source` is templated from `trigger.data.url`, so the
        // SAME automation booted above (guard ON) serves a different private-IP
        // class by POSTing a different URL.
        const response = await request.post('/api/automations/ssrf-reg-metadata/webhook', {
          data: { url: RFC1918_SOURCE_URL },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.error).toBeDefined()
        expect(String(body.output?.error)).toMatch(SSRF_BLOCK_RE)
        // The bytes were never fetched, so nothing landed at the action's path.
        await storage.assertFileNotExists('imports/reg-exfil.png')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-SSRF-003: permitted (loopback opt-out) source resolves', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'ssrf-reg-permitted',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'uploadFile',
                  type: 'file',
                  operator: 'upload',
                  props: {
                    source: '{{trigger.data.url}}',
                    path: 'imports/reg-allowed.png',
                    contentType: 'image/png',
                  },
                },
                respondWithStepOutput('{{steps.uploadFile}}'),
              ],
            },
          ],
        })
        await createAuthenticatedAdmin()

        const response = await request.post('/api/automations/ssrf-reg-permitted/webhook', {
          data: { url: mockServer.getFileUrl('image.png') },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.error).toBeUndefined()
        expect(body.output?.path).toBe('imports/reg-allowed.png')
        await storage.assertFileExists('imports/reg-allowed.png')
      })

      // story 2: APP-AUTOMATION-ACTION-FILE-SSRF-REGRESSION-2
      {
        const { entry, redirectedFile, mappedFile } =
          await test.step('APP-AUTOMATION-ACTION-FILE-SSRF-REGRESSION-2: an upload source can reach loopback neither by redirect nor by an IPv6 spelling', async () => {
            const stamp = Date.now()
            const seeded = {
              entry: `reg-catalogue-photo-${stamp}`,
              redirectedFile: `reg-internal-${stamp}.png`,
              mappedFile: `reg-mapped-${stamp}.png`,
            }
            await mockServer.seedResponse(seeded.entry, { moved: true }, 302, {
              headers: { Location: mockServer.getFileUrl(seeded.redirectedFile) },
            })
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                automations: [uploadAutomation('ssrf-reg2-upload', 'imports/reg2.png')],
              },
              {
                env: {
                  ...enforcedBehindPartnerHop(mockServer).env,
                  SOVRIUM_TEST_RESOLVE_HOST: 'assets-cache.test=127.0.0.1',
                },
                freshDatabase: true,
              }
            )
            await createAuthenticatedAdmin()
            return seeded
          })

        await test.step('APP-AUTOMATION-ACTION-FILE-SSRF-004: a redirect to loopback is not followed', async () => {
          const response = await request.post('/api/automations/ssrf-reg2-upload/webhook', {
            data: { url: viaPublicLookingHost(mockServer.getApiUrl(entry)) },
          })
          expect(response.status()).toBe(200)
          expect(await hitsOn(mockServer, entry)).toBe(1)
          expect(await hitsOn(mockServer, redirectedFile)).toBe(0)
          expect(String((await response.json()).output?.error)).toMatch(SSRF_BLOCK_RE)
          await storage.assertFileNotExists('imports/reg2.png')
        })

        await test.step('APP-AUTOMATION-ACTION-FILE-SSRF-005: an IPv4-mapped loopback literal is blocked', async () => {
          const response = await request.post('/api/automations/ssrf-reg2-upload/webhook', {
            data: {
              url: mockServer
                .getFileUrl(mappedFile)
                .replace('://127.0.0.1:', '://[::ffff:127.0.0.1]:'),
            },
          })
          expect(response.status()).toBe(200)
          expect(await hitsOn(mockServer, mappedFile)).toBe(0)
          expect(String((await response.json()).output?.error)).toMatch(SSRF_BLOCK_RE)
          await storage.assertFileNotExists('imports/reg2.png')
        })

        await test.step('APP-AUTOMATION-ACTION-FILE-SSRF-006: a name resolving to loopback is blocked', async () => {
          const resolvedFile = `reg-resolved-${Date.now()}.png`
          const response = await request.post('/api/automations/ssrf-reg2-upload/webhook', {
            data: {
              url: mockServer
                .getFileUrl(resolvedFile)
                .replace('://127.0.0.1:', '://assets-cache.test:'),
            },
          })
          expect(response.status()).toBe(200)
          expect(await hitsOn(mockServer, resolvedFile)).toBe(0)
          expect(String((await response.json()).output?.error)).toMatch(SSRF_BLOCK_RE)
          await storage.assertFileNotExists('imports/reg2.png')
        })
      }
    }
  )
})
