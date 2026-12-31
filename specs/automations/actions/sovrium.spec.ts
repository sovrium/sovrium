/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { test, expect, freshOnFirstBoot } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { buildAppBundle, createSharedLocalStore, writeArchive } from '@/specs/fixtures/host-actions'
import {
  CONTRACT_KEY,
  MISSING_KEY,
  deskStepOf,
  seedStaffFiles,
  seenOf,
  staffFileDeskApp,
  startFileDesk,
  type DeskFixtures,
} from './file/staff-file-desk'

/**
 * E2E Tests for Sovrium Engine Actions
 *
 * User Story: US-AUTOMATIONS-ACTIONS-SOVRIUM
 *
 * WHY EVERY TEST ASSERTS ON OUTPUT, NEVER ON STATUS ALONE.
 * The run loop falls back to `noopActionHandler` for an unregistered
 * `type/operator` key, and that handler returns `{ status: 'success' }` with NO
 * output. A test that only asserted `response.status() === 200` would therefore
 * pass over an action that does not exist. Each test below reads a value the
 * noop handler cannot produce.
 */

const VALID_CONFIG = {
  name: 'tenant-app',
  tables: [
    {
      name: 'notes',
      fields: [{ name: 'title', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

// `tables` must be an array of table objects, not a string.
const INVALID_CONFIG = { name: 'tenant-app', tables: 'not-an-array' }

/** One `sovrium/validateConfig` action, with `format` omitted unless given. */
const validateConfigAction = (name: string, config: unknown, format?: string) => ({
  name,
  type: 'sovrium',
  operator: 'validateConfig',
  props: format === undefined ? { config } : { config, format },
})

/**
 * An app that stores the archive a request carries, then checks it with
 * `sovrium/validateBundle` — the shape of a deploy intake that validates an
 * upload before any machine applies it. A last step records that the run went
 * on, so a verdict can be told apart from a failed step.
 */
const bundleCheckApp = {
  name: 'bundle-intake-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [{ name: 'intake_trail', fields: [{ name: 'note', type: 'single-line-text' as const }] }],
  automations: [
    {
      name: 'check-bundle',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'upload',
          type: 'file' as const,
          operator: 'upload' as const,
          props: {
            source: '{{trigger.data.archive}}',
            path: '{{trigger.data.path}}',
            contentType: '{{trigger.data.contentType}}',
          },
        },
        {
          name: 'checkBundle',
          type: 'sovrium' as const,
          operator: 'validateBundle' as const,
          props: { objectKey: '{{steps.upload.key}}' },
        },
        {
          name: 'afterwards',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'intake_trail', data: { note: 'checked' } },
        },
        respondWithStepOutput('{{steps.checkBundle}}'),
      ],
    },
    {
      name: 'check-stored',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'checkBundle',
          type: 'sovrium' as const,
          operator: 'validateBundle' as const,
          props: { objectKey: '{{trigger.data.objectKey}}' },
        },
        respondWithStepOutput('{{steps.checkBundle}}'),
      ],
    },
  ],
}

/** The lowercase hex sha256 of some bytes. */
const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** A gzip archive as the data URI a `file/upload` step stores. */
const gzipDataUri = (archiveBase64: string): string =>
  `data:application/gzip;base64,${archiveBase64}`

/**
 * A gzip archive that unpacks to just past 256 MiB — the most a bundle may hold —
 * while weighing about a quarter of a megabyte stored: a run of zeros
 * compresses about a thousandfold.
 */
const oversizedArchiveDataUri = (): string =>
  gzipDataUri(gzipSync(Buffer.alloc(256 * 1024 * 1024 + 1024)).toString('base64'))

/**
 * The bundle with `project/app.json` replaced and its manifest RE-WRITTEN to
 * match — size, sha256 and configHash — the way `sovrium bundle` would write a
 * bundle of that config, so only the config itself can be found wrong.
 */
const rebundleWithConfig = async (
  entries: ReadonlyMap<string, Uint8Array>,
  config: unknown
): Promise<string> => {
  const configBytes = new TextEncoder().encode(`${JSON.stringify(config, undefined, 2)}\n`)
  const manifest = JSON.parse(new TextDecoder().decode(entries.get('manifest.json'))) as {
    configHash: string
    entries: Array<{ path: string; sha256: string; size: number }>
  }
  manifest.configHash = sha256Hex(configBytes)
  manifest.entries = manifest.entries.map((entry) =>
    entry.path === 'project/app.json'
      ? { ...entry, sha256: manifest.configHash, size: configBytes.byteLength }
      : entry
  )
  return writeArchive(
    new Map([
      ...entries,
      ['project/app.json', configBytes],
      ['manifest.json', new TextEncoder().encode(`${JSON.stringify(manifest, undefined, 2)}\n`)],
    ])
  )
}

/**
 * APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-009, as one callable body shared by its @spec
 * test and the regression. `expect`-prefixed so the progress analyser reads the assertions it
 * holds.
 */
const expectStarterBundleCheckGated = async ({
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
  // GIVEN: the staff office, whose desk checks the bundle stored at the key
  // its user types; Nadia is a member, who may not read Hugo's contract;
  // and a bundle the control plane wrote into the store, which this app
  // never catalogued
  const bundle = await buildAppBundle()
  await startServerWithSchema(
    staffFileDeskApp({
      type: 'sovrium',
      operator: 'validateBundle',
      props: { objectKey: '{{trigger.data.key}}' },
    })
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedStaffFiles(storage, executeQuery)
  await storage.uploadFile(
    'deployments/crm/r2.tar.gz',
    Buffer.from(bundle.archiveBase64, 'base64'),
    'application/gzip'
  )
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

  // WHEN: she checks Hugo's contract by its key, then a key nothing holds
  const refused = await startFileDesk(request, { key: CONTRACT_KEY })
  const missing = await startFileDesk(request, { key: MISSING_KEY })

  // THEN: both fail with Resource not found, word for word alike
  expect(seenOf(refused)).toEqual({
    status: 'failed',
    error: 'Resource not found',
    output: undefined,
  })
  expect(seenOf(missing)).toEqual(seenOf(refused))

  // AND: the run detail she reads names neither key
  for (const run of [refused, missing]) {
    const step = JSON.stringify(await deskStepOf(request, run.id))
    expect(step).not.toContain(CONTRACT_KEY)
    expect(step).not.toContain(MISSING_KEY)
  }

  // WHEN (control): she checks the bundle the control plane stored
  const deployed = await startFileDesk(request, { key: 'deployments/crm/r2.tar.gz' })

  // THEN (control): it is judged, valid, naming the app it carries
  expect(deployed).toMatchObject({
    status: 'completed',
    output: { valid: true, name: 'crm', errors: [] },
  })

  // WHEN (admin control): Inès, an admin, checks the same two keys
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const contract = await startFileDesk(request, { key: CONTRACT_KEY })
  const nothing = await startFileDesk(request, { key: MISSING_KEY })

  // THEN (admin control): she reads the step's own answers
  expect(contract.status).toBe('completed')
  expect(contract.output?.['valid']).toBe(false)
  expect(String(contract.output?.['errors'])).toMatch(/not a bundle archive/)
  expect(nothing.status).toBe('failed')
  expect(nothing.error).toContain(MISSING_KEY)
}

test.describe('US-AUTOMATIONS-ACTIONS-SOVRIUM: Sovrium Engine Actions', () => {
  test(
    'APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-001: valid config decodes to { valid: true } and chains into a later step',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation that validates a submitted config, then records the
      // verdict so BOTH output shapes are exercised — the nested
      // `output.result.valid` envelope and the flattened `{{steps.X.valid}}`
      // chain, which resolve through different code paths.
      await startServerWithSchema({
        name: 'validate-config-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            name: 'submissions',
            fields: [
              { name: 'is_valid', type: 'checkbox' },
              { name: 'errors', type: 'long-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'validate-config',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'checkConfig',
                type: 'sovrium',
                operator: 'validateConfig',
                props: { config: '{{trigger.data.config}}' },
              },
              {
                name: 'recordOutcome',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'submissions',
                  data: {
                    is_valid: '{{steps.checkConfig.valid}}',
                    errors: '{{steps.checkConfig.errors}}',
                  },
                },
              },
              respondWithStepOutput('{{steps.checkConfig}}'),
            ],
          },
        ],
      } as never)
      await createAuthenticatedAdmin()

      // WHEN: The automation runs with a VALID config
      const response = await request.post('/api/automations/validate-config/webhook', {
        data: { config: VALID_CONFIG },
      })

      // THEN: The nested envelope reports valid with no errors
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.result).toBeDefined()
      expect(body.output.result.valid).toBe(true)
      expect(body.output.result.errors).toEqual([])

      // AND: the flattened alias resolved for the chaining step
      expect(body.output.valid).toBe(true)

      const list = await request.get('/api/tables/submissions/records')
      const rows = await list.json()
      expect(rows.records).toHaveLength(1)
      expect(rows.records[0].fields.is_valid).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-002: invalid config decodes to { valid: false } naming the offending key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: The same validating automation
      await startServerWithSchema({
        name: 'validate-config-invalid-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'validate-config',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'checkConfig',
                type: 'sovrium',
                operator: 'validateConfig',
                props: { config: '{{trigger.data.config}}' },
              },
              respondWithStepOutput('{{steps.checkConfig}}'),
            ],
          },
        ],
      } as never)
      await createAuthenticatedAdmin()

      // WHEN: The automation runs with an INVALID config
      const response = await request.post('/api/automations/validate-config/webhook', {
        data: { config: INVALID_CONFIG },
      })

      // THEN: It reports invalid — and the error names `tables`. The substring
      // is the anti-stub assertion: it can only hold if the REAL decoder ran,
      // not a hand-rolled shim returning a canned shape.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.result).toBeDefined()
      expect(body.output.result.valid).toBe(false)
      expect(Array.isArray(body.output.result.errors)).toBe(true)
      expect(body.output.result.errors.length).toBeGreaterThan(0)
      expect(body.output.result.errors.join('\n')).toContain('tables')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-003: a {{...}} literal inside the candidate is validated verbatim, not substituted',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation whose candidate config carries a `{{...}}` literal
      // in a table name, and a webhook payload that would satisfy it.
      //
      // The candidate is validated as the caller submitted it: the literal survives, fails the
      // table-name rule, and the config is INVALID. Interpolated, it would become `notes` and
      // decode as VALID, so the verdict tells the two apart.
      await startServerWithSchema({
        name: 'validate-config-verbatim-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'validate-config',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'checkConfig',
                type: 'sovrium',
                operator: 'validateConfig',
                props: {
                  config: {
                    name: 'tenant-app',
                    tables: [
                      {
                        name: '{{trigger.data.injected}}',
                        fields: [{ name: 'title', type: 'single-line-text' }],
                        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                      },
                    ],
                  },
                },
              },
              respondWithStepOutput('{{steps.checkConfig}}'),
            ],
          },
        ],
      } as never)
      await createAuthenticatedAdmin()

      // WHEN: The webhook supplies a value that WOULD make the template resolve
      const response = await request.post('/api/automations/validate-config/webhook', {
        data: { injected: 'notes' },
      })

      // THEN: The candidate was decoded verbatim, so the literal is rejected
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.result).toBeDefined()
      expect(body.output.result.valid).toBe(false)
      expect(body.output.result.errors.join('\n')).toContain('{{trigger.data.injected}}')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-004: a $env reference inside the candidate is not resolved against the host environment',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A candidate whose TABLE NAME is `$env.SOVRIUM_SPEC_SECRET`, and a
      // host app declaring that variable with a value that WOULD be a legal
      // table name. The two outcomes are therefore binary and opposite:
      //   - verbatim  → `$env.…` is not a legal table name  → INVALID
      //   - resolved  → the name becomes `notes`            → VALID
      // Asserting the secret is absent is not enough on its own: a decode error
      // need not quote the offending value, so that assertion alone passes
      // under both implementations. The validity flip is what discriminates.
      await startServerWithSchema({
        name: 'validate-config-env-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'SOVRIUM_SPEC_SECRET', required: false, default: 'notes' }],
        automations: [
          {
            name: 'validate-config',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'checkConfig',
                type: 'sovrium',
                operator: 'validateConfig',
                props: {
                  config: {
                    name: 'tenant-app',
                    tables: [
                      {
                        name: '$env.SOVRIUM_SPEC_SECRET',
                        fields: [{ name: 'title', type: 'single-line-text' }],
                        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                      },
                    ],
                  },
                },
              },
              respondWithStepOutput('{{steps.checkConfig}}'),
            ],
          },
        ],
      } as never)
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/validate-config/webhook', { data: {} })

      // THEN: The reference was never resolved against the host environment
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.result).toBeDefined()
      expect(body.output.result.valid).toBe(false)
      expect(body.output.result.errors.join('\n')).toContain('$env.SOVRIUM_SPEC_SECRET')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-005: callable from a code action as context.actions.sovrium.validateConfig',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: A code action that builds a candidate in JS and validates it
      // twice — this is the generate-and-check loop shape the action exists for.
      //
      // Routed through `context.actions.sovrium.validateConfig`, NOT
      // `context.actions.ref(...)`: the native-action invoker rejects an
      // unregistered key outright, whereas the template path falls back to the
      // noop handler and would go green over a missing registration.
      //
      // It also proves the invalid case does NOT reject: the invoker throws on
      // `status: 'failure'`, so a failure verdict would abort this code action
      // instead of returning a value.
      await startServerWithSchema({
        name: 'validate-config-code-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'validate-config',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'drive',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: `async function execute(context: CodeContext) {
                    const good = await context.actions.sovrium.validateConfig({
                      config: ${JSON.stringify(VALID_CONFIG)},
                    })
                    const bad = await context.actions.sovrium.validateConfig({
                      config: ${JSON.stringify(INVALID_CONFIG)},
                    })
                    return {
                      goodValid: good.valid,
                      badValid: bad.valid,
                      badErrorCount: bad.errors.length,
                      survivedInvalid: true,
                    }
                  }`,
                },
              },
              respondWithStepOutput('{{steps.drive}}'),
            ],
          },
        ],
      } as never)
      await createAuthenticatedAdmin()

      // WHEN: The automation runs
      const response = await request.post('/api/automations/validate-config/webhook', { data: {} })

      // THEN: Both verdicts came back as values, and the invalid one did not throw
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.goodValid).toBe(true)
      expect(body.output?.badValid).toBe(false)
      expect(body.output?.badErrorCount).toBeGreaterThan(0)
      expect(body.output?.survivedInvalid).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-006: a malformed config string is a { valid: false } verdict, not a failed run',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation validating a string candidate in `auto` format,
      // followed by a step that only runs if the first did not abort the run.
      await startServerWithSchema({
        name: 'validate-config-malformed-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ name: 'trail', fields: [{ name: 'note', type: 'single-line-text' }] }],
        automations: [
          {
            name: 'validate-config',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'checkConfig',
                type: 'sovrium',
                operator: 'validateConfig',
                props: { config: '{{trigger.data.config}}', format: 'auto' },
              },
              {
                name: 'afterwards',
                type: 'record',
                operator: 'create',
                props: { table: 'trail', data: { note: 'reached' } },
              },
              respondWithStepOutput('{{steps.checkConfig}}'),
            ],
          },
        ],
      } as never)
      await createAuthenticatedAdmin()

      // WHEN: The candidate is neither valid JSON nor valid YAML
      const response = await request.post('/api/automations/validate-config/webhook', {
        data: { config: '{ this is: not, parseable' },
      })

      // THEN: A verdict, not a fault — and the run continued to the next step,
      // which a `status: failure` would have skipped.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.result).toBeDefined()
      expect(body.output.result.valid).toBe(false)
      expect(body.output.result.errors.length).toBeGreaterThan(0)

      const list = await request.get('/api/tables/trail/records')
      const rows = await list.json()
      expect(rows.records).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-007: a YAML alias bomb is refused as a { valid: false } verdict, not decoded',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: An automation that validates a YAML candidate and then records a
      // trail row. A webhook hands `sovrium/validateConfig` a candidate it does
      // not control.
      //
      // YAML aliases are shared REFERENCES, not copies: the `&leaf` array below
      // is reachable from many paths. The guard keys on that SHARING (a node
      // reachable by more than one path), whatever the size of the document: a
      // legitimate config parsed from YAML or JSON is always a tree. The document
      // here is small and carries the full alias signature. The guard sits in
      // `decodeAppConfigObject`, so `sovrium validate` on a local file applies it
      // too, and the action returns that guard's own `{ valid: false, errors }`
      // unchanged.
      await startServerWithSchema({
        name: 'validate-config-bomb-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [{ name: 'trail', fields: [{ name: 'note', type: 'single-line-text' }] }],
        automations: [
          {
            name: 'validate-config',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'checkConfig',
                type: 'sovrium',
                operator: 'validateConfig',
                props: { config: '{{trigger.data.config}}', format: 'yaml' },
              },
              {
                name: 'afterwards',
                type: 'record',
                operator: 'create',
                props: { table: 'trail', data: { note: 'reached' } },
              },
              respondWithStepOutput('{{steps.checkConfig}}'),
            ],
          },
        ],
      } as never)
      await createAuthenticatedAdmin()

      // A 3-level, fan-out-3 alias bomb: `&leaf` is referenced by `&mid`, and `&mid` by the third
      // container — every alias makes an array reachable by three more paths. It is structurally
      // valid AppSchema, so the ONLY thing that can make it invalid is the structural guard, not
      // an unrelated schema error.
      const ALIAS_BOMB = [
        'name: bomb-app',
        'pages:',
        '  - path: /',
        '    name: home',
        '    components:',
        '      - type: container',
        '        children: &leaf',
        '          - { type: text, content: x }',
        '          - { type: text, content: x }',
        '          - { type: text, content: x }',
        '      - type: container',
        '        children: &mid',
        '          - { type: container, children: *leaf }',
        '          - { type: container, children: *leaf }',
        '          - { type: container, children: *leaf }',
        '      - type: container',
        '        children:',
        '          - { type: container, children: *mid }',
        '          - { type: container, children: *mid }',
        '          - { type: container, children: *mid }',
        '',
      ].join('\n')

      // WHEN: The webhook submits the alias bomb as the YAML candidate
      const response = await request.post('/api/automations/validate-config/webhook', {
        data: { config: ALIAS_BOMB },
      })

      // THEN: It is refused as DATA, not decoded and not a fault. The verdict is
      // `{ valid: false }`, the error names the structural guard (a shared /
      // aliased / multiply-reachable node), and — because an unacceptable config
      // is data, not a failure — the run continued to the trail step. Asserting
      // the guard MESSAGE, not just the flag, is the anti-vacuity anchor: a
      // canned `{ valid: false }` shim could not name the reason.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.result).toBeDefined()
      expect(body.output.result.valid).toBe(false)
      expect(Array.isArray(body.output.result.errors)).toBe(true)
      expect(body.output.result.errors.length).toBeGreaterThan(0)
      expect(body.output.result.errors.join('\n')).toMatch(/alias|anchor|shared|reference/i)

      // AND: the run was not aborted — a `status: failure` would have skipped it
      const list = await request.get('/api/tables/trail/records')
      const rows = await list.json()
      expect(rows.records).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-001: a bundle written by sovrium bundle and stored in the app validates, exposing its name and manifest',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: an intake that stores an uploaded archive and checks it, and a
      // bundle of a small CRM written by the real `sovrium bundle`
      const bundle = await buildAppBundle()
      await startServerWithSchema(bundleCheckApp)
      await createAuthenticatedAdmin()

      // WHEN: the bundle arrives
      const response = await request.post('/api/automations/check-bundle/webhook', {
        data: {
          archive: bundle.archiveDataUri,
          path: 'deployments/crm/r1.tar.gz',
          contentType: 'application/gzip',
        },
      })

      // THEN: it is valid, with no errors
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(output.valid).toBe(true)
      expect(output.errors).toEqual([])

      // AND: it names the app and exposes the manifest the archive carries —
      // values a canned answer could not know: the configHash is the sha256 of
      // the config entry inside THIS archive
      expect(output.name).toBe('crm')
      expect(output.manifest.app).toEqual({ name: 'crm', slug: 'crm' })
      expect(output.manifest.configHash).toBe(
        sha256Hex(bundle.entries.get('project/app.json') ?? new Uint8Array())
      )
      expect(output.manifest.engineVersion).toMatch(/^\d+\.\d+\.\d+/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-002: an entry altered after the bundle was written makes it invalid, naming the entry, and the run goes on',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: a real bundle whose config entry was edited inside the archive
      // after it was written — the manifest still lists the original sha256
      const bundle = await buildAppBundle()
      const altered = new TextEncoder().encode(
        new TextDecoder()
          .decode(bundle.entries.get('project/app.json'))
          .replace('"company"', '"account"')
      )
      expect(altered.byteLength).toBe(bundle.entries.get('project/app.json')?.byteLength)
      expect(altered).not.toEqual(bundle.entries.get('project/app.json'))
      const tampered = await writeArchive(
        new Map([...bundle.entries, ['project/app.json', altered]])
      )
      await startServerWithSchema(bundleCheckApp)
      await createAuthenticatedAdmin()

      // WHEN: the altered archive arrives
      const response = await request.post('/api/automations/check-bundle/webhook', {
        data: {
          archive: gzipDataUri(tampered),
          path: 'deployments/crm/r2.tar.gz',
          contentType: 'application/gzip',
        },
      })

      // THEN: it is invalid, and the error names the entry and its sha256
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(output.valid).toBe(false)
      expect(output.errors).toContain('project/app.json does not match its sha256')

      // AND: it is a verdict, not a fault — the step after it ran
      const trail = await (await request.get('/api/tables/intake_trail/records')).json()
      expect(trail.records).toHaveLength(1)

      // CONTROL: the same bundle unaltered validates, so the refusal is the edit
      const intact = await request.post('/api/automations/check-bundle/webhook', {
        data: {
          archive: bundle.archiveDataUri,
          path: 'deployments/crm/r2-intact.tar.gz',
          contentType: 'application/gzip',
        },
      })
      expect((await intact.json()).output.valid).toBe(true)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-003: a consistent bundle carrying a config AppSchema refuses is invalid with the validation report',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: a bundle whose manifest matches every entry, but whose config
      // declares `tables` as a string — a bundle no honest `sovrium bundle`
      // writes, and exactly what an intake must not pass on
      const bundle = await buildAppBundle()
      const archive = await rebundleWithConfig(bundle.entries, {
        name: 'crm',
        tables: 'clients',
      })
      await startServerWithSchema(bundleCheckApp)
      await createAuthenticatedAdmin()

      // WHEN: it arrives
      const response = await request.post('/api/automations/check-bundle/webhook', {
        data: {
          archive: gzipDataUri(archive),
          path: 'deployments/crm/r3.tar.gz',
          contentType: 'application/gzip',
        },
      })

      // THEN: it is invalid, and the errors are the config validator's report,
      // naming the offending key — the integrity checks passed, so only the
      // config decode can have produced them
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(output.valid).toBe(false)
      expect(output.errors.length).toBeGreaterThan(0)
      expect(output.errors.join('\n')).toContain('tables')
      expect(output.errors.join('\n')).not.toContain('sha256')

      // AND: the manifest it carries is still exposed, so an intake can say
      // which app and which config the report is about
      expect(output.name).toBe('crm')
      expect(output.manifest.configHash).toMatch(/^[0-9a-f]{64}$/)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-004: a stored object that is not a bundle archive is invalid with an error saying so',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: an intake, and a plain text file uploaded where a bundle was expected
      await startServerWithSchema(bundleCheckApp)
      await createAuthenticatedAdmin()
      const notes = Buffer.from('Release notes for the April price list\n').toString('base64')

      // WHEN: it is checked as a bundle
      const response = await request.post('/api/automations/check-bundle/webhook', {
        data: {
          archive: `data:text/plain;base64,${notes}`,
          path: 'deployments/crm/notes.txt',
          contentType: 'text/plain',
        },
      })

      // THEN: a verdict — invalid, no app name, no manifest, and an error that
      // says the object is not a bundle archive
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(output.valid).toBe(false)
      expect(output.name).toBeNull()
      expect(output.manifest).toBeNull()
      expect(output.errors).toHaveLength(1)
      expect(output.errors[0]).toMatch(/not a bundle archive/i)

      // AND: the run went on
      const trail = await (await request.get('/api/tables/intake_trail/records')).json()
      expect(trail.records).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-005: an object key with nothing stored under it fails the step, naming the key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: an intake asked to check a key nothing was uploaded to — a fault
      // in the caller, unlike a bad bundle, which is a verdict about the upload
      await startServerWithSchema(bundleCheckApp)
      await createAuthenticatedAdmin()

      // WHEN: the key is checked
      const response = await request.post('/api/automations/check-stored/webhook', {
        data: { objectKey: 'deployments/crm/never-uploaded.tar.gz' },
      })

      // THEN: the run fails, and its error names the key
      expect(response.status()).toBe(500)
      const failed = await response.json()
      expect(failed.status).toBe('failed')
      const run = await (await request.get(`/api/automations/runs/${failed.id}`)).json()
      expect(run.error).toContain('deployments/crm/never-uploaded.tar.gz')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-006: an archive that unpacks past 256 MiB is invalid, naming the cap, and is never unpacked whole',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: an intake, and a small upload that would expand past 256 MiB
      await startServerWithSchema(bundleCheckApp)
      await createAuthenticatedAdmin()

      // WHEN: it is checked as a bundle
      const response = await request.post('/api/automations/check-bundle/webhook', {
        data: {
          archive: oversizedArchiveDataUri(),
          path: 'deployments/crm/expands.tar.gz',
          contentType: 'application/gzip',
        },
      })

      // THEN: a verdict — invalid, with one error naming the cap
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(output.valid).toBe(false)
      expect(output.manifest).toBeNull()
      expect(output.errors).toEqual([
        'deployments/crm/expands.tar.gz unpacks to more than 256 MiB, the most a bundle may hold',
      ])

      // AND: the run went on
      const trail = await (await request.get('/api/tables/intake_trail/records')).json()
      expect(trail.records).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-007: a bundle another app wrote into the shared object store validates by its key, though this app never catalogued it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: an intake sharing its S3 bucket with the control plane, and a
      // bundle the control plane wrote there directly — bytes in the store, no
      // row in this app's own storage catalog
      const bundle = await buildAppBundle()
      await startServerWithSchema(bundleCheckApp)
      await createAuthenticatedAdmin()
      await storage.uploadFile(
        'deployments/crm/r2.tar.gz',
        Buffer.from(bundle.archiveBase64, 'base64'),
        'application/gzip'
      )

      // WHEN: the stored key is checked
      const response = await request.post('/api/automations/check-stored/webhook', {
        data: { objectKey: 'deployments/crm/r2.tar.gz' },
      })

      // THEN: it is judged, not refused — valid, naming the app the archive carries
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(output.valid).toBe(true)
      expect(output.errors).toEqual([])
      expect(output.name).toBe('crm')
      expect(output.manifest.configHash).toBe(
        sha256Hex(bundle.entries.get('project/app.json') ?? new Uint8Array())
      )
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-008: a stored object weighing more than 100 MiB fails the step by the size the store reports, though this app never catalogued it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: an intake on local storage, and an object of 101 MiB another
      // process wrote into its storage directory — not even a gzip, so only a
      // refusal by its stored size can name the 100 MiB cap
      const store = await createSharedLocalStore()
      try {
        await startServerWithSchema(bundleCheckApp, { env: store.env })
        await createAuthenticatedAdmin()
        await store.putSparse('deployments/crm/heavy.tar.gz', 101 * 1024 * 1024)

        // WHEN: the stored key is checked
        const response = await request.post('/api/automations/check-stored/webhook', {
          data: { objectKey: 'deployments/crm/heavy.tar.gz' },
        })

        // THEN: the step fails, naming the key and the cap
        expect(response.status()).toBe(500)
        const failed = await response.json()
        expect(failed.status).toBe('failed')
        const run = await (await request.get(`/api/automations/runs/${failed.id}`)).json()
        expect(run.error).toContain('"deployments/crm/heavy.tar.gz" is larger than 100 MiB')
      } finally {
        await store.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-009: A run someone started by hand checks no file a table field stores, by key, and fails with Resource not found as for a key nothing holds, while a bundle the control plane stored is still checked',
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
      // GIVEN: a member's hand-started desk checks the bundle stored at the key she types
      // WHEN: she checks Hugo's contract, then a key nothing holds
      // THEN: both fail with Resource not found, an uncatalogued bundle is still checked, and an admin reads the step's own answers
      await expectStarterBundleCheckGated({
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
    'APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-010: an archive holding one config file in place of the whole release, its manifest naming that file, is invalid, naming the missing project/app.json',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: a release of the CRM written by sovrium bundle, and an archive
      // holding only one page file of a config, whose manifest lists that file
      // alone and names it as the one file it ships
      const bundle = await buildAppBundle()
      const pageFile = new TextEncoder().encode(
        [
          'name: about',
          'path: /about',
          'components:',
          '  - type: text',
          '    content: Hello',
          '',
        ].join('\n')
      )
      const pageHash = sha256Hex(pageFile)
      const manifest = JSON.parse(
        new TextDecoder().decode(bundle.entries.get('manifest.json'))
      ) as {
        configHash: string
        entries: Array<{ path: string; sha256: string; size: number }>
        only?: string
      }
      manifest.configHash = pageHash
      manifest.entries = [
        { path: 'project/config/pages/about.yaml', sha256: pageHash, size: pageFile.byteLength },
      ]
      manifest.only = 'config/pages/about.yaml'
      const oneFile = await writeArchive(
        new Map([
          ['project/config/pages/about.yaml', pageFile],
          [
            'manifest.json',
            new TextEncoder().encode(`${JSON.stringify(manifest, undefined, 2)}\n`),
          ],
        ])
      )
      await startServerWithSchema(bundleCheckApp)
      await createAuthenticatedAdmin()

      // WHEN: the one-file archive arrives at the intake
      const response = await request.post('/api/automations/check-bundle/webhook', {
        data: {
          archive: gzipDataUri(oneFile),
          path: 'deployments/crm/r3.tar.gz',
          contentType: 'application/gzip',
        },
      })

      // THEN: it is not a release: invalid, naming the configuration it lacks
      expect(response.status()).toBe(200)
      const { output } = await response.json()
      expect(output.valid).toBe(false)
      expect(String(output.errors)).toContain('project/app.json')

      // CONTROL: the whole release validates, so the refusal is the missing config
      const whole = await request.post('/api/automations/check-bundle/webhook', {
        data: {
          archive: bundle.archiveDataUri,
          path: 'deployments/crm/r2.tar.gz',
          contentType: 'application/gzip',
        },
      })
      expect((await whole.json()).output.valid).toBe(true)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ONE optimized workflow covering every @spec test above as test.step()s.
  //
  // The seven @spec tests each boot their own app, and all seven name their automation
  // `validate-config`. They are merged here into a SINGLE boot with seven distinctly-named
  // automations. The two trail-writing specs (-006, -007) get SEPARATE trail tables rather than
  // sharing one, so each keeps its exact `toHaveLength(1)` assertion instead of a weaker "count
  // went up".
  // ==========================================================================
  test(
    'APP-AUTOMATION-ACTION-SOVRIUM-REGRESSION: an operator validates candidate configs through every supported surface, and hostile input is a verdict rather than a fault',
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
      await startServerWithSchema({
        name: 'sovrium-actions-regression-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        env: [{ key: 'SOVRIUM_SPEC_SECRET', required: false, default: 'notes' }],
        tables: [
          {
            name: 'submissions',
            fields: [
              { name: 'is_valid', type: 'checkbox' },
              { name: 'errors', type: 'long-text' },
            ],
          },
          { name: 'trail_auto', fields: [{ name: 'note', type: 'single-line-text' }] },
          { name: 'trail_yaml', fields: [{ name: 'note', type: 'single-line-text' }] },
        ],
        automations: [
          {
            name: 'validate-chain',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              validateConfigAction('checkConfig', '{{trigger.data.config}}'),
              {
                name: 'recordOutcome',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'submissions',
                  data: {
                    is_valid: '{{steps.checkConfig.valid}}',
                    errors: '{{steps.checkConfig.errors}}',
                  },
                },
              },
              respondWithStepOutput('{{steps.checkConfig}}'),
            ],
          },
          {
            name: 'validate-plain',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              validateConfigAction('checkConfig', '{{trigger.data.config}}'),
              respondWithStepOutput('{{steps.checkConfig}}'),
            ],
          },
          {
            name: 'validate-verbatim',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              validateConfigAction('checkConfig', {
                name: 'tenant-app',
                tables: [
                  {
                    name: '{{trigger.data.injected}}',
                    fields: [{ name: 'title', type: 'single-line-text' }],
                    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                  },
                ],
              }),
              respondWithStepOutput('{{steps.checkConfig}}'),
            ],
          },
          {
            name: 'validate-env',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              validateConfigAction('checkConfig', {
                name: 'tenant-app',
                tables: [
                  {
                    name: '$env.SOVRIUM_SPEC_SECRET',
                    fields: [{ name: 'title', type: 'single-line-text' }],
                    permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                  },
                ],
              }),
              respondWithStepOutput('{{steps.checkConfig}}'),
            ],
          },
          {
            name: 'validate-code',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'drive',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: `async function execute(context: CodeContext) {
                    const good = await context.actions.sovrium.validateConfig({
                      config: ${JSON.stringify(VALID_CONFIG)},
                    })
                    const bad = await context.actions.sovrium.validateConfig({
                      config: ${JSON.stringify(INVALID_CONFIG)},
                    })
                    return {
                      goodValid: good.valid,
                      badValid: bad.valid,
                      badErrorCount: bad.errors.length,
                      survivedInvalid: true,
                    }
                  }`,
                },
              },
              respondWithStepOutput('{{steps.drive}}'),
            ],
          },
          {
            name: 'validate-auto',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              validateConfigAction('checkConfig', '{{trigger.data.config}}', 'auto'),
              {
                name: 'afterwards',
                type: 'record',
                operator: 'create',
                props: { table: 'trail_auto', data: { note: 'reached' } },
              },
              respondWithStepOutput('{{steps.checkConfig}}'),
            ],
          },
          {
            name: 'validate-yaml',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              validateConfigAction('checkConfig', '{{trigger.data.config}}', 'yaml'),
              {
                name: 'afterwards',
                type: 'record',
                operator: 'create',
                props: { table: 'trail_yaml', data: { note: 'reached' } },
              },
              respondWithStepOutput('{{steps.checkConfig}}'),
            ],
          },
        ],
      } as never)
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-001: a valid config decodes to { valid: true } and chains into a later step', async () => {
        const response = await request.post('/api/automations/validate-chain/webhook', {
          data: { config: VALID_CONFIG },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.result).toBeDefined()
        expect(body.output.result.valid).toBe(true)
        expect(body.output.result.errors).toEqual([])
        // The flattened alias resolved for the chaining step (a different code
        // path from the nested `output.result` envelope asserted above).
        expect(body.output.valid).toBe(true)

        const list = await request.get('/api/tables/submissions/records')
        const rows = await list.json()
        expect(rows.records).toHaveLength(1)
        expect(rows.records[0].fields.is_valid).toBe(true)
      })

      await test.step('APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-002: an invalid config decodes to { valid: false } naming the offending key', async () => {
        const response = await request.post('/api/automations/validate-plain/webhook', {
          data: { config: INVALID_CONFIG },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.result).toBeDefined()
        expect(body.output.result.valid).toBe(false)
        expect(Array.isArray(body.output.result.errors)).toBe(true)
        expect(body.output.result.errors.length).toBeGreaterThan(0)
        // The substring is the anti-stub assertion: it can only hold if the
        // REAL decoder ran, not a shim returning a canned shape.
        expect(body.output.result.errors.join('\n')).toContain('tables')
      })

      await test.step('APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-003: a {{...}} literal inside the candidate is validated verbatim, not substituted', async () => {
        // The payload supplies the value that WOULD make the template resolve.
        // Under interpolation the config would decode VALID; under
        // deref-or-verbatim the literal survives and is correctly refused.
        const response = await request.post('/api/automations/validate-verbatim/webhook', {
          data: { injected: 'notes' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.result).toBeDefined()
        expect(body.output.result.valid).toBe(false)
        expect(body.output.result.errors.join('\n')).toContain('{{trigger.data.injected}}')
      })

      await test.step('APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-004: a $env reference inside the candidate is not resolved against the host environment', async () => {
        // `SOVRIUM_SPEC_SECRET` defaults to `notes` on this app, so the two
        // outcomes are binary and opposite: verbatim → INVALID, resolved →
        // VALID. The validity flip is what discriminates, not the absence of
        // the secret from the message.
        const response = await request.post('/api/automations/validate-env/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.result).toBeDefined()
        expect(body.output.result.valid).toBe(false)
        expect(body.output.result.errors.join('\n')).toContain('$env.SOVRIUM_SPEC_SECRET')
      })

      await test.step('APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-005: callable from a code action as context.actions.sovrium.validateConfig', async () => {
        const response = await request.post('/api/automations/validate-code/webhook', { data: {} })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.goodValid).toBe(true)
        expect(body.output?.badValid).toBe(false)
        expect(body.output?.badErrorCount).toBeGreaterThan(0)
        // The invoker throws on `status: 'failure'`, so a failure verdict would
        // have aborted the code action instead of returning this flag.
        expect(body.output?.survivedInvalid).toBe(true)
      })

      await test.step('APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-006: a malformed config string is a { valid: false } verdict, not a failed run', async () => {
        const response = await request.post('/api/automations/validate-auto/webhook', {
          data: { config: '{ this is: not, parseable' },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.result).toBeDefined()
        expect(body.output.result.valid).toBe(false)
        expect(body.output.result.errors.length).toBeGreaterThan(0)

        // The run continued to the next step, which a `status: failure` would
        // have skipped.
        const list = await request.get('/api/tables/trail_auto/records')
        const rows = await list.json()
        expect(rows.records).toHaveLength(1)
      })

      await test.step('APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-CONFIG-007: a YAML alias bomb is refused as a { valid: false } verdict, not decoded', async () => {
        // A 3-level, fan-out-3 alias bomb. It is structurally valid AppSchema
        // and decodes instantly, so the ONLY thing that can flip it to invalid
        // is the structural sharing guard — see the @spec test above for why
        // the signature is the SHARING, not the size.
        const ALIAS_BOMB = [
          'name: bomb-app',
          'pages:',
          '  - path: /',
          '    name: home',
          '    components:',
          '      - type: container',
          '        children: &leaf',
          '          - { type: text, content: x }',
          '          - { type: text, content: x }',
          '          - { type: text, content: x }',
          '      - type: container',
          '        children: &mid',
          '          - { type: container, children: *leaf }',
          '          - { type: container, children: *leaf }',
          '          - { type: container, children: *leaf }',
          '      - type: container',
          '        children:',
          '          - { type: container, children: *mid }',
          '          - { type: container, children: *mid }',
          '          - { type: container, children: *mid }',
          '',
        ].join('\n')

        const response = await request.post('/api/automations/validate-yaml/webhook', {
          data: { config: ALIAS_BOMB },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.result).toBeDefined()
        expect(body.output.result.valid).toBe(false)
        expect(Array.isArray(body.output.result.errors)).toBe(true)
        expect(body.output.result.errors.length).toBeGreaterThan(0)
        // Asserting the guard MESSAGE, not just the flag: a canned
        // `{ valid: false }` shim could not name the reason.
        expect(body.output.result.errors.join('\n')).toMatch(/alias|anchor|shared|reference/i)

        // The run was not aborted — a `status: failure` would have skipped this.
        const list = await request.get('/api/tables/trail_yaml/records')
        const rows = await list.json()
        expect(rows.records).toHaveLength(1)
      })

      // validateBundle needs storage and its own intake, so it runs on a second boot
      const bundle = await buildAppBundle()
      await startServerWithSchema(bundleCheckApp, { freshDatabase: true })
      await createAuthenticatedAdmin()
      const checkArchive = async (
        archive: string,
        path: string,
        contentType = 'application/gzip'
      ) =>
        (
          await (
            await request.post('/api/automations/check-bundle/webhook', {
              data: { archive, path, contentType },
            })
          ).json()
        ).output

      await test.step('APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-001: a stored bundle validates, exposing its name and manifest', async () => {
        const output = await checkArchive(bundle.archiveDataUri, 'deployments/crm/r1.tar.gz')
        expect(output.valid).toBe(true)
        expect(output.name).toBe('crm')
        expect(output.manifest.configHash).toBe(
          sha256Hex(bundle.entries.get('project/app.json') ?? new Uint8Array())
        )
      })

      await test.step('APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-002: an altered entry is invalid, naming the entry', async () => {
        const altered = new TextEncoder().encode(
          new TextDecoder()
            .decode(bundle.entries.get('project/app.json'))
            .replace('"company"', '"account"')
        )
        const output = await checkArchive(
          gzipDataUri(
            await writeArchive(new Map([...bundle.entries, ['project/app.json', altered]]))
          ),
          'deployments/crm/r2.tar.gz'
        )
        expect(output.valid).toBe(false)
        expect(output.errors).toContain('project/app.json does not match its sha256')
      })

      await test.step('APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-003: an invalid config inside is the validation report', async () => {
        const output = await checkArchive(
          gzipDataUri(await rebundleWithConfig(bundle.entries, { name: 'crm', tables: 'clients' })),
          'deployments/crm/r3.tar.gz'
        )
        expect(output.valid).toBe(false)
        expect(output.errors.join('\n')).toContain('tables')
      })

      await test.step('APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-004: a non-archive object is invalid, saying so', async () => {
        const notes = Buffer.from('Release notes for the April price list\n').toString('base64')
        const output = await checkArchive(
          `data:text/plain;base64,${notes}`,
          'deployments/crm/notes.txt',
          'text/plain'
        )
        expect(output.valid).toBe(false)
        expect(output.errors[0]).toMatch(/not a bundle archive/i)
        const trail = await (await request.get('/api/tables/intake_trail/records')).json()
        expect(trail.records).toHaveLength(4)
      })

      await test.step('APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-006: an archive unpacking past 256 MiB is invalid, naming the cap', async () => {
        const output = await checkArchive(
          oversizedArchiveDataUri(),
          'deployments/crm/expands.tar.gz'
        )
        expect(output.valid).toBe(false)
        expect(output.errors[0]).toContain('unpacks to more than 256 MiB')
      })

      await test.step('APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-010: an archive holding one config file in place of the whole release is invalid, naming the missing project/app.json', async () => {
        const pageFile = new TextEncoder().encode(
          'name: about\npath: /about\ncomponents:\n  - type: text\n    content: Hello\n'
        )
        const pageHash = sha256Hex(pageFile)
        const manifest = {
          ...(JSON.parse(new TextDecoder().decode(bundle.entries.get('manifest.json'))) as Record<
            string,
            unknown
          >),
          configHash: pageHash,
          entries: [
            {
              path: 'project/config/pages/about.yaml',
              sha256: pageHash,
              size: pageFile.byteLength,
            },
          ],
          only: 'config/pages/about.yaml',
        }
        const oneFile = await writeArchive(
          new Map([
            ['project/config/pages/about.yaml', pageFile],
            [
              'manifest.json',
              new TextEncoder().encode(`${JSON.stringify(manifest, undefined, 2)}\n`),
            ],
          ])
        )
        const output = await checkArchive(gzipDataUri(oneFile), 'deployments/crm/r4.tar.gz')
        expect(output.valid).toBe(false)
        expect(String(output.errors)).toContain('project/app.json')
      })

      await test.step('APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-005: a key with nothing stored fails the step, naming it', async () => {
        const response = await request.post('/api/automations/check-stored/webhook', {
          data: { objectKey: 'deployments/crm/never-uploaded.tar.gz' },
        })
        expect(response.status()).toBe(500)
        const run = await (
          await request.get(`/api/automations/runs/${(await response.json()).id}`)
        ).json()
        expect(run.error).toContain('deployments/crm/never-uploaded.tar.gz')
      })

      await test.step('APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-007: a bundle another app wrote into the shared store validates by its key', async () => {
        await storage.uploadFile(
          'deployments/crm/shared.tar.gz',
          Buffer.from(bundle.archiveBase64, 'base64'),
          'application/gzip'
        )
        const response = await request.post('/api/automations/check-stored/webhook', {
          data: { objectKey: 'deployments/crm/shared.tar.gz' },
        })
        expect(response.status()).toBe(200)
        const { output } = await response.json()
        expect(output.valid).toBe(true)
        expect(output.name).toBe('crm')
      })

      await test.step('APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-008: an uncatalogued object over 100 MiB fails by the size the store reports', async () => {
        // A third boot, on local storage, so another process can write straight into its directory
        const store = await createSharedLocalStore()
        try {
          await startServerWithSchema(bundleCheckApp, { freshDatabase: true, env: store.env })
          await createAuthenticatedAdmin()
          await store.putSparse('deployments/crm/heavy.tar.gz', 101 * 1024 * 1024)
          const response = await request.post('/api/automations/check-stored/webhook', {
            data: { objectKey: 'deployments/crm/heavy.tar.gz' },
          })
          expect(response.status()).toBe(500)
          const run = await (
            await request.get(`/api/automations/runs/${(await response.json()).id}`)
          ).json()
          expect(run.error).toContain('"deployments/crm/heavy.tar.gz" is larger than 100 MiB')
        } finally {
          await store.cleanup()
        }
      })

      await test.step('APP-AUTOMATION-ACTION-SOVRIUM-REGRESSION-2: a member checks bundles by hand and reaches only what the control plane stored — APP-AUTOMATION-ACTION-SOVRIUM-VALIDATE-BUNDLE-009: A run someone started by hand checks no file a table field stores, by key, and fails with Resource not found as for a key nothing holds, while a bundle the control plane stored is still checked', async () => {
        await expectStarterBundleCheckGated({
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
