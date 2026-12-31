/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { access, readFile, readlink, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import {
  buildAppBundle,
  createHostStubs,
  createSharedLocalStore,
  generateSigningKey,
  writeArchive,
} from '@/specs/fixtures/host-actions'
import {
  CONTRACT_KEY,
  MISSING_KEY,
  seedStaffFiles,
  seenOf,
  staffFileDeskApp,
  startFileDesk,
  type DeskFixtures,
} from '../file/staff-file-desk'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for instance/apply and instance/rollback — signed releases
 *
 * User Story: US-AUTOMATIONS-ACTIONS-INSTANCE-RELEASE
 * Source: docs/user-stories/as-developer/automations/actions/instance.md
 * Bundle format: src/application/use-cases/server/bundle-manifest.ts
 *
 * Each bundle is written by the real `sovrium bundle`, and signed in the spec
 * with a freshly generated Ed25519 key — the control plane's role. The host
 * trusts that key through `SOVRIUM_BUNDLE_PUBLIC_KEYS`. `systemctl` is a stub
 * that records each call (`specs/fixtures/host-actions.ts`).
 *
 * On a live host the app's idle-exit proxy runs once the app has served a request, and a plain
 * `restart` of the app is then cancelled by the proxy's own stop of it. The stub answers that
 * `Job … canceled.` once `setProxyActive(true)`.
 *
 * Apply and rollback restart the way `instance/restart` does, which holds the socket through the
 * restart — one `stop` of the socket, the proxy and the app, then one `start` of the socket and
 * the app — so a request reaching the socket mid-stop cannot wake the proxy and cancel the app's
 * pending stop.
 */

/** What putting the CRM app onto a release costs on the host: socket, proxy and app stop together, then socket and app start together. */
const RESTART_CALLS = [
  'stop sovrium-app@crm.socket sovrium-proxy@crm.service sovrium-app@crm.service',
  'start sovrium-app@crm.socket sovrium-app@crm.service',
] as const

/** An apply that changed the release: the socket first, then the restart. */
const APPLY_CALLS = ['start sovrium-app@crm.socket', ...RESTART_CALLS] as const

/** The environment every release of the CRM app runs with. */
const RELEASE_ENV = { PORT: '5201', BASE_URL: 'https://crm.cloud.example.com' } as const

/** Apply the bundle a request carries as a release of the CRM app. */
const applyFromRequest = {
  name: 'apply-release',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'release',
      type: 'instance' as const,
      operator: 'apply' as const,
      props: {
        slug: 'crm',
        bundle: { base64: '{{trigger.data.bundle}}' },
        signature: {
          keyId: '{{trigger.data.keyId}}',
          algorithm: 'ed25519' as const,
          value: '{{trigger.data.signature}}',
        },
        revision: '{{trigger.data.revision}}',
        env: RELEASE_ENV,
      },
    },
    respondWithStepOutput('{{steps.release}}'),
  ],
}

/**
 * A gzip archive that unpacks to just past 256 MiB — the most a bundle may
 * hold — while weighing about a quarter of a megabyte: a run of zeros
 * compresses about a thousandfold.
 */
const oversizedArchiveBase64 = (): string =>
  gzipSync(Buffer.alloc(256 * 1024 * 1024 + 1024)).toString('base64')

/** Point the CRM app back at its previous release. */
const rollbackCrm = {
  name: 'rollback-release',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'rollback',
      type: 'instance' as const,
      operator: 'rollback' as const,
      props: { slug: 'crm' },
    },
    respondWithStepOutput('{{steps.rollback}}'),
  ],
}

/**
 * Apply the bundle stored under the key a request names — the deploy shape of
 * a fleet: the control plane writes the bundle into the object store the
 * agent shares with it, then tells the agent which key to apply. The agent
 * never uploaded that object, so its own storage catalog holds no row for it.
 */
const applyStoredByKey = {
  name: 'apply-stored',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'release',
      type: 'instance' as const,
      operator: 'apply' as const,
      props: {
        slug: 'crm',
        bundle: { objectKey: '{{trigger.data.objectKey}}' },
        signature: {
          keyId: 'cloud-2026',
          algorithm: 'ed25519' as const,
          value: '{{trigger.data.signature}}',
        },
        revision: '{{trigger.data.revision}}',
        env: RELEASE_ENV,
      },
    },
    respondWithStepOutput('{{steps.release}}'),
  ],
}

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false
  )

/** The run behind a failed webhook answer, for its error. */
async function failedRunError(
  request: APIRequestContext,
  response: Awaited<ReturnType<APIRequestContext['post']>>
): Promise<string> {
  expect(response.status()).toBe(500)
  const body = (await response.json()) as { readonly status?: string; readonly id?: string }
  expect(body.status).toBe('failed')
  const run = await (await request.get(`/api/automations/runs/${String(body.id)}`)).json()
  return String(run.error)
}

/**
 * APP-AUTOMATION-ACTION-INSTANCE-RELEASE-016, as one callable body shared by its @spec test and
 * the regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectStarterApplyByKeyGated = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  storage,
}: Pick<
  DeskFixtures,
  | 'request'
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
  | 'storage'
>): Promise<void> => {
  const host = await createHostStubs()
  try {
    // GIVEN: a supervising host whose staff office applies, by hand, the
    // bundle stored at the key its user types; Nadia is a member, who may
    // not read Hugo's contract; and a signed bundle the control plane
    // wrote into the store, which this app never catalogued
    const cloud = generateSigningKey('cloud-2026')
    const bundle = await buildAppBundle()
    const signature = cloud.sign(bundle.manifestBytes)
    await startServerWithSchema(
      staffFileDeskApp({
        type: 'instance',
        operator: 'apply',
        props: {
          slug: 'crm',
          bundle: { objectKey: '{{trigger.data.key}}' },
          signature: { keyId: 'cloud-2026', algorithm: 'ed25519', value: signature },
          revision: '{{trigger.data.revision}}',
          env: RELEASE_ENV,
        },
      }),
      { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
    )
    await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
    await seedStaffFiles(storage, executeQuery)
    await storage.uploadFile(
      'deployments/crm/r7.tar.gz',
      Buffer.from(bundle.archiveBase64, 'base64'),
      'application/gzip'
    )
    await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

    // WHEN: she applies Hugo's contract by its key, then a key nothing holds
    const refused = await startFileDesk(request, { key: CONTRACT_KEY, revision: 'r7' })
    const missing = await startFileDesk(request, { key: MISSING_KEY, revision: 'r7' })

    // THEN: both fail with Resource not found, word for word alike
    expect(seenOf(refused)).toEqual({
      status: 'failed',
      error: 'Resource not found',
      output: undefined,
    })
    expect(seenOf(missing)).toEqual(seenOf(refused))

    // AND: nothing reached the host
    expect(await exists(join(host.instancesDir, 'crm'))).toBe(false)
    expect(await host.systemctlCalls()).toBeUndefined()

    // WHEN (admin control): Inès, an admin, applies the same two keys
    await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
    const contract = await startFileDesk(request, { key: CONTRACT_KEY, revision: 'r7' })
    const nothing = await startFileDesk(request, { key: MISSING_KEY, revision: 'r7' })

    // THEN (admin control): she reads the step's own answers, and nothing reached the host
    expect(contract.error).toBe('instance: the bundle is not a tar.gz archive')
    expect(nothing.error).toContain(MISSING_KEY)
    expect(await host.systemctlCalls()).toBeUndefined()

    // WHEN (control): Nadia applies the bundle the control plane stored
    await signIn({ email: 'nadia@verdier.example', password: 'Pass123!' })
    const deployed = await startFileDesk(request, {
      key: 'deployments/crm/r7.tar.gz',
      revision: 'r7',
    })

    // THEN (control): it is verified and applied as the current release
    expect(deployed).toMatchObject({ status: 'completed', output: { applied: true } })
    expect(await readlink(join(host.instancesDir, 'crm', 'current'))).toBe('rev-r7')
  } finally {
    await host.cleanup()
  }
}

test.describe('US-AUTOMATIONS-ACTIONS-INSTANCE-RELEASE: Signed release', () => {
  test(
    'APP-AUTOMATION-ACTION-INSTANCE-RELEASE-001: a signed bundle is written as the current release with its env file and status, and the app restarts',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a supervising host trusting the control plane's key, and a bundle
        // of the CRM app signed with it
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyFromRequest],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent applies it as revision r1
        const response = await request.post('/api/automations/apply-release/webhook', {
          data: {
            bundle: bundle.archiveBase64,
            keyId: 'cloud-2026',
            signature: cloud.sign(bundle.manifestBytes),
            revision: 'r1',
          },
        })

        // THEN: the step reports a first release
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toMatchObject({ slug: 'crm', revision: 'r1', applied: true })
        expect(body.output?.previousRevision).toBeUndefined()

        // AND: the release holds the bundle's entries, byte for byte
        const crmDir = join(host.instancesDir, 'crm')
        const written = await readFile(join(crmDir, 'rev-r1', 'project', 'app.json'))
        expect(new Uint8Array(written)).toEqual(bundle.entries.get('project/app.json'))
        expect(await exists(join(crmDir, 'rev-r1', 'manifest.json'))).toBe(true)

        // AND: `current` points at it, relatively, so the directory can move whole
        expect(await readlink(join(crmDir, 'current'))).toBe('rev-r1')

        // AND: the env file holds the release's variables, quoted for systemd, and is not world-readable
        const envFile = join(crmDir, 'env')
        expect((await stat(envFile)).mode & 0o777).toBe(0o640)
        const envLines = (await readFile(envFile, 'utf8')).split('\n')
        expect(envLines).toContain('PORT="5201"')
        expect(envLines).toContain('BASE_URL="https://crm.cloud.example.com"')

        // AND: status.json records the revision and the port health will probe
        const status = JSON.parse(await readFile(join(crmDir, 'status.json'), 'utf8'))
        expect(status).toMatchObject({ revision: 'r1', port: 5201 })

        // AND: the app's socket was started, then the proxy and the app stopped in
        // one call and the app started, to pick the release up
        expect(await host.systemctlCalls()).toEqual([...APPLY_CALLS])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-RELEASE-002: a bundle signed by another key is refused, and nothing is written or restarted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a host trusting the control plane's key, and a bundle signed by a
        // stranger who claims that key's identifier
        const cloud = generateSigningKey('cloud-2026')
        const stranger = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyFromRequest],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent is asked to apply it
        const response = await request.post('/api/automations/apply-release/webhook', {
          data: {
            bundle: bundle.archiveBase64,
            keyId: 'cloud-2026',
            signature: stranger.sign(bundle.manifestBytes),
            revision: 'r1',
          },
        })

        // THEN: the run fails on the signature
        expect(await failedRunError(request, response)).toMatch(/signature/i)

        // AND: nothing reached the host — no release directory, no restart
        expect(await exists(join(host.instancesDir, 'crm'))).toBe(false)
        expect(await host.systemctlCalls()).toBeUndefined()
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-RELEASE-003: a bundle altered after it was signed is refused, and nothing is written or restarted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a correctly signed manifest, carried in an archive whose config was
        // swapped afterwards — the signature itself still verifies, so only the
        // manifest's sha256 of each entry can catch it
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        const altered = new Map(bundle.entries)
        altered.set(
          'project/app.json',
          new TextEncoder().encode(JSON.stringify({ name: 'crm', tables: [] }))
        )
        const alteredArchive = await writeArchive(altered)
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyFromRequest],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent is asked to apply it
        const response = await request.post('/api/automations/apply-release/webhook', {
          data: {
            bundle: alteredArchive,
            keyId: 'cloud-2026',
            signature: cloud.sign(bundle.manifestBytes),
            revision: 'r1',
          },
        })

        // THEN: the run fails naming the entry that does not match
        expect(await failedRunError(request, response)).toContain('project/app.json')

        // AND: nothing reached the host
        expect(await exists(join(host.instancesDir, 'crm'))).toBe(false)
        expect(await host.systemctlCalls()).toBeUndefined()
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-RELEASE-004: a signature naming a key the host does not hold is refused',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a host that trusts only `cloud-2026`, and a bundle signed with a
        // retired key `cloud-2025` the host no longer holds
        const current = generateSigningKey('cloud-2026')
        const retired = generateSigningKey('cloud-2025')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyFromRequest],
          },
          { env: host.env({ publicKeys: current.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent is asked to apply it
        const response = await request.post('/api/automations/apply-release/webhook', {
          data: {
            bundle: bundle.archiveBase64,
            keyId: 'cloud-2025',
            signature: retired.sign(bundle.manifestBytes),
            revision: 'r1',
          },
        })

        // THEN: the run fails naming the unknown key
        expect(await failedRunError(request, response)).toContain('cloud-2025')

        // AND: nothing reached the host
        expect(await exists(join(host.instancesDir, 'crm'))).toBe(false)
        expect(await host.systemctlCalls()).toBeUndefined()
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-RELEASE-005: applying the revision already current changes nothing and restarts nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: the CRM app already running revision r1
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyFromRequest],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()
        const release = {
          bundle: bundle.archiveBase64,
          keyId: 'cloud-2026',
          signature: cloud.sign(bundle.manifestBytes),
          revision: 'r1',
        }
        const first = await request.post('/api/automations/apply-release/webhook', {
          data: release,
        })
        expect(first.status()).toBe(200)

        // WHEN: the reconcile loop applies r1 again on its next tick
        const again = await request.post('/api/automations/apply-release/webhook', {
          data: release,
        })

        // THEN: the step succeeds and says nothing was applied
        expect(again.status()).toBe(200)
        expect((await again.json()).output).toMatchObject({
          slug: 'crm',
          revision: 'r1',
          applied: false,
        })

        // AND: the socket was started and the app restarted once, for the first apply only
        expect(await host.systemctlCalls()).toEqual([...APPLY_CALLS])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-RELEASE-006: rollback points the app back at its previous release and restarts it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: the CRM app updated from r1 to r2
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyFromRequest, rollbackCrm],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()
        for (const revision of ['r1', 'r2']) {
          const applied = await request.post('/api/automations/apply-release/webhook', {
            data: {
              bundle: bundle.archiveBase64,
              keyId: 'cloud-2026',
              signature: cloud.sign(bundle.manifestBytes),
              revision,
            },
          })
          expect(applied.status()).toBe(200)
        }
        const crmDir = join(host.instancesDir, 'crm')
        expect(await readlink(join(crmDir, 'current'))).toBe('rev-r2')

        // WHEN: the agent rolls the app back, while its proxy serves it
        await host.setProxyActive(true)
        const back = await request.post('/api/automations/rollback-release/webhook', { data: {} })

        // THEN: r1 is current again, the swap is reported, and both releases remain
        expect(back.status()).toBe(200)
        expect((await back.json()).output).toMatchObject({
          slug: 'crm',
          revision: 'r1',
          previousRevision: 'r2',
        })
        expect(await readlink(join(crmDir, 'current'))).toBe('rev-r1')
        expect(await exists(join(crmDir, 'rev-r2', 'project', 'app.json'))).toBe(true)

        // WHEN: it rolls back once more, the proxy serving again
        await host.setProxyActive(true)
        const forward = await request.post('/api/automations/rollback-release/webhook', {
          data: {},
        })

        // THEN: it is back where it started — a rollback swaps, it never deletes
        expect(forward.status()).toBe(200)
        expect((await forward.json()).output).toMatchObject({
          slug: 'crm',
          revision: 'r2',
          previousRevision: 'r1',
        })
        expect(await readlink(join(crmDir, 'current'))).toBe('rev-r2')

        // AND: each apply started the socket and restarted the app; each rollback
        // only restarted it — the socket it returns to is already listening — and
        // every restart stopped the proxy with the app, so none was cancelled
        expect(await host.systemctlCalls()).toEqual([
          ...APPLY_CALLS,
          ...APPLY_CALLS,
          ...RESTART_CALLS,
          ...RESTART_CALLS,
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-INSTANCE-RELEASE-007: a bundle stored in the app's own storage is applied by its object key",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a fleet agent that first stores the bundle it receives, then
        // applies it from storage — the shape of a bundle fetched ahead of a deploy
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'store-and-apply',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'upload',
                    type: 'file',
                    operator: 'upload',
                    props: {
                      source: '{{trigger.data.bundle}}',
                      path: 'bundles/crm/r3.tar.gz',
                      contentType: 'application/gzip',
                    },
                  },
                  {
                    name: 'release',
                    type: 'instance',
                    operator: 'apply',
                    props: {
                      slug: 'crm',
                      bundle: { objectKey: '{{steps.upload.key}}' },
                      signature: {
                        keyId: 'cloud-2026',
                        algorithm: 'ed25519',
                        value: '{{trigger.data.signature}}',
                      },
                      revision: 'r3',
                      env: RELEASE_ENV,
                    },
                  },
                  respondWithStepOutput('{{steps.release}}'),
                ],
              },
            ],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()

        // WHEN: the bundle arrives and is applied from its object key
        const response = await request.post('/api/automations/store-and-apply/webhook', {
          data: { bundle: bundle.archiveDataUri, signature: cloud.sign(bundle.manifestBytes) },
        })

        // THEN: the release read from storage is written and current
        expect(response.status()).toBe(200)
        expect((await response.json()).output).toMatchObject({
          slug: 'crm',
          revision: 'r3',
          applied: true,
        })
        const crmDir = join(host.instancesDir, 'crm')
        expect(await readlink(join(crmDir, 'current'))).toBe('rev-r3')
        const written = await readFile(join(crmDir, 'rev-r3', 'project', 'app.json'))
        expect(new Uint8Array(written)).toEqual(bundle.entries.get('project/app.json'))
        expect(await host.systemctlCalls()).toEqual([...APPLY_CALLS])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-RELEASE-008: a bundle that unpacks past 256 MiB is refused naming the cap, and nothing is written or restarted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: an agent trusting the control-plane key, and a small upload that
        // would expand past 256 MiB if it were unpacked whole
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyFromRequest],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent is asked to apply it
        const response = await request.post('/api/automations/apply-release/webhook', {
          data: {
            bundle: oversizedArchiveBase64(),
            keyId: 'cloud-2026',
            signature: cloud.sign(bundle.manifestBytes),
            revision: 'r1',
          },
        })

        // THEN: the run fails naming the cap
        expect(await failedRunError(request, response)).toContain('unpacks to more than 256 MiB')

        // AND: nothing reached the host
        expect(await exists(join(host.instancesDir, 'crm'))).toBe(false)
        expect(await host.systemctlCalls()).toBeUndefined()
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-RELEASE-009: a bundle another app wrote into the shared object store is applied by its key, though this app never catalogued it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a fleet agent sharing its S3 bucket with the control plane, and
        // a signed bundle the control plane wrote there directly — bytes in the
        // store, no row in the agent's own storage catalog
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyStoredByKey],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()
        await storage.uploadFile(
          'deployments/crm/r4.tar.gz',
          Buffer.from(bundle.archiveBase64, 'base64'),
          'application/gzip'
        )

        // WHEN: the agent is told to apply that key
        const response = await request.post('/api/automations/apply-stored/webhook', {
          data: {
            objectKey: 'deployments/crm/r4.tar.gz',
            signature: cloud.sign(bundle.manifestBytes),
            revision: 'r4',
          },
        })

        // THEN: the bundle is verified and applied as the current release
        expect(response.status()).toBe(200)
        expect((await response.json()).output).toMatchObject({
          slug: 'crm',
          revision: 'r4',
          applied: true,
        })
        const crmDir = join(host.instancesDir, 'crm')
        expect(await readlink(join(crmDir, 'current'))).toBe('rev-r4')
        const written = await readFile(join(crmDir, 'rev-r4', 'project', 'app.json'))
        expect(new Uint8Array(written)).toEqual(bundle.entries.get('project/app.json'))
        expect(await host.systemctlCalls()).toEqual([...APPLY_CALLS])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-RELEASE-010: on local storage, a bundle written into the storage directory by another process is applied by its key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      const store = await createSharedLocalStore()
      try {
        // GIVEN: a fleet agent on the local storage provider, and a signed bundle
        // copied straight into its storage directory — no upload, no catalog row
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyStoredByKey],
          },
          { env: { ...host.env({ publicKeys: cloud.publicKeysEntry }), ...store.env } }
        )
        await createAuthenticatedAdmin()
        await store.put('deployments/crm/r5.tar.gz', Buffer.from(bundle.archiveBase64, 'base64'))

        // WHEN: the agent is told to apply that key
        const response = await request.post('/api/automations/apply-stored/webhook', {
          data: {
            objectKey: 'deployments/crm/r5.tar.gz',
            signature: cloud.sign(bundle.manifestBytes),
            revision: 'r5',
          },
        })

        // THEN: the bundle is verified and applied as the current release
        expect(response.status()).toBe(200)
        expect((await response.json()).output).toMatchObject({ revision: 'r5', applied: true })
        expect(await readlink(join(host.instancesDir, 'crm', 'current'))).toBe('rev-r5')
        expect(await host.systemctlCalls()).toEqual([...APPLY_CALLS])
      } finally {
        await store.cleanup()
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-RELEASE-011: an object key with nothing stored under it fails the step naming the key, and nothing is written or restarted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a fleet agent, and a key nothing was ever written to — neither in
        // the object store nor in the catalog
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyStoredByKey],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()

        // WHEN: the agent is told to apply it
        const response = await request.post('/api/automations/apply-stored/webhook', {
          data: {
            objectKey: 'deployments/crm/never-written.tar.gz',
            signature: cloud.sign(bundle.manifestBytes),
            revision: 'r6',
          },
        })

        // THEN: the run fails, and its error names the key
        expect(await failedRunError(request, response)).toContain(
          'deployments/crm/never-written.tar.gz'
        )

        // AND: nothing reached the host
        expect(await exists(join(host.instancesDir, 'crm'))).toBe(false)
        expect(await host.systemctlCalls()).toBeUndefined()
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-RELEASE-016: A run someone started by hand applies no file a table field stores, by key, and fails with Resource not found as for a key nothing holds, while a bundle the control plane stored is still applied',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      storage,
    }) => {
      // GIVEN: a supervising host whose member applies by hand the bundle stored at the key she types
      // WHEN: she applies Hugo's contract, then a key nothing holds
      // THEN: both fail with Resource not found and nothing reaches the host, while an uncatalogued bundle is applied
      await expectStarterApplyByKeyGated({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        storage,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-RELEASE-012: a stored object weighing more than 100 MiB is refused by the size the store reports, though this app never catalogued it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      const store = await createSharedLocalStore()
      try {
        // GIVEN: a fleet agent on local storage, and an object of 101 MiB another
        // process wrote into its storage directory — it is not even a gzip, so
        // only a refusal by its stored size can name the 100 MiB cap
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyStoredByKey],
          },
          { env: { ...host.env({ publicKeys: cloud.publicKeysEntry }), ...store.env } }
        )
        await createAuthenticatedAdmin()
        await store.putSparse('deployments/crm/heavy.tar.gz', 101 * 1024 * 1024)

        // WHEN: the agent is told to apply it
        const response = await request.post('/api/automations/apply-stored/webhook', {
          data: {
            objectKey: 'deployments/crm/heavy.tar.gz',
            signature: cloud.sign(bundle.manifestBytes),
            revision: 'r7',
          },
        })

        // THEN: the run fails naming the stored cap
        expect(await failedRunError(request, response)).toContain('larger than 100 MiB')

        // AND: nothing reached the host
        expect(await exists(join(host.instancesDir, 'crm'))).toBe(false)
        expect(await host.systemctlCalls()).toBeUndefined()
      } finally {
        await store.cleanup()
        await host.cleanup()
      }
    }
  )

  test(
    "APP-AUTOMATION-ACTION-INSTANCE-RELEASE-013: an applied release starts the app's socket, then stops its proxy and the app in one call and starts the app; a release already current touches nothing",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a fleet agent whose host proxies the CRM app's public address to
        // its socket, not to its port — so an app restarted without its socket
        // answers its own health probe while visitors get a 502
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyFromRequest],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()
        const apply = (revision: string) =>
          request.post('/api/automations/apply-release/webhook', {
            data: {
              bundle: bundle.archiveBase64,
              keyId: 'cloud-2026',
              signature: cloud.sign(bundle.manifestBytes),
              revision,
            },
          })

        // WHEN: the first release of the app is applied
        const first = await apply('r1')

        // THEN: the socket is started, and only then the app restarted
        expect(first.status()).toBe(200)
        expect((await first.json()).output).toMatchObject({ revision: 'r1', applied: true })
        expect(await host.systemctlCalls()).toEqual([...APPLY_CALLS])

        // WHEN: a second release replaces it — the socket already listens
        const second = await apply('r2')

        // THEN: the same two calls, in the same order: starting a listening
        // socket changes nothing, and it is what brings a socket back after a reboot
        expect((await second.json()).output).toMatchObject({ revision: 'r2', applied: true })
        expect(await host.systemctlCalls()).toEqual([...APPLY_CALLS, ...APPLY_CALLS])

        // WHEN: the release already current is applied again
        const again = await apply('r2')

        // THEN: nothing was applied, and neither the socket nor the app was touched
        expect((await again.json()).output).toMatchObject({ revision: 'r2', applied: false })
        expect(await host.systemctlCalls()).toHaveLength(6)
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-RELEASE-014: a new release of an app whose proxy is serving it is applied, the proxy and the app stopping in one call before the app starts',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: the CRM app live on revision r1 and serving visitors, so its
        // idle-exit proxy runs — the shape of every redeploy of a live fleet app
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyFromRequest],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()
        const apply = (revision: string) =>
          request.post('/api/automations/apply-release/webhook', {
            data: {
              bundle: bundle.archiveBase64,
              keyId: 'cloud-2026',
              signature: cloud.sign(bundle.manifestBytes),
              revision,
            },
          })
        expect((await apply('r1')).status()).toBe(200)
        await host.setProxyActive(true)

        // WHEN: the control plane deploys revision r2
        const redeploy = await apply('r2')

        // THEN: the release is applied — not refused with systemd's
        // `Job for sovrium-app@crm.service canceled.`, which a plain restart gets
        // when the proxy's own stop of the app cancels the restart job
        expect(redeploy.status()).toBe(200)
        expect((await redeploy.json()).output).toMatchObject({
          slug: 'crm',
          revision: 'r2',
          previousRevision: 'r1',
          applied: true,
        })
        expect(await readlink(join(host.instancesDir, 'crm', 'current'))).toBe('rev-r2')

        // AND: the proxy and the app were stopped in ONE call, so the proxy's stop of
        // the app merges into that transaction, and the app was started after it
        expect((await host.systemctlCalls())?.slice(APPLY_CALLS.length)).toEqual([...APPLY_CALLS])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-RELEASE-015: rollback records when it happened and gives back the release time of the revision it restores, and the next apply clears it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: the CRM app applied as r1, then as r2
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [applyFromRequest, rollbackCrm],
          },
          { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
        )
        await createAuthenticatedAdmin()
        const statusPath = join(host.instancesDir, 'crm', 'status.json')
        const readStatus = async (): Promise<Record<string, unknown>> =>
          JSON.parse(await readFile(statusPath, 'utf8'))
        const apply = (revision: string) =>
          request.post('/api/automations/apply-release/webhook', {
            data: {
              bundle: bundle.archiveBase64,
              keyId: 'cloud-2026',
              signature: cloud.sign(bundle.manifestBytes),
              revision,
            },
          })
        expect((await apply('r1')).status()).toBe(200)
        const r1AppliedAt = String((await readStatus()).appliedAt)
        expect((await apply('r2')).status()).toBe(200)
        const afterR2 = await readStatus()
        const r2AppliedAt = String(afterR2.appliedAt)

        // THEN: an apply remembers the release time of the revision it replaces
        expect(afterR2).toMatchObject({
          revision: 'r2',
          previousRevision: 'r1',
          appliedAt: r2AppliedAt,
          previousAppliedAt: r1AppliedAt,
        })

        // WHEN: the agent rolls the app back to r1
        const back = await request.post('/api/automations/rollback-release/webhook', { data: {} })

        // THEN: r1 keeps the time it was applied, the swap is dated separately, and
        // r2's time is kept as the previous one — nothing is overwritten with "now"
        expect(back.status()).toBe(200)
        const afterBack = await readStatus()
        expect(afterBack).toMatchObject({
          revision: 'r1',
          previousRevision: 'r2',
          appliedAt: r1AppliedAt,
          previousAppliedAt: r2AppliedAt,
        })
        const rolledBackAt = String(afterBack.rolledBackAt)
        expect(rolledBackAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/)
        expect(Date.parse(rolledBackAt)).toBeGreaterThanOrEqual(Date.parse(r2AppliedAt))
        expect((await back.json()).output).toMatchObject({
          slug: 'crm',
          revision: 'r1',
          previousRevision: 'r2',
          rolledBackAt,
        })

        // WHEN: it rolls back once more
        const forward = await request.post('/api/automations/rollback-release/webhook', {
          data: {},
        })

        // THEN: r2 is back with its own release time, and a newer swap date
        expect(forward.status()).toBe(200)
        const afterForward = await readStatus()
        expect(afterForward).toMatchObject({
          revision: 'r2',
          previousRevision: 'r1',
          appliedAt: r2AppliedAt,
          previousAppliedAt: r1AppliedAt,
        })
        expect(Date.parse(String(afterForward.rolledBackAt))).toBeGreaterThanOrEqual(
          Date.parse(rolledBackAt)
        )

        // WHEN: a new release r3 is applied
        expect((await apply('r3')).status()).toBe(200)

        // THEN: it is dated by its own apply, and no rollback date survives it
        const afterR3 = await readStatus()
        expect(afterR3).toMatchObject({
          revision: 'r3',
          previousRevision: 'r2',
          previousAppliedAt: r2AppliedAt,
        })
        expect(Date.parse(String(afterR3.appliedAt))).toBeGreaterThanOrEqual(
          Date.parse(String(afterForward.rolledBackAt))
        )
        expect(afterR3.rolledBackAt).toBeUndefined()
      } finally {
        await host.cleanup()
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 15 @spec tests - covers: refusals, apply, no-op, redeploy onto a serving
  // proxy, rollback and its dates, object key, a missing key, and a bundle another app
  // stored (S3, local, oversized by its stored size).
  // ============================================================================
  test(
    'APP-AUTOMATION-ACTION-INSTANCE-RELEASE-REGRESSION: fleet agent can apply, re-apply and roll back signed releases',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      storage,
      executeQuery,
      createAuthenticatedMember,
      signIn,
    }) => {
      const host = await createHostStubs()
      const crmDir = join(host.instancesDir, 'crm')
      try {
        const cloud = generateSigningKey('cloud-2026')
        const bundle = await buildAppBundle()
        const signature = cloud.sign(bundle.manifestBytes)
        const apply = (data: Record<string, string>) =>
          request.post('/api/automations/apply-release/webhook', {
            data: { bundle: bundle.archiveBase64, keyId: 'cloud-2026', signature, ...data },
          })

        await test.step('Setup: Start a fleet agent trusting the control-plane key', async () => {
          await startServerWithSchema(
            {
              name: 'fleet-node',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                applyFromRequest,
                rollbackCrm,
                applyStoredByKey,
                {
                  name: 'store-and-apply',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'upload',
                      type: 'file',
                      operator: 'upload',
                      props: {
                        source: '{{trigger.data.bundle}}',
                        path: 'bundles/crm/r3.tar.gz',
                        contentType: 'application/gzip',
                      },
                    },
                    {
                      name: 'release',
                      type: 'instance',
                      operator: 'apply',
                      props: {
                        slug: 'crm',
                        bundle: { objectKey: '{{steps.upload.key}}' },
                        signature: {
                          keyId: 'cloud-2026',
                          algorithm: 'ed25519',
                          value: '{{trigger.data.signature}}',
                        },
                        revision: 'r3',
                        env: RELEASE_ENV,
                      },
                    },
                    respondWithStepOutput('{{steps.release}}'),
                  ],
                },
              ],
            },
            { env: host.env({ publicKeys: cloud.publicKeysEntry }) }
          )
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-RELEASE-008: Refuse a bundle unpacking past 256 MiB', async () => {
          const response = await apply({ bundle: oversizedArchiveBase64(), revision: 'r1' })
          expect(await failedRunError(request, response)).toContain('unpacks to more than 256 MiB')
          expect(await exists(crmDir)).toBe(false)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-RELEASE-002: Refuse a bundle signed by another key', async () => {
          const stranger = generateSigningKey('cloud-2026')
          const response = await apply({
            signature: stranger.sign(bundle.manifestBytes),
            revision: 'r1',
          })
          expect(await failedRunError(request, response)).toMatch(/signature/i)
          expect(await exists(crmDir)).toBe(false)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-RELEASE-003: Refuse a bundle altered after signing', async () => {
          const altered = new Map(bundle.entries)
          altered.set('project/app.json', new TextEncoder().encode('{"name":"crm","tables":[]}'))
          const response = await apply({ bundle: await writeArchive(altered), revision: 'r1' })
          expect(await failedRunError(request, response)).toContain('project/app.json')
          expect(await exists(crmDir)).toBe(false)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-RELEASE-004: Refuse a key the host does not hold', async () => {
          const response = await apply({ keyId: 'cloud-2025', revision: 'r1' })
          expect(await failedRunError(request, response)).toContain('cloud-2025')
          expect(await host.systemctlCalls()).toBeUndefined()
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-RELEASE-001: Apply a signed bundle as the current release', async () => {
          const response = await apply({ revision: 'r1' })
          expect((await response.json()).output).toMatchObject({ revision: 'r1', applied: true })
          expect(await readlink(join(crmDir, 'current'))).toBe('rev-r1')
          expect((await stat(join(crmDir, 'env'))).mode & 0o777).toBe(0o640)
          expect(await host.systemctlCalls()).toEqual([...APPLY_CALLS])
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-RELEASE-005: Re-apply the current revision as a no-op', async () => {
          const response = await apply({ revision: 'r1' })
          expect((await response.json()).output).toMatchObject({ applied: false })
          expect(await host.systemctlCalls()).toHaveLength(APPLY_CALLS.length)
        })

        await test.step("APP-AUTOMATION-ACTION-INSTANCE-RELEASE-013: Start the app's socket before restarting it", async () => {
          expect(await host.systemctlCalls()).toEqual([...APPLY_CALLS])
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-RELEASE-014: Redeploy onto an app whose proxy serves it', async () => {
          await host.setProxyActive(true)
          const response = await apply({ revision: 'r2' })
          expect(response.status()).toBe(200)
          expect((await response.json()).output).toMatchObject({ revision: 'r2', applied: true })
          expect((await host.systemctlCalls())?.slice(-APPLY_CALLS.length)).toEqual([
            ...APPLY_CALLS,
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-RELEASE-006: Roll back to the previous release', async () => {
          await host.setProxyActive(true)
          const back = await request.post('/api/automations/rollback-release/webhook', {
            data: {},
          })
          expect((await back.json()).output).toMatchObject({
            slug: 'crm',
            revision: 'r1',
            previousRevision: 'r2',
          })
          expect(await readlink(join(crmDir, 'current'))).toBe('rev-r1')
          expect((await host.systemctlCalls())?.slice(-RESTART_CALLS.length)).toEqual([
            ...RESTART_CALLS,
          ])
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-RELEASE-015: Date the rollback, keep the restored release time', async () => {
          const status = JSON.parse(await readFile(join(crmDir, 'status.json'), 'utf8'))
          expect(status).toMatchObject({ revision: 'r1', previousRevision: 'r2' })
          expect(status.previousAppliedAt).toEqual(expect.any(String))
          expect(Date.parse(status.rolledBackAt)).toBeGreaterThanOrEqual(
            Date.parse(status.previousAppliedAt)
          )
          expect(Date.parse(status.appliedAt)).toBeLessThanOrEqual(
            Date.parse(status.previousAppliedAt)
          )
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-RELEASE-007: Apply a bundle by its object key', async () => {
          const response = await request.post('/api/automations/store-and-apply/webhook', {
            data: { bundle: bundle.archiveDataUri, signature },
          })
          expect((await response.json()).output).toMatchObject({ revision: 'r3', applied: true })
          expect(await readlink(join(crmDir, 'current'))).toBe('rev-r3')
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-RELEASE-011: Fail on a key with nothing stored, naming it', async () => {
          const before = await host.systemctlCalls()
          const response = await request.post('/api/automations/apply-stored/webhook', {
            data: { objectKey: 'deployments/crm/never-written.tar.gz', signature, revision: 'r6' },
          })
          expect(await failedRunError(request, response)).toContain(
            'deployments/crm/never-written.tar.gz'
          )
          expect(await exists(join(crmDir, 'rev-r6'))).toBe(false)
          expect(await host.systemctlCalls()).toEqual(before)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-RELEASE-009: Apply a bundle another app wrote into the shared S3 store', async () => {
          await storage.uploadFile(
            'deployments/crm/r4.tar.gz',
            Buffer.from(bundle.archiveBase64, 'base64'),
            'application/gzip'
          )
          const response = await request.post('/api/automations/apply-stored/webhook', {
            data: { objectKey: 'deployments/crm/r4.tar.gz', signature, revision: 'r4' },
          })
          expect((await response.json()).output).toMatchObject({ revision: 'r4', applied: true })
          expect(await readlink(join(crmDir, 'current'))).toBe('rev-r4')
        })

        // A second boot, on local storage, so another process can write straight into its directory
        const store = await createSharedLocalStore()
        try {
          await test.step('Setup: Restart the fleet agent on a shared local storage directory', async () => {
            await startServerWithSchema(
              {
                name: 'fleet-node',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                automations: [applyStoredByKey],
              },
              {
                freshDatabase: true,
                env: { ...host.env({ publicKeys: cloud.publicKeysEntry }), ...store.env },
              }
            )
            await createAuthenticatedAdmin()
          })

          await test.step('APP-AUTOMATION-ACTION-INSTANCE-RELEASE-010: Apply a bundle another process wrote into the local store', async () => {
            await store.put(
              'deployments/crm/r5.tar.gz',
              Buffer.from(bundle.archiveBase64, 'base64')
            )
            const response = await request.post('/api/automations/apply-stored/webhook', {
              data: { objectKey: 'deployments/crm/r5.tar.gz', signature, revision: 'r5' },
            })
            expect((await response.json()).output).toMatchObject({ revision: 'r5', applied: true })
            expect(await readlink(join(crmDir, 'current'))).toBe('rev-r5')
            expect((await host.systemctlCalls())?.at(-1)).toBe(
              'start sovrium-app@crm.socket sovrium-app@crm.service'
            )
          })

          await test.step('APP-AUTOMATION-ACTION-INSTANCE-RELEASE-012: Refuse an uncatalogued object over 100 MiB by its stored size', async () => {
            const before = await host.systemctlCalls()
            await store.putSparse('deployments/crm/heavy.tar.gz', 101 * 1024 * 1024)
            const response = await request.post('/api/automations/apply-stored/webhook', {
              data: { objectKey: 'deployments/crm/heavy.tar.gz', signature, revision: 'r7' },
            })
            expect(await failedRunError(request, response)).toContain('larger than 100 MiB')
            expect(await exists(join(crmDir, 'rev-r7'))).toBe(false)
            expect(await host.systemctlCalls()).toEqual(before)
          })
        } finally {
          await store.cleanup()
        }
      } finally {
        await host.cleanup()
      }

      await test.step('APP-AUTOMATION-ACTION-INSTANCE-RELEASE-REGRESSION-2: a member applies a stored bundle by hand and reaches only what the control plane stored — APP-AUTOMATION-ACTION-INSTANCE-RELEASE-016: A run someone started by hand applies no file a table field stores, by key, and fails with Resource not found as for a key nothing holds, while a bundle the control plane stored is still applied', async () => {
        await expectStarterApplyByKeyGated({
          request,
          startServerWithSchema: freshOnFirstBoot(startServerWithSchema),
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          storage,
        })
      })
    }
  )
})
