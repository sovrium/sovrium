/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes } from 'node:crypto'
import { createServer, request as forwardRequest } from 'node:http'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

/**
 * A stub Sovrium Cloud for the `sovrium login`, `sovrium deploy`,
 * `sovrium preview` and `sovrium env` specs.
 *
 * It is an ORDINARY Sovrium app, booted by the spec with
 * `startServerWithSchema`, and it plays a hosting cloud's deploy intake:
 * everything the CLI talks to is a primitive the engine already ships.
 *
 * - **Sign-in**: `auth.apiKeys` + `auth.deviceAuthorization` — the device flow
 *   `sovrium login` drives, redeemed at `POST /api/auth/device/api-key`.
 * - **Apps**: the `apps` table, one row per hosted app, owned by the account
 *   that created it (`created_by`). An app is created only through the
 *   `new-app` form (`POST /api/forms/new-app/submissions`, `{ name, slug }`),
 *   which `sovrium deploy` calls with the caller's API key; the `app-provision`
 *   automation then gives the new row its address and marks it placed, which
 *   is what the CLI reads to say whether the app can go live.
 * - **The address lookup**: the `app-address` automation — a session webhook,
 *   `POST /api/automations/app-address/webhook` `{ slug }`. It reads every
 *   account's apps (an automation's record read is not row-scoped), so it can
 *   answer `yours` (200: the app, whether it is placed, and its variables by
 *   name and kind — `envNames`, `env`), `free` (200), `address-taken` (409) or
 *   `invalid-address` (422: not 3 to 28 characters, or a reserved name).
 *   Shapes: `src/domain/models/api/automations/cloud/app-address.ts`. The stub also
 *   sends the app's `id` and `liveDeployment`, which are not in that contract.
 * - **Step 1, the archive**: the `deployments` bucket. `sovrium deploy` uploads
 *   the bundle with `POST /api/buckets/deployments/files` under its API key, so
 *   the object is attributed to the user and `maxFileSize` caps it before the
 *   upload is stored. Only `application/gzip` is admitted.
 * - **Step 2, the intake**: the `deploy` automation — a webhook with
 *   `auth: { type: session }`, called at `POST /api/automations/deploy/webhook`
 *   with the same key. Its body is small (`app`, `objectKey`, `sha256`,
 *   `configHash`, `engineVersion`, and `manifest` — the exact text of the
 *   archive's `manifest.json`); a bundle never travels in it.
 *   - The `Idempotency-Key` header is matched against the `deployments` table
 *     first: a key already recorded answers the EXISTING deployment with
 *     `replayed: true` (200) and records nothing.
 *   - An app that is not one of the caller's answers 404 `unknown-app` — the
 *     CLI prints its own wording, naming the cloud.
 *   - A manifest whose `requiredEnv` names a variable the app does not have
 *     (the platform's names aside) answers 422 `missing-env` with the missing
 *     `names`, sorted, and records nothing. A manifest without the list is
 *     not checked.
 *   - A well-formed request records a `queued` deployment as the calling user
 *     (`runAs: triggering-user`) and answers `{ deploymentId, status, url,
 *     replayed: false, placement }` (201) — `placement` is `placed`, or
 *     `waiting` with a `hint` when the app has no place yet. `url` is the
 *     app's own address, from its row.
 *   - Anything else answers 422 and records nothing.
 * - **A preview**: the `preview` automation, the same session webhook at
 *   `POST /api/automations/preview/webhook` with the same body, headers and
 *   checks, after the same upload. It records a row of `kind: 'preview'`
 *   whose `url` and `preview_url` are the app's share address (the apps
 *   table's `preview_url`) and whose `expires_at` is
 *   {@link PREVIEW_LIFETIME_DAYS} days away, and every answer (201, and 200
 *   for a replay) adds `kind`, `previewUrl` and `expiresAt`. Only a preview
 *   row replays a preview's key. `previewIntake: false` stands for a cloud
 *   released before previews, which answers the route 404.
 * - **Promotion**: `deployment-promote` (`{ app, deploymentId }`) records a
 *   release of the bundle one of the app's previews runs, no upload — see
 *   `DEPLOYMENT_PROMOTE` for its answers. `promoteIntake: false` stands for a
 *   cloud released before it.
 * - **Progress**: the `deployments` table, read with an ordinary
 *   `GET /api/tables/deployments/records/<id>`. A deployment's id is its
 *   revision: the CLI prints it as `revision <id>`. Its
 *   `status` goes through `validating → applying → waking-up → live` (or `failed`
 *   with a `report`), and the TEST moves it by writing the row.
 * - **The app's variables**: the `app_env` table, written only through the
 *   `app-env` session webhook keyed by the app id (`?app=<id>`, 404 for an app
 *   that is not the caller's): a batch `{ vars, overwrite? }` or a removal
 *   `{ unset }`, each answered with one result per name. Listing is the
 *   lookup's `env`. Shapes: `src/domain/models/api/automations/cloud/app-env.ts`.
 * - **Redeploy**: `deployment-rollback` (`{ deploymentId }`) records a new
 *   deployment of an earlier one's bundle.
 * - **Seeding a hosted app**: the `seed` session webhook,
 *   `POST /api/automations/seed/webhook` `{ app, mode, tables?, today?,
 *   dryRun?, confirm? }`, which `sovrium seed --app <slug>` and
 *   `sovrium deploy --seed` call. It answers 404 `unknown-app` for an app that
 *   is not the caller's, 422 `invalid-seed-request` for a body that is not a
 *   seed request, 409 `no-live-deployment` when no deployment of the app is
 *   `live`, 422 `no-seed` when the live deployment's manifest lists no
 *   `seed/` entry, 422 `confirmation-required` for a `replace` whose `confirm`
 *   is not the app's address, and otherwise records a `queued` row in
 *   `seed_runs` as the calling user and answers 201 `{ seedRunId, status,
 *   deploymentId }`. The CLI then reads `GET /api/tables/seed_runs/records/<id>`.
 *   A run goes to `running`, then `done` with the `report` (and, for
 *   `replace`, the `backup_key` of the backup taken first) or `failed` with an
 *   `error`, and the TEST moves it by writing the row ({@link setSeedRun}). Shapes: `src/domain/models/api/automations/cloud/seed-run.ts`.
 *   `seedIntake: false` stands for a cloud released before it.
 *
 * Status values are the `deploymentStatusValues` of the deploy wire contract
 * (`src/domain/models/api/automations/automations.ts`), plus one no engine
 * knows (`paused-for-review`) standing for a status a newer cloud adds; the
 * table's field names are the deployment record fields that contract
 * documents. A retry is written on the row the CLI follows: `attempt` counts
 * from 1, and `previous_attempt` holds `{ status, error }` of the attempt
 * before.
 *
 * The app's public address: Sovrium Cloud serves an app at
 * `https://<slug>.cloud.sovrium.com`, and `sovrium deploy` ends only once
 * `GET <url>/api/health` answers 200. A spec cannot reach that address, so an
 * app's `url` points at a local server instead — the stub cloud itself, which
 * answers its own `/api/health`, or {@link startPublicUrlStub} when the spec
 * decides when the address starts answering.
 */

/** The table the intake writes and the CLI polls. */
export const DEPLOYMENTS_TABLE = {
  id: 1,
  name: 'deployments',
  fields: [
    { id: 2, name: 'app', type: 'single-line-text', required: true },
    {
      id: 3,
      name: 'status',
      type: 'single-select',
      required: true,
      options: [
        'queued',
        'validating',
        'applying',
        'waking-up',
        'retrying',
        'live',
        'failed',
        'replaced',
        'paused-for-review',
      ],
    },
    { id: 4, name: 'url', type: 'single-line-text' },
    { id: 5, name: 'object_key', type: 'single-line-text', required: true },
    { id: 6, name: 'sha256', type: 'single-line-text', required: true },
    { id: 7, name: 'config_hash', type: 'single-line-text', required: true },
    { id: 8, name: 'engine_version', type: 'single-line-text', required: true },
    { id: 9, name: 'idempotency_key', type: 'single-line-text', required: true },
    { id: 10, name: 'report', type: 'long-text' },
    { id: 11, name: 'created_by', type: 'created-by' },
    { id: 12, name: 'manifest', type: 'long-text', required: true },
    { id: 13, name: 'attempt', type: 'integer' },
    { id: 14, name: 'previous_attempt', type: 'json' },
    { id: 15, name: 'rollback_of', type: 'single-line-text' },
    // A release goes live at the app's address; a preview at its share address.
    {
      id: 16,
      name: 'kind',
      type: 'single-select',
      options: ['release', 'preview'],
      default: 'release',
    },
    // A preview's share address, as the cloud computed it; empty for a release.
    { id: 17, name: 'preview_url', type: 'single-line-text' },
    // When a preview stops answering (ISO 8601); empty for a release.
    { id: 18, name: 'expires_at', type: 'single-line-text' },
    // The preview a release was promoted from; empty otherwise.
    { id: 19, name: 'promoted_from', type: 'single-line-text' },
    // The git branch a branch preview is named after; empty otherwise.
    { id: 20, name: 'branch', type: 'single-line-text' },
    // 'yes' when the branch preview asked for its database to be seeded.
    { id: 21, name: 'seed', type: 'single-line-text' },
  ],
} as const

/** One row per hosted app, owned by the account that created it. */
export const APPS_TABLE = {
  id: 2,
  name: 'apps',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text', required: true },
    { id: 2, name: 'slug', type: 'single-line-text', required: true, unique: true },
    { id: 3, name: 'url', type: 'single-line-text' },
    { id: 4, name: 'state', type: 'single-line-text' },
    // Where the app is placed; empty until it is placed.
    { id: 5, name: 'node', type: 'single-line-text' },
    // The deployment the app runs.
    { id: 6, name: 'live_deployment', type: 'single-line-text' },
    { id: 7, name: 'created_by', type: 'created-by' },
    // Where the app's preview answers; a spec points it at a local server.
    { id: 8, name: 'preview_url', type: 'single-line-text' },
  ],
} as const

/**
 * An app's own variables. `value` holds a plain value, `secret_value` a
 * secret one; the CLI never reads either back. `app_id` is the app's row id.
 */
export const APP_ENV_TABLE = {
  id: 3,
  name: 'app_env',
  fields: [
    { id: 1, name: 'name', type: 'single-line-text', required: true },
    { id: 2, name: 'app_id', type: 'single-line-text', required: true },
    { id: 3, name: 'value', type: 'long-text' },
    { id: 4, name: 'secret_value', type: 'long-text' },
    { id: 5, name: 'secret', type: 'checkbox', default: false },
  ],
} as const

/**
 * One row per seed run of a hosted app — what `sovrium seed --app` follows.
 * `deployment` is the live deployment whose `seed/` folder the run loads;
 * `tables` and `report` are JSON; `backup_key` is where the backup a
 * `replace` starts with was stored.
 */
export const SEED_RUNS_TABLE = {
  id: 4,
  name: 'seed_runs',
  fields: [
    { id: 1, name: 'app', type: 'single-line-text', required: true },
    { id: 2, name: 'deployment', type: 'single-line-text' },
    {
      id: 3,
      name: 'mode',
      type: 'single-select',
      required: true,
      options: ['if-empty', 'upsert', 'replace'],
    },
    { id: 4, name: 'tables', type: 'json' },
    { id: 5, name: 'today', type: 'single-line-text' },
    { id: 6, name: 'dry_run', type: 'checkbox', default: false },
    {
      id: 7,
      name: 'status',
      type: 'single-select',
      required: true,
      options: ['queued', 'running', 'done', 'failed'],
    },
    { id: 8, name: 'report', type: 'json' },
    { id: 9, name: 'error', type: 'long-text' },
    { id: 10, name: 'backup_key', type: 'single-line-text' },
    { id: 11, name: 'created_by', type: 'created-by' },
  ],
} as const

const SHA256_HEX = '^[0-9a-f]{64}$'

/** An app address the cloud accepts: 3 to 28 characters, no hyphen at either end. */
const ADDRESS = '^[a-z0-9][a-z0-9-]{1,26}[a-z0-9]$'

/**
 * A git branch name the cloud accepts, as `branchNameSchema` writes it: 1 to 100 of
 * `[A-Za-z0-9._/-]`, not starting with `-` or `/`, and never holding `..`. The automation
 * pattern matcher reads no look-around, so the `..` ban is its own `notContains` condition
 * (`BRANCH_CONDITIONS`) and the first-character rule is a class of its own.
 */
const BRANCH_NAME = '^[A-Za-z0-9._][A-Za-z0-9._/-]{0,99}$'

const BRANCH_CONDITIONS = [
  { field: '{{trigger.data.body.branch}}', operator: 'matches', value: BRANCH_NAME },
  { field: '{{trigger.data.body.branch}}', operator: 'notContains', value: '..' },
] as const

/** What the intake says for an app that is not the caller's. */
export const cloudUnknownAppMessage = (slug: string): string =>
  `No app ${slug} on your account. Run 'sovrium deploy' to create it, or create it at /apps.`

/** The addresses the cloud keeps for itself. */
export const RESERVED_ADDRESSES = [
  'www',
  'api',
  'admin',
  'cloud',
  'app',
  'apps',
  'status',
  'docs',
  'mail',
] as const

/** Variable names the cloud writes itself, and so refuses from an owner. */
const RESERVED_ENV =
  '^(SOVRIUM_.*|PORT|HOSTNAME|BASE_URL|NODE_ENV|AUTH_SECRET|AUTH_ADMIN_.*|SENTRY_.*|OTEL_.*|DATABASE_URL|DATABASE_POOL_MAX|STORAGE_.*)$'

const WELL_FORMED = [
  { field: '{{trigger.data.body.app}}', operator: 'matches', value: ADDRESS },
  { field: '{{trigger.data.body.objectKey}}', operator: 'isNotEmpty' },
  { field: '{{trigger.data.body.manifest}}', operator: 'isNotEmpty' },
  { field: '{{trigger.data.body.sha256}}', operator: 'matches', value: SHA256_HEX },
  { field: '{{trigger.data.body.configHash}}', operator: 'matches', value: SHA256_HEX },
  {
    field: '{{trigger.data.body.engineVersion}}',
    operator: 'matches',
    value: '^\\d+\\.\\d+\\.\\d+',
  },
  { field: '{{trigger.data.headers.idempotency-key}}', operator: 'matches', value: SHA256_HEX },
] as const

const respond = (name: string, status: number, body: Readonly<Record<string, unknown>>) =>
  ({ name, type: 'webhook', operator: 'response', props: { status, body } }) as const

const sessionWebhook = {
  type: 'webhook',
  method: 'POST',
  auth: { type: 'session' },
  respondImmediately: false,
} as const

/** A code step's source, one line per entry. */
const source = (...lines: readonly string[]): string => lines.join('\n')

/** The caller's app named by `slugTemplate`, or nothing. */
const ownAppBySlug = (name: string, slugTemplate: string) =>
  ({
    name,
    type: 'record',
    operator: 'list',
    props: {
      table: 'apps',
      filter: {
        logic: 'and',
        conditions: [
          { field: 'slug', operator: 'equals', value: slugTemplate },
          { field: 'created_by', operator: 'equals', value: '{{trigger.user.id}}' },
        ],
      },
      limit: 1,
    },
  }) as const

/** Every variable set on the app whose id `idTemplate` renders. */
const varsOfApp = (name: string, idTemplate: string) =>
  ({
    name,
    type: 'record',
    operator: 'list',
    props: {
      table: 'app_env',
      filter: { conditions: [{ field: 'app_id', operator: 'equals', value: idTemplate }] },
      limit: 1000,
    },
  }) as const

/**
 * Compare the variables a manifest requires with the app's own, by name, the
 * platform's aside — never a value. A manifest without the list is not
 * checked. `manifestTemplate` names the manifest: the request's for an
 * intake, the preview's for a promotion.
 */
const envCheckOf = (name: string, manifestTemplate: string) =>
  ({
    name,
    type: 'code',
    operator: 'runTypescript',
    props: {
      inputData: {
        manifest: manifestTemplate,
        rows: '{{appVariables.records}}',
        app: '{{findApp.record.id}}',
      },
      code: source(
        'async function execute(context: CodeContext) {',
        "  const raw = context.inputData['manifest']",
        '  let manifest: unknown = raw',
        "  if (typeof raw === 'string') {",
        '    try { manifest = JSON.parse(raw) } catch { manifest = {} }',
        '  }',
        "  const declared = typeof manifest === 'object' && manifest !== null ? (manifest as Record<string, unknown>)['requiredEnv'] : undefined",
        '  const listed = Array.isArray(declared) ? declared.map(String) : []',
        `  const platform = new RegExp(${JSON.stringify(RESERVED_ENV)})`,
        "  const rows = Array.isArray(context.inputData['rows']) ? (context.inputData['rows'] as Array<Record<string, unknown>>) : []",
        "  const have = new Set(rows.map((row) => String(row['name'])))",
        "  const missing = [...new Set(listed.filter((name) => name !== '' && !platform.test(name) && !have.has(name)))].sort()",
        "  const app = String(context.inputData['app'] ?? '')",
        '  return {',
        '    missing,',
        '    count: missing.length,',
        "    message: missing.length === 0 ? '' : 'This app needs ' + missing.join(', ') + ' and has no value for ' + (missing.length === 1 ? 'it' : 'them') + '. Set them at /apps/' + app + '?tab=env, then deploy again.',",
        '  }',
        '}'
      ),
    },
  }) as const

/** How long a preview answers after its last build, in days. */
export const PREVIEW_LIFETIME_DAYS = 7

/**
 * What a deployment is: `release` goes live at the app's address, `preview` at
 * its share address. `branch-preview` is a preview named after a git branch,
 * recorded as a `preview` row carrying its `branch`.
 */
type DeploymentKind = 'release' | 'preview' | 'branch-preview'

/** The answer of a placed or waiting deployment, before its kind's own keys. */
const placementAnswers = (
  created: string,
  extra: Readonly<Record<string, unknown>>,
  options: { readonly platformSso: boolean; readonly url: string }
) =>
  ({
    name: 'answerByPlacement',
    type: 'path',
    operator: 'branch',
    props: {
      mode: 'first-match',
      paths: [
        {
          name: 'waiting',
          condition: {
            conditions: [{ field: '{{findApp.record.node}}', operator: 'isEmpty' }],
          },
          actions: [
            respond('answerWaiting', 201, {
              deploymentId: created,
              status: 'queued',
              url: options.url,
              replayed: false,
              placement: 'waiting',
              hint: 'This app is not on a machine yet: none had room when it was created. The deployment is kept and starts once the operator places the app.',
              ...extra,
            }),
          ],
        },
        {
          name: 'placed',
          actions: [
            respond('answerCreated', 201, {
              deploymentId: created,
              status: 'queued',
              url: options.url,
              replayed: false,
              placement: 'placed',
              ...(options.platformSso
                ? { adminUrl: '{{findApp.record.url}}/_admin', platformSso: true }
                : {}),
              ...extra,
            }),
          ],
        },
      ],
    },
  }) as const

/**
 * A bundle intake: replay a known Idempotency-Key, refuse an app that is not
 * the caller's or lacks a required variable, record a well-formed request,
 * refuse the rest.
 *
 * - `release` is the `deploy` door. With `platformSso`, a placed deployment's
 *   answer also names the app's console and says its admins sign in with
 *   their Sovrium Cloud account, as a cloud that registered the app as a
 *   sign-in client does.
 * - `preview` is the `preview` door: the same checks, a row of kind
 *   `preview` whose address is the app's share address (`preview_url`, which
 *   the cloud computes) and which answers for {@link PREVIEW_LIFETIME_DAYS}
 *   days, and every answer adds `kind`, `previewUrl` and `expiresAt`. A key is
 *   replayed only by a preview, so a preview and a deploy of one bundle are
 *   two rows even if their keys met.
 */
const intake = (kind: DeploymentKind, options: { readonly platformSso: boolean }) => {
  const branch = kind === 'branch-preview'
  const preview = kind !== 'release'
  const url = preview ? '{{findApp.record.preview_url}}' : '{{findApp.record.url}}'
  const previewAnswer = (previewUrl: string, expiresAt: string, branchName: string) =>
    preview
      ? { kind: 'preview', previewUrl, expiresAt, ...(branch ? { branch: branchName } : {}) }
      : {}
  return {
    name: branch ? 'branch-preview' : preview ? 'preview' : 'deploy',
    trigger: sessionWebhook,
    actions: [
      {
        name: 'findExisting',
        type: 'record',
        operator: 'list',
        props: {
          table: 'deployments',
          filter: {
            logic: 'and',
            conditions: [
              {
                field: 'idempotency_key',
                operator: 'equals',
                value: '{{trigger.data.headers.idempotency-key}}',
              },
              ...(preview ? [{ field: 'kind', operator: 'equals', value: 'preview' }] : []),
            ],
          },
          limit: 1,
        },
      },
      ownAppBySlug('findApp', '{{trigger.data.body.app}}'),
      varsOfApp('appVariables', '{{findApp.record.id}}'),
      envCheckOf('envCheck', '{{trigger.data.body.manifest}}'),
      ...(preview
        ? [
            {
              name: 'previewTerms',
              type: 'code',
              operator: 'runTypescript',
              props: {
                inputData: {},
                ...(branch ? { inputData: { seed: '{{trigger.data.body.seed}}' } } : {}),
                code: source(
                  'async function execute(context: CodeContext) {',
                  "  const seed = context.inputData['seed'] === true || context.inputData['seed'] === 'true' ? 'yes' : 'no'",
                  `  return { seed, expiresAt: new Date(Date.now() + ${PREVIEW_LIFETIME_DAYS} * 24 * 60 * 60 * 1000).toISOString() }`,
                  '}'
                ),
              },
            } as const,
          ]
        : []),
      {
        name: 'route',
        type: 'path',
        operator: 'branch',
        props: {
          mode: 'first-match',
          paths: [
            {
              name: 'replay',
              condition: {
                conditions: [{ field: '{{findExisting.records}}', operator: 'isNotEmpty' }],
              },
              actions: [
                respond('answerReplay', 200, {
                  deploymentId: '{{findExisting.record.id}}',
                  status: '{{findExisting.record.status}}',
                  url: '{{findExisting.record.url}}',
                  replayed: true,
                  ...previewAnswer(
                    '{{findExisting.record.preview_url}}',
                    '{{findExisting.record.expires_at}}',
                    '{{findExisting.record.branch}}'
                  ),
                }),
              ],
            },
            {
              name: 'unknownApp',
              condition: {
                logic: 'and',
                conditions: [...WELL_FORMED, { field: '{{findApp.records}}', operator: 'isEmpty' }],
              },
              actions: [
                respond('answerUnknownApp', 404, {
                  error: 'unknown-app',
                  message: cloudUnknownAppMessage('{{trigger.data.body.app}}'),
                }),
              ],
            },
            {
              name: 'missingEnv',
              condition: {
                logic: 'and',
                conditions: [
                  ...WELL_FORMED,
                  { field: '{{envCheck.count}}', operator: 'greaterThan', value: 0 },
                ],
              },
              actions: [
                respond('answerMissingEnv', 422, {
                  error: 'missing-env',
                  names: '{{envCheck.missing}}',
                  message: '{{envCheck.message}}',
                }),
              ],
            },
            {
              name: 'record',
              condition: {
                logic: 'and',
                conditions: [...WELL_FORMED, ...(branch ? BRANCH_CONDITIONS : [])],
              },
              actions: [
                {
                  name: 'createDeployment',
                  type: 'record',
                  operator: 'create',
                  props: {
                    table: 'deployments',
                    data: {
                      app: '{{trigger.data.body.app}}',
                      kind: preview ? 'preview' : 'release',
                      status: 'queued',
                      url,
                      object_key: '{{trigger.data.body.objectKey}}',
                      sha256: '{{trigger.data.body.sha256}}',
                      config_hash: '{{trigger.data.body.configHash}}',
                      engine_version: '{{trigger.data.body.engineVersion}}',
                      idempotency_key: '{{trigger.data.headers.idempotency-key}}',
                      manifest: '{{trigger.data.body.manifest}}',
                      ...(preview
                        ? {
                            preview_url: '{{findApp.record.preview_url}}',
                            expires_at: '{{previewTerms.expiresAt}}',
                          }
                        : {}),
                      ...(branch
                        ? { branch: '{{trigger.data.body.branch}}', seed: '{{previewTerms.seed}}' }
                        : {}),
                    },
                    runAs: 'triggering-user',
                  },
                },
                placementAnswers(
                  '{{createDeployment.result.id}}',
                  previewAnswer(
                    '{{findApp.record.preview_url}}',
                    '{{previewTerms.expiresAt}}',
                    '{{trigger.data.body.branch}}'
                  ),
                  { platformSso: !preview && options.platformSso, url }
                ),
              ],
            },
            {
              name: 'refuse',
              actions: [
                respond('answerRefused', 422, {
                  error: 'invalid-deploy-request',
                  message:
                    'A deploy request needs app, objectKey, sha256, configHash, engineVersion, manifest and an Idempotency-Key header.',
                }),
              ],
            },
          ],
        },
      },
    ],
  } as const
}

/**
 * The address lookup: the caller's own app first
 * (so an address older than the rule still resolves for its owner), then
 * an address the cloud does not accept, then one another account holds, then
 * free.
 *
 * The contract's answer is `app: { slug, url, state, placed }`. This stub also
 * sends the app's `id` and `liveDeployment`, which `sovrium env` needs to name
 * the app to its variables webhook and to redeploy it.
 */
const appAddressLookup = (options: { readonly reportEnvNames: boolean }) =>
  ({
    name: 'app-address',
    trigger: { ...sessionWebhook, rateLimit: { maxRequests: 30, windowSeconds: 60 } },
    actions: [
      ownAppBySlug('mine', '{{trigger.data.body.slug}}'),
      {
        name: 'anyone',
        type: 'record',
        operator: 'list',
        props: {
          table: 'apps',
          filter: {
            conditions: [
              { field: 'slug', operator: 'equals', value: '{{trigger.data.body.slug}}' },
            ],
          },
          limit: 1,
        },
      },
      varsOfApp('variables', '{{mine.record.id}}'),
      {
        name: 'judge',
        type: 'code',
        operator: 'runTypescript',
        props: {
          inputData: {
            slug: '{{trigger.data.body.slug}}',
            mine: '{{mine.records}}',
            rows: '{{variables.records}}',
          },
          code: source(
            'async function execute(context: CodeContext) {',
            "  const slug = context.inputData['slug']",
            "  const text = typeof slug === 'string' ? slug : String(slug ?? '')",
            `  const reserved: string[] = ${JSON.stringify(RESERVED_ADDRESSES)}`,
            `  const reason = !new RegExp(${JSON.stringify(ADDRESS)}).test(text)`,
            "    ? 'An app address is 3 to 28 lowercase letters, digits and hyphens, with no hyphen at either end.'",
            '    : reserved.includes(text)',
            "      ? 'The address ' + text + ' is reserved. Choose another one.'",
            "      : ''",
            "  const mine = Array.isArray(context.inputData['mine']) ? (context.inputData['mine'] as Array<Record<string, unknown>>) : []",
            '  const app = mine[0] ?? {}',
            "  const rows = Array.isArray(context.inputData['rows']) ? (context.inputData['rows'] as Array<Record<string, unknown>>) : []",
            '  const byName = new Map<string, string>()',
            "  for (const row of rows) byName.set(String(row['name']), row['secret'] === true || row['secret'] === 1 ? 'secret' : 'plain')",
            '  const envNames = [...byName.keys()].sort()',
            "  const node = app['node']",
            "  const live = app['live_deployment']",
            '  return {',
            "    valid: reason === '',",
            '    reason,',
            '    app: {',
            "      id: String(app['id'] ?? ''),",
            "      slug: String(app['slug'] ?? ''),",
            "      url: String(app['url'] ?? ''),",
            "      state: app['state'] ?? null,",
            "      placed: node !== null && node !== undefined && node !== '',",
            "      ...(live === null || live === undefined || live === '' ? {} : { liveDeployment: String(live) }),",
            '    },',
            '    envNames,',
            '    env: envNames.map((name) => ({ name, kind: byName.get(name) })),',
            '  }',
            '}'
          ),
        },
      },
      {
        name: 'route',
        type: 'path',
        operator: 'branch',
        props: {
          mode: 'first-match',
          paths: [
            {
              name: 'yours',
              condition: { conditions: [{ field: '{{mine.records}}', operator: 'isNotEmpty' }] },
              actions: [
                respond('answerYours', 200, {
                  status: 'yours',
                  app: '{{judge.app}}',
                  ...(options.reportEnvNames
                    ? { envNames: '{{judge.envNames}}', env: '{{judge.env}}' }
                    : {}),
                }),
              ],
            },
            {
              name: 'invalid',
              condition: {
                conditions: [{ field: '{{judge.valid}}', operator: 'notEquals', value: true }],
              },
              actions: [
                respond('answerInvalid', 422, {
                  error: 'invalid-address',
                  message: '{{judge.reason}}',
                }),
              ],
            },
            {
              name: 'taken',
              condition: { conditions: [{ field: '{{anyone.records}}', operator: 'isNotEmpty' }] },
              actions: [
                respond('answerTaken', 409, {
                  error: 'address-taken',
                  message:
                    'The address {{trigger.data.body.slug}} belongs to another account. Choose another one with --app.',
                }),
              ],
            },
            {
              name: 'free',
              actions: [
                respond('answerFree', 200, { status: 'free', slug: '{{trigger.data.body.slug}}' }),
              ],
            },
          ],
        },
      },
    ],
  }) as const

/**
 * Give a new app its address and mark it placed. `placeNewApps: false` stands
 * for a cloud with no room to take it yet.
 */
const appProvision = (options: {
  readonly publicUrl?: string
  readonly previewUrl?: string
  readonly placeNewApps: boolean
}) =>
  ({
    name: 'app-provision',
    trigger: { type: 'record', table: 'apps', events: ['create'] },
    actions: [
      {
        name: 'provision',
        type: 'record',
        operator: 'update',
        props: {
          table: 'apps',
          filter: {
            conditions: [{ field: 'id', operator: 'equals', value: '{{trigger.data.record.id}}' }],
          },
          data: {
            url: options.publicUrl ?? 'https://{{trigger.data.record.slug}}.cloud.sovrium.com',
            preview_url:
              options.previewUrl ??
              options.publicUrl ??
              'https://preview-{{trigger.data.record.slug}}.cloud.sovrium.com',
            state: 'no-deploy',
            ...(options.placeNewApps ? { node: 'fleet-01' } : {}),
          },
        },
      },
    ],
  }) as const

/** The one creation path: a name and an address, members only. */
const NEW_APP_FORM = {
  id: 1,
  name: 'new-app',
  title: 'New app',
  access: { require: ['member', 'admin'] },
  submitTo: { table: 'apps' },
  fields: [
    { kind: 'table-field', column: 'name', required: true },
    { kind: 'table-field', column: 'slug', required: true },
  ],
} as const

/**
 * `app-env?app=<id>`: a batch (`{ vars, overwrite? }`) or a removal
 * (`{ unset }`) on one of the caller's apps, answered `{ results }` with one
 * verdict per name: a variable is secret unless
 * `secret: false`; add-only unless `overwrite: true`; refused for a reserved
 * or malformed name, an empty value, a value the env file cannot carry
 * unchanged, or a name sent twice.
 */
const APP_ENV = {
  name: 'app-env',
  trigger: { ...sessionWebhook, rateLimit: { maxRequests: 30, windowSeconds: 60 } },
  actions: [
    {
      name: 'ownApp',
      type: 'record',
      operator: 'list',
      props: {
        table: 'apps',
        filter: {
          logic: 'and',
          conditions: [
            { field: 'id', operator: 'equals', value: '{{trigger.data.query.app}}' },
            { field: 'created_by', operator: 'equals', value: '{{trigger.user.id}}' },
          ],
        },
        limit: 1,
      },
    },
    varsOfApp('existingVars', '{{ownApp.record.id}}'),
    {
      name: 'plan',
      type: 'code',
      operator: 'runTypescript',
      props: {
        inputData: {
          appId: '{{ownApp.record.id}}',
          body: '{{trigger.data.body}}',
          rows: '{{existingVars.records}}',
        },
        code: source(
          'async function execute(context: CodeContext) {',
          "  const appId = context.inputData['appId']",
          "  if (appId === null || appId === undefined || appId === '') return { results: [] }",
          "  const body = (context.inputData['body'] ?? {}) as Record<string, unknown>",
          "  const rows = Array.isArray(context.inputData['rows']) ? (context.inputData['rows'] as Array<Record<string, unknown>>) : []",
          '  const existing = new Map<string, string>()',
          "  for (const row of rows) existing.set(String(row['name']), String(row['id']))",
          '  const results: Array<Record<string, string>> = []',
          "  if (Array.isArray(body['unset'])) {",
          "    for (const name of [...new Set(body['unset'].map(String))]) {",
          '      const id = existing.get(name)',
          "      if (id === undefined) { results.push({ name, result: 'absent' }); continue }",
          "      await context.actions.record.delete({ table: 'app_env', filter: { conditions: [{ field: 'id', operator: 'equals', value: id }] } })",
          "      results.push({ name, result: 'removed' })",
          '    }',
          '    return { results }',
          '  }',
          "  const overwrite = body['overwrite'] === true",
          "  const vars = Array.isArray(body['vars']) ? (body['vars'] as Array<Record<string, unknown>>) : []",
          `  const reserved = new RegExp(${JSON.stringify(RESERVED_ENV)})`,
          '  const seen = new Set<string>()',
          '  for (const entry of vars) {',
          "    const name = typeof entry['name'] === 'string' ? entry['name'] : ''",
          "    const value = entry['value'] === null || entry['value'] === undefined ? '' : String(entry['value'])",
          "    const secret = entry['secret'] !== false",
          "    const refuse = (reason: string) => results.push({ name, result: 'refused', reason })",
          "    if (seen.has(name)) { refuse('duplicate'); continue }",
          '    seen.add(name)',
          "    if (reserved.test(name)) { refuse('reserved-name'); continue }",
          "    if (!/^[A-Z][A-Z0-9_]*$/.test(name)) { refuse('invalid-name'); continue }",
          "    if (value === '') { refuse('empty-value'); continue }",
          "    if (/[\\r\\n]|\\\\|^['\"]|^\\s|\\s$/.test(value)) { refuse('invalid-value'); continue }",
          '    const id = existing.get(name)',
          "    if (id !== undefined && !overwrite) { results.push({ name, result: 'unchanged' }); continue }",
          "    const data = { name, app_id: String(appId), secret, value: secret ? '' : value, secret_value: secret ? value : '' }",
          '    if (id === undefined) {',
          "      await context.actions.record.create({ table: 'app_env', data })",
          "      results.push({ name, result: 'added' })",
          '    } else {',
          "      await context.actions.record.update({ table: 'app_env', id, data })",
          "      results.push({ name, result: 'replaced' })",
          '    }',
          '  }',
          '  return { results }',
          '}'
        ),
      },
    },
    {
      name: 'route',
      type: 'path',
      operator: 'branch',
      props: {
        mode: 'first-match',
        paths: [
          {
            name: 'unknownApp',
            condition: { conditions: [{ field: '{{ownApp.records}}', operator: 'isEmpty' }] },
            actions: [respond('answerUnknownApp', 404, { error: 'unknown-app' })],
          },
          {
            name: 'answered',
            actions: [respond('answerResults', 200, { results: '{{plan.results}}' })],
          },
        ],
      },
    },
  ],
} as const

/** `deployment-rollback`: a new deployment of an earlier one's bundle, no upload. */
const DEPLOYMENT_ROLLBACK = {
  name: 'deployment-rollback',
  trigger: sessionWebhook,
  actions: [
    {
      name: 'source',
      type: 'record',
      operator: 'list',
      props: {
        table: 'deployments',
        filter: {
          conditions: [
            { field: 'id', operator: 'equals', value: '{{trigger.data.body.deploymentId}}' },
          ],
        },
        limit: 1,
      },
    },
    {
      name: 'ownedApp',
      type: 'record',
      operator: 'list',
      props: {
        table: 'apps',
        filter: {
          logic: 'and',
          conditions: [
            { field: 'slug', operator: 'equals', value: '{{source.record.app}}' },
            { field: 'created_by', operator: 'equals', value: '{{trigger.user.id}}' },
          ],
        },
        limit: 1,
      },
    },
    {
      name: 'route',
      type: 'path',
      operator: 'branch',
      props: {
        mode: 'first-match',
        paths: [
          {
            name: 'refuse',
            condition: {
              logic: 'or',
              conditions: [
                { field: '{{source.records}}', operator: 'isEmpty' },
                { field: '{{ownedApp.records}}', operator: 'isEmpty' },
              ],
            },
            actions: [respond('answerNotFound', 404, { error: 'not-found' })],
          },
          {
            name: 'redeploy',
            actions: [
              {
                name: 'createRollback',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'deployments',
                  data: {
                    app: '{{source.record.app}}',
                    status: 'queued',
                    url: '{{source.record.url}}',
                    object_key: '{{source.record.object_key}}',
                    sha256: '{{source.record.sha256}}',
                    config_hash: '{{source.record.config_hash}}',
                    engine_version: '{{source.record.engine_version}}',
                    idempotency_key:
                      'rollback-{{source.record.id}}-{{trigger.data.body.deploymentId}}',
                    rollback_of: '{{source.record.id}}',
                    manifest: '{{source.record.manifest}}',
                  },
                  runAs: 'triggering-user',
                },
              },
              respond('answerQueued', 201, {
                deploymentId: '{{createRollback.result.id}}',
                status: 'queued',
                rollbackOf: '{{source.record.id}}',
              }),
            ],
          },
        ],
      },
    },
  ],
} as const

/** The answer when no preview of the app has that id. */
export const unknownPreviewMessage = (id: string, slug: string): string =>
  `No preview ${id} of ${slug}. Run 'sovrium preview' to make one.`

/**
 * `deployment-promote` (`{ app, deploymentId }`): a release of the bundle one
 * of the app's previews runs, no upload — what `sovrium deploy --from-preview
 * <id>` asks. It answers 404 `unknown-app` for an app that is not the
 * caller's, 409 `no-live-preview` when no id is given (the CLI always sends
 * one; another client may not), 404 `unknown-preview` when no preview of the
 * app has that id, 200 with the release already made from it (`replayed`)
 * when one that did not fail exists, 409 `preview-not-live` with the
 * preview's status unless it is `live` or `replaced`, 422 `missing-env` when
 * the preview's manifest requires a variable the app lacks, and otherwise
 * records a `queued` release copying the preview's bundle (`promoted_from`),
 * answered 201 as a deploy is, plus `kind: 'release'` and `promotedFrom`.
 * The lookups run only once an id is known, so an absent id never reaches an
 * id filter.
 */
const DEPLOYMENT_PROMOTE = {
  name: 'deployment-promote',
  trigger: sessionWebhook,
  actions: [
    ownAppBySlug('findApp', '{{trigger.data.body.app}}'),
    {
      name: 'route',
      type: 'path',
      operator: 'branch',
      props: {
        mode: 'first-match',
        paths: [
          {
            name: 'unknownApp',
            condition: { conditions: [{ field: '{{findApp.records}}', operator: 'isEmpty' }] },
            actions: [
              respond('answerUnknownApp', 404, {
                error: 'unknown-app',
                message: cloudUnknownAppMessage('{{trigger.data.body.app}}'),
              }),
            ],
          },
          {
            name: 'noId',
            condition: {
              conditions: [{ field: '{{trigger.data.body.deploymentId}}', operator: 'isEmpty' }],
            },
            actions: [
              respond('answerNoLivePreview', 409, {
                error: 'no-live-preview',
                message:
                  "{{trigger.data.body.app}} has no live preview. Run 'sovrium preview' first.",
              }),
            ],
          },
          {
            name: 'promote',
            actions: [
              {
                name: 'preview',
                type: 'record',
                operator: 'list',
                props: {
                  table: 'deployments',
                  filter: {
                    logic: 'and',
                    conditions: [
                      {
                        field: 'id',
                        operator: 'equals',
                        value: '{{trigger.data.body.deploymentId}}',
                      },
                      { field: 'app', operator: 'equals', value: '{{findApp.record.slug}}' },
                      { field: 'kind', operator: 'equals', value: 'preview' },
                    ],
                  },
                  limit: 1,
                },
              },
              {
                name: 'promoted',
                type: 'record',
                operator: 'list',
                props: {
                  table: 'deployments',
                  filter: {
                    logic: 'and',
                    conditions: [
                      {
                        field: 'promoted_from',
                        operator: 'equals',
                        value: '{{trigger.data.body.deploymentId}}',
                      },
                      { field: 'app', operator: 'equals', value: '{{findApp.record.slug}}' },
                      { field: 'kind', operator: 'equals', value: 'release' },
                      { field: 'status', operator: 'notEquals', value: 'failed' },
                    ],
                  },
                  sort: [{ field: 'id', direction: 'desc' }],
                  limit: 1,
                },
              },
              varsOfApp('appVariables', '{{findApp.record.id}}'),
              envCheckOf('envCheck', '{{preview.record.manifest}}'),
              {
                name: 'answer',
                type: 'path',
                operator: 'branch',
                props: {
                  mode: 'first-match',
                  paths: [
                    {
                      name: 'unknownPreview',
                      condition: {
                        conditions: [{ field: '{{preview.records}}', operator: 'isEmpty' }],
                      },
                      actions: [
                        respond('answerUnknownPreview', 404, {
                          error: 'unknown-preview',
                          message: unknownPreviewMessage(
                            '{{trigger.data.body.deploymentId}}',
                            '{{trigger.data.body.app}}'
                          ),
                        }),
                      ],
                    },
                    {
                      name: 'replay',
                      condition: {
                        conditions: [{ field: '{{promoted.records}}', operator: 'isNotEmpty' }],
                      },
                      actions: [
                        respond('answerReplay', 200, {
                          deploymentId: '{{promoted.record.id}}',
                          status: '{{promoted.record.status}}',
                          url: '{{promoted.record.url}}',
                          replayed: true,
                          kind: 'release',
                          promotedFrom: '{{preview.record.id}}',
                        }),
                      ],
                    },
                    {
                      name: 'notLive',
                      condition: {
                        logic: 'and',
                        conditions: [
                          {
                            field: '{{preview.record.status}}',
                            operator: 'notEquals',
                            value: 'live',
                          },
                          {
                            field: '{{preview.record.status}}',
                            operator: 'notEquals',
                            value: 'replaced',
                          },
                        ],
                      },
                      actions: [
                        respond('answerNotLive', 409, {
                          error: 'preview-not-live',
                          status: '{{preview.record.status}}',
                          message:
                            'Preview {{preview.record.id}} is {{preview.record.status}}. Promote a live preview.',
                        }),
                      ],
                    },
                    {
                      name: 'missingEnv',
                      condition: {
                        conditions: [
                          { field: '{{envCheck.count}}', operator: 'greaterThan', value: 0 },
                        ],
                      },
                      actions: [
                        respond('answerMissingEnv', 422, {
                          error: 'missing-env',
                          names: '{{envCheck.missing}}',
                          message: '{{envCheck.message}}',
                        }),
                      ],
                    },
                    {
                      name: 'record',
                      actions: [
                        {
                          name: 'createRelease',
                          type: 'record',
                          operator: 'create',
                          props: {
                            table: 'deployments',
                            data: {
                              app: '{{findApp.record.slug}}',
                              kind: 'release',
                              status: 'queued',
                              url: '{{findApp.record.url}}',
                              object_key: '{{preview.record.object_key}}',
                              sha256: '{{preview.record.sha256}}',
                              config_hash: '{{preview.record.config_hash}}',
                              engine_version: '{{preview.record.engine_version}}',
                              idempotency_key: '{{trigger.data.headers.idempotency-key}}',
                              manifest: '{{preview.record.manifest}}',
                              promoted_from: '{{preview.record.id}}',
                            },
                            runAs: 'triggering-user',
                          },
                        },
                        placementAnswers(
                          '{{createRelease.result.id}}',
                          { kind: 'release', promotedFrom: '{{preview.record.id}}' },
                          { platformSso: false, url: '{{findApp.record.url}}' }
                        ),
                      ],
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    },
  ],
} as const

/** The answer when an app has never gone live. */
export const NO_LIVE_DEPLOYMENT_MESSAGE =
  "This app has no live deployment to seed from. Run 'sovrium deploy' first."

/** The answer when the bundle an app runs carries no seed files. */
export const NO_SEED_MESSAGE =
  'The bundle this app runs has no seed/ folder. Add seed files beside your config, then deploy again.'

/**
 * The seed intake: refuse an app that is not the caller's, a body that is not
 * a seed request, an app with nothing live, a live bundle with no `seed/`, and
 * a `replace` that does not name the app; record the rest as `queued`.
 */
const SEED_INTAKE = {
  name: 'seed',
  trigger: sessionWebhook,
  actions: [
    ownAppBySlug('findApp', '{{trigger.data.body.app}}'),
    {
      name: 'liveDeployment',
      type: 'record',
      operator: 'list',
      props: {
        table: 'deployments',
        filter: {
          logic: 'and',
          conditions: [
            { field: 'app', operator: 'equals', value: '{{findApp.record.slug}}' },
            { field: 'status', operator: 'equals', value: 'live' },
          ],
        },
        sort: [{ field: 'id', direction: 'desc' }],
        limit: 1,
      },
    },
    {
      // Reads the request and the live manifest. A manifest lists every entry
      // of its bundle by path; seed files sit under `seed/`.
      name: 'judge',
      type: 'code',
      operator: 'runTypescript',
      props: {
        inputData: {
          body: '{{trigger.data.body}}',
          manifest: '{{liveDeployment.record.manifest}}',
        },
        code: source(
          'async function execute(context: CodeContext) {',
          "  const body = (context.inputData['body'] ?? {}) as Record<string, unknown>",
          "  const app = typeof body['app'] === 'string' ? body['app'] : ''",
          "  const mode = body['mode']",
          "  const tables = body['tables']",
          "  const today = body['today']",
          "  const dryRun = body['dryRun']",
          '  const valid =',
          "    (mode === 'if-empty' || mode === 'upsert' || mode === 'replace') &&",
          "    (tables === undefined || (Array.isArray(tables) && tables.length > 0 && tables.every((name) => typeof name === 'string' && name !== ''))) &&",
          "    (today === undefined || (typeof today === 'string' && /^\\d{4}-\\d{2}-\\d{2}$/.test(today))) &&",
          "    (dryRun === undefined || typeof dryRun === 'boolean')",
          "  const raw = context.inputData['manifest']",
          '  let manifest: unknown = raw',
          "  if (typeof raw === 'string') {",
          '    try { manifest = JSON.parse(raw) } catch { manifest = {} }',
          '  }',
          "  const entries = typeof manifest === 'object' && manifest !== null ? (manifest as Record<string, unknown>)['entries'] : undefined",
          "  const hasSeed = Array.isArray(entries) && entries.some((entry) => typeof entry === 'object' && entry !== null && String((entry as Record<string, unknown>)['path'] ?? '').startsWith('seed/'))",
          "  const confirmed = mode !== 'replace' || body['confirm'] === app",
          '  return {',
          '    valid,',
          '    hasSeed,',
          '    confirmed,',
          "    mode: valid ? mode : 'if-empty',",
          '    tables: Array.isArray(tables) ? tables : null,',
          "    today: typeof today === 'string' ? today : '',",
          '    dryRun: dryRun === true,',
          '  }',
          '}'
        ),
      },
    },
    {
      name: 'route',
      type: 'path',
      operator: 'branch',
      props: {
        mode: 'first-match',
        paths: [
          {
            name: 'unknownApp',
            condition: { conditions: [{ field: '{{findApp.records}}', operator: 'isEmpty' }] },
            actions: [
              respond('answerUnknownApp', 404, {
                error: 'unknown-app',
                message: cloudUnknownAppMessage('{{trigger.data.body.app}}'),
              }),
            ],
          },
          {
            name: 'invalid',
            condition: {
              conditions: [{ field: '{{judge.valid}}', operator: 'notEquals', value: true }],
            },
            actions: [
              respond('answerInvalid', 422, {
                error: 'invalid-seed-request',
                message:
                  'A seed request needs app and mode (if-empty, upsert or replace); tables is a list of table names, today a day written YYYY-MM-DD, dryRun true or false.',
              }),
            ],
          },
          {
            name: 'noLiveDeployment',
            condition: {
              conditions: [{ field: '{{liveDeployment.records}}', operator: 'isEmpty' }],
            },
            actions: [
              respond('answerNoLive', 409, {
                error: 'no-live-deployment',
                message: NO_LIVE_DEPLOYMENT_MESSAGE,
              }),
            ],
          },
          {
            name: 'noSeed',
            condition: {
              conditions: [{ field: '{{judge.hasSeed}}', operator: 'notEquals', value: true }],
            },
            actions: [respond('answerNoSeed', 422, { error: 'no-seed', message: NO_SEED_MESSAGE })],
          },
          {
            name: 'unconfirmed',
            condition: {
              conditions: [{ field: '{{judge.confirmed}}', operator: 'notEquals', value: true }],
            },
            actions: [
              respond('answerUnconfirmed', 422, {
                error: 'confirmation-required',
                message:
                  'A replace deletes the rows of {{trigger.data.body.app}}. Send confirm with the app address to go ahead.',
              }),
            ],
          },
          {
            name: 'record',
            actions: [
              {
                name: 'createSeedRun',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'seed_runs',
                  data: {
                    app: '{{findApp.record.slug}}',
                    deployment: '{{liveDeployment.record.id}}',
                    mode: '{{judge.mode}}',
                    tables: '{{judge.tables}}',
                    today: '{{judge.today}}',
                    dry_run: '{{judge.dryRun}}',
                    status: 'queued',
                  },
                  runAs: 'triggering-user',
                },
              },
              respond('answerQueued', 201, {
                seedRunId: '{{createSeedRun.result.id}}',
                status: 'queued',
                deploymentId: '{{liveDeployment.record.id}}',
              }),
            ],
          },
        ],
      },
    },
  ],
} as const

/** The cloud's wording for a branch with no preview, which the CLI rewords naming the cloud. */
export const unknownBranchPreviewMessage = (branch: string): string =>
  `No preview of branch ${branch} for this app.`

/**
 * The removal of one branch's preview: `POST /api/automations/branch-preview-delete/webhook`
 * `{ app, branch }`. It answers 404 `unknown-app` for an app that is not the
 * caller's, 404 `unknown-preview` when the branch has no preview, and
 * otherwise removes every row of that branch's preview and answers
 * `{ branch, deleted: true }`.
 */
const BRANCH_PREVIEW_DELETE = {
  name: 'branch-preview-delete',
  trigger: sessionWebhook,
  actions: [
    ownAppBySlug('findApp', '{{trigger.data.body.app}}'),
    {
      name: 'findPreviews',
      type: 'record',
      operator: 'list',
      props: {
        table: 'deployments',
        filter: {
          logic: 'and',
          conditions: [
            { field: 'app', operator: 'equals', value: '{{trigger.data.body.app}}' },
            { field: 'kind', operator: 'equals', value: 'preview' },
            { field: 'branch', operator: 'equals', value: '{{trigger.data.body.branch}}' },
          ],
        },
        limit: 1000,
      },
    },
    {
      name: 'route',
      type: 'path',
      operator: 'branch',
      props: {
        mode: 'first-match',
        paths: [
          {
            name: 'unknownApp',
            condition: { conditions: [{ field: '{{findApp.records}}', operator: 'isEmpty' }] },
            actions: [
              respond('answerUnknownApp', 404, {
                error: 'unknown-app',
                message: cloudUnknownAppMessage('{{trigger.data.body.app}}'),
              }),
            ],
          },
          {
            name: 'unknownPreview',
            condition: {
              conditions: [{ field: '{{findPreviews.records}}', operator: 'isEmpty' }],
            },
            actions: [
              respond('answerUnknownPreview', 404, {
                error: 'unknown-preview',
                message: unknownBranchPreviewMessage('{{trigger.data.body.branch}}'),
              }),
            ],
          },
          {
            name: 'remove',
            actions: [
              {
                name: 'removeBranchPreview',
                type: 'record',
                operator: 'delete',
                props: {
                  table: 'deployments',
                  filter: {
                    logic: 'and',
                    conditions: [
                      { field: 'app', operator: 'equals', value: '{{trigger.data.body.app}}' },
                      { field: 'kind', operator: 'equals', value: 'preview' },
                      {
                        field: 'branch',
                        operator: 'equals',
                        value: '{{trigger.data.body.branch}}',
                      },
                    ],
                  },
                },
              },
              respond('answerDeleted', 200, {
                branch: '{{trigger.data.body.branch}}',
                deleted: true,
              }),
            ],
          },
        ],
      },
    },
  ],
} as const

/** Ten megabytes: comfortably above any bundle a spec writes. */
const DEFAULT_MAX_BUNDLE_BYTES = 10 * 1024 * 1024

/** How a spec shapes the stub cloud. */
export interface CloudIntakeOptions {
  /** The `deployments` bucket's `maxFileSize`; lowered to watch an upload be refused. */
  readonly maxBundleBytes?: number
  /**
   * The address a NEW app gets — a local server, since the CLI checks the
   * address answers before it reports the app live. Default:
   * `https://<slug>.cloud.sovrium.com`, which no spec can reach.
   */
  readonly publicUrl?: string
  /** `false`: a new app stays unplaced. Default `true`. */
  readonly placeNewApps?: boolean
  /** `false`: a cloud whose lookup predates the env names. Default `true`. */
  readonly reportEnvNames?: boolean
  /** `false`: a cloud older than the address lookup — `app-address` answers 404. */
  readonly appAddress?: boolean
  /** `false`: a cloud older than the seed intake — `seed` answers 404. Default `true`. */
  readonly seedIntake?: boolean
  /**
   * `true`: a cloud that signs each app's admins in with their Cloud account, so
   * the deploy answer names the console (`adminUrl`, `platformSso`). Default `false`.
   */
  readonly platformSso?: boolean
  /**
   * The share address a NEW app's preview gets — a local server, since the
   * CLI checks it answers. Default: `publicUrl`, else
   * `https://preview-<slug>.cloud.sovrium.com`.
   */
  readonly previewUrl?: string
  /** `false`: a cloud older than previews — `preview` answers 404. Default `true`. */
  readonly previewIntake?: boolean
  /** `false`: a cloud older than promotion — `deployment-promote` answers 404. Default `true`. */
  readonly promoteIntake?: boolean
  /**
   * `false`: a cloud without previews per git branch — `branch-preview` and
   * `branch-preview-delete` answer 404. Default `true`.
   */
  readonly branchPreviewIntake?: boolean
}

/** The stub cloud app. */
export const cloudIntakeApp = (options?: CloudIntakeOptions) =>
  ({
    name: 'sovrium-cloud-stub',
    auth: {
      strategies: [{ type: 'emailAndPassword' }],
      apiKeys: true,
      deviceAuthorization: true,
    },
    buckets: [
      {
        name: 'deployments',
        maxFileSize: options?.maxBundleBytes ?? DEFAULT_MAX_BUNDLE_BYTES,
        allowedMimeTypes: ['application/gzip'],
      },
    ],
    tables: [DEPLOYMENTS_TABLE, APPS_TABLE, APP_ENV_TABLE, SEED_RUNS_TABLE],
    forms: [NEW_APP_FORM],
    automations: [
      intake('release', { platformSso: options?.platformSso ?? false }),
      ...(options?.previewIntake === false ? [] : [intake('preview', { platformSso: false })]),
      ...(options?.branchPreviewIntake === false
        ? []
        : [intake('branch-preview', { platformSso: false }), BRANCH_PREVIEW_DELETE]),
      ...(options?.appAddress === false
        ? []
        : [appAddressLookup({ reportEnvNames: options?.reportEnvNames ?? true })]),
      appProvision({
        ...(options?.publicUrl === undefined ? {} : { publicUrl: options.publicUrl }),
        ...(options?.previewUrl === undefined ? {} : { previewUrl: options.previewUrl }),
        placeNewApps: options?.placeNewApps ?? true,
      }),
      APP_ENV,
      DEPLOYMENT_ROLLBACK,
      ...(options?.promoteIntake === false ? [] : [DEPLOYMENT_PROMOTE]),
      ...(options?.seedIntake === false ? [] : [SEED_INTAKE]),
    ],
  }) as const

/** A hosted app as a spec seeds it: the row the cloud would hold. */
export interface SeededApp {
  readonly slug: string
  readonly ownerId: string
  /** Where the app answers; the CLI checks `<url>/api/health` before it says live. */
  readonly url: string
  readonly name?: string
  /** Where it is placed; `null` for an app not placed yet. */
  readonly node?: string | null
  readonly liveDeployment?: string
  /** Where the app's preview answers; default its `url`. */
  readonly previewUrl?: string
}

/** Seed one of an account's apps, as its owner would have created it. */
export const seedApp = async (executeQuery: ExecuteQueryFn, app: SeededApp): Promise<string> => {
  const { rows } = await executeQuery(
    'INSERT INTO apps (name, slug, url, state, node, live_deployment, created_by, preview_url) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id',
    [
      app.name ?? app.slug,
      app.slug,
      app.url,
      'no-deploy',
      app.node === undefined ? 'fleet-01' : app.node,
      app.liveDeployment ?? null,
      app.ownerId,
      app.previewUrl ?? app.url,
    ]
  )
  const [row] = rows as Array<{ readonly id: number | string }>
  if (row === undefined) throw new Error(`seeding app ${app.slug} returned no row`)
  return String(row.id)
}

/** Seed a variable on an app, as its owner would set it on the cloud's env page. */
export const seedAppVar = async (
  executeQuery: ExecuteQueryFn,
  variable: {
    readonly appId: string
    readonly name: string
    readonly value: string
    readonly secret?: boolean
  }
): Promise<void> => {
  const secret = variable.secret ?? true
  await executeQuery(
    'INSERT INTO app_env (name, app_id, value, secret_value, secret) VALUES ($1, $2, $3, $4, $5)',
    [
      variable.name,
      variable.appId,
      secret ? '' : variable.value,
      secret ? variable.value : '',
      secret,
    ]
  )
}

/** One stored variable, as the cloud keeps it. */
export interface StoredAppVar {
  readonly name: string
  readonly value: string | null
  readonly secret_value: string | null
  readonly secret: boolean | number
}

/**
 * Every variable stored on an app, by name. A removed variable is
 * soft-deleted (`record/delete` sets `deleted_at`), so only live rows count.
 */
export const appVarsOf = async (
  executeQuery: ExecuteQueryFn,
  appId: string
): Promise<StoredAppVar[]> =>
  (
    await executeQuery(
      'SELECT name, value, secret_value, secret FROM app_env WHERE app_id = $1 AND deleted_at IS NULL ORDER BY name',
      [appId]
    )
  ).rows as StoredAppVar[]

/**
 * An app's public address, served on loopback: `/api/health` answers 502, as
 * an address does while its app is not listening, until the
 * spec calls `goLive()`, then 200. Every request is counted.
 */
export interface PublicUrlStub {
  readonly origin: string
  readonly goLive: () => void
  readonly healthChecks: () => number
  readonly close: () => Promise<void>
}

export const startPublicUrlStub = async (): Promise<PublicUrlStub> => {
  let live = false
  let checks = 0
  const server = createServer((request, response) => {
    if (request.url === '/api/health') {
      checks += 1
      response.writeHead(live ? 200 : 502, { 'Content-Type': 'application/json' })
      response.end(live ? '{"status":"ok"}' : '{"error":"bad gateway"}')
      return
    }
    response.writeHead(404)
    response.end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return {
    origin: `http://127.0.0.1:${port}`,
    goLive: () => {
      live = true
    },
    healthChecks: () => checks,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/**
 * Record a `live` deployment of an app. `seedFiles` are the seed entries its bundle's
 * manifest lists (none: a bundle with no `seed/` folder). Returns its id.
 */
export const seedLiveDeployment = async (
  executeQuery: ExecuteQueryFn,
  deployment: {
    readonly app: string
    readonly ownerId: string
    readonly url: string
    readonly seedFiles: readonly string[]
  }
): Promise<string> => {
  const manifest = JSON.stringify({
    version: 1,
    configHash: '0'.repeat(64),
    entries: [
      { path: 'project/app.json', size: 120, sha256: '1'.repeat(64) },
      ...deployment.seedFiles.map((path) => ({ path, size: 64, sha256: '2'.repeat(64) })),
    ],
  })
  const { rows } = await executeQuery(
    'INSERT INTO deployments (app, status, url, object_key, sha256, config_hash, engine_version, idempotency_key, manifest, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id',
    [
      deployment.app,
      'live',
      deployment.url,
      `deployments/${deployment.app}.tar.gz`,
      'a'.repeat(64),
      '0'.repeat(64),
      '0.36.0',
      'b'.repeat(64),
      manifest,
      deployment.ownerId,
    ]
  )
  const [row] = rows as Array<{ readonly id: number | string }>
  if (row === undefined)
    throw new Error(`recording a live deployment of ${deployment.app} returned no row`)
  return String(row.id)
}

/** A deployment as the cloud records it, with what tells a preview from a release. */
export interface DeploymentRecord {
  readonly id: number | string
  readonly app: string
  readonly kind: string | null
  readonly status: string
  readonly url: string | null
  readonly preview_url: string | null
  readonly expires_at: string | null
  readonly promoted_from: string | null
  readonly branch: string | null
  readonly seed: string | null
  readonly object_key: string
  readonly sha256: string
  readonly config_hash: string
  readonly engine_version: string
  readonly idempotency_key: string
  readonly manifest: string
  readonly created_by: string | null
}

/** Every deployment the cloud recorded, previews and releases, oldest first. */
export const deploymentRecords = async (
  executeQuery: ExecuteQueryFn
): Promise<DeploymentRecord[]> =>
  (
    await executeQuery(
      'SELECT id, app, kind, status, url, preview_url, expires_at, promoted_from, branch, seed, object_key, sha256, config_hash, engine_version, idempotency_key, manifest, created_by FROM deployments WHERE deleted_at IS NULL ORDER BY id'
    )
  ).rows as DeploymentRecord[]

/**
 * Record a preview of an app, as the cloud holds one after `sovrium preview`:
 * its bundle (no seed files), its share address and its status. Returns its id.
 */
export const seedPreviewDeployment = async (
  executeQuery: ExecuteQueryFn,
  preview: {
    readonly app: string
    readonly ownerId: string
    readonly previewUrl: string
    readonly status: 'queued' | 'applying' | 'live' | 'failed' | 'replaced'
  }
): Promise<string> => {
  const manifest = JSON.stringify({
    version: 1,
    configHash: '3'.repeat(64),
    entries: [{ path: 'project/app.json', size: 120, sha256: '4'.repeat(64) }],
  })
  const { rows } = await executeQuery(
    'INSERT INTO deployments (app, kind, status, url, preview_url, expires_at, object_key, sha256, config_hash, engine_version, idempotency_key, manifest, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id',
    [
      preview.app,
      'preview',
      preview.status,
      preview.previewUrl,
      preview.previewUrl,
      new Date(Date.now() + PREVIEW_LIFETIME_DAYS * 24 * 60 * 60 * 1000).toISOString(),
      `deployments/${preview.app}-preview.tar.gz`,
      'c'.repeat(64),
      '3'.repeat(64),
      '0.44.0',
      randomBytes(32).toString('hex'),
      manifest,
      preview.ownerId,
    ]
  )
  const [row] = rows as Array<{ readonly id: number | string }>
  if (row === undefined) throw new Error(`recording a preview of ${preview.app} returned no row`)
  return String(row.id)
}

/** A seed run as the cloud records it. */
export interface SeedRunRow {
  readonly id: number | string
  readonly app: string
  readonly deployment: string | null
  readonly mode: string
  readonly tables: unknown
  readonly today: string | null
  readonly dry_run: boolean | number | null
  readonly status: string
  readonly created_by: string | null
}

/** Every seed run the cloud recorded, oldest first. */
export const seedRunRows = async (executeQuery: ExecuteQueryFn): Promise<SeedRunRow[]> =>
  (
    await executeQuery(
      'SELECT id, app, deployment, mode, tables, today, dry_run, status, created_by FROM seed_runs ORDER BY id'
    )
  ).rows as SeedRunRow[]

/** The JSON a `json` column holds, whether the driver returns it parsed or as text. */
export const jsonColumn = (value: unknown): unknown =>
  typeof value === 'string' ? (JSON.parse(value) as unknown) : value

/** One table of a seed report, as `instance/seed` returns it. */
export interface SeedReportTable {
  readonly table: string
  readonly outcome: 'seeded' | 'skipped'
  readonly created: number
  readonly updated: number
  readonly present?: number
}

/** A seed report, as the run carries it. */
export interface SeedReportWrite {
  readonly mode: 'if-empty' | 'upsert' | 'replace'
  readonly dryRun: boolean
  readonly tables: readonly SeedReportTable[]
  readonly lines: readonly string[]
  readonly revision?: string
}

/**
 * Move a seed run: its status, and once it ends the report
 * or the reason it failed, and for `replace` the backup it took first. JSON
 * is written as a literal so the statement runs on SQLite and PostgreSQL; a
 * quote in it is doubled.
 */
export const setSeedRun = async (
  executeQuery: ExecuteQueryFn,
  id: SeedRunRow['id'],
  write: {
    readonly status: 'running' | 'done' | 'failed'
    readonly report?: SeedReportWrite
    readonly error?: string
    readonly backupKey?: string
  }
): Promise<void> => {
  const report =
    write.report === undefined ? 'NULL' : `'${JSON.stringify(write.report).replaceAll("'", "''")}'`
  const updated = await executeQuery(
    `UPDATE seed_runs SET status = $1, report = ${report}, error = $2, backup_key = $3 WHERE id = $4 RETURNING id`,
    [write.status, write.error ?? null, write.backupKey ?? null, id]
  )
  if (updated.rows.length !== 1) throw new Error(`no seed run ${String(id)} to update`)
}

/** Wait until the cloud has recorded `count` seed runs, and return them. */
export const waitForSeedRuns = async (
  executeQuery: ExecuteQueryFn,
  count: number,
  timeoutMs = 30_000
): Promise<SeedRunRow[]> => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const rows = await seedRunRows(executeQuery)
    if (rows.length >= count) return rows
    if (Date.now() > deadline) {
      throw new Error(`the cloud recorded ${rows.length} seed run(s), expected ${count}`)
    }
    await new Promise((wake) => setTimeout(wake, 200))
  }
}

/**
 * One answer a busy cloud gives instead of forwarding the request: its status
 * and, when it sends one, its `Retry-After` — a number of seconds, or a
 * function of the moment the request arrived (for an HTTP date).
 */
export interface ThrottledAnswer {
  readonly status: 429 | 503
  readonly retryAfter?: string | ((arrivedAt: Date) => string)
}

/** A request seen on a throttled route: when, and what it answered. */
export interface ProxiedRequest {
  readonly at: number
  readonly status: number
  readonly idempotencyKey: string | undefined
}

/** Which requests a throttle applies to. */
export interface ThrottledRoute {
  readonly method: 'GET' | 'POST'
  readonly path: RegExp
}

/**
 * The stub cloud seen through a rate limiter, as `cloud.sovrium.com` answers
 * when several deploys poll it at once. Every request is forwarded to the stub
 * cloud unchanged, except on a throttled route: there the queued answers are
 * given first, one per request, in order — or the standing answer, until
 * `lift()` — and only then are requests forwarded again. Every request on a
 * throttled route is logged, throttled or not.
 */
export interface ThrottlingProxy {
  readonly origin: string
  /** Answer the next `answers.length` requests on `route` with these answers. */
  readonly throttle: (route: ThrottledRoute, answers: readonly ThrottledAnswer[]) => void
  /** Answer every request on `route` with `answer` until `lift()`. */
  readonly throttleUntilLifted: (route: ThrottledRoute, answer: ThrottledAnswer) => void
  readonly lift: () => void
  /** The requests seen on `route`, oldest first. */
  readonly requests: (route: ThrottledRoute) => readonly ProxiedRequest[]
  readonly close: () => Promise<void>
}

const routeKey = (route: ThrottledRoute): string => `${route.method} ${route.path.source}`

export const startThrottlingProxy = async (target: string): Promise<ThrottlingProxy> => {
  const upstream = new URL(target)
  const routes = new Map<string, ThrottledRoute>()
  const queued = new Map<string, ThrottledAnswer[]>()
  const standing = new Map<string, ThrottledAnswer>()
  const seen = new Map<string, ProxiedRequest[]>()
  const server = createServer((incoming, outgoing) => {
    const arrivedAt = new Date()
    const key = [...routes.entries()].find(
      ([, route]) => route.method === incoming.method && route.path.test(incoming.url ?? '')
    )?.[0]
    const idempotency = incoming.headers['idempotency-key']
    const idempotencyKey = typeof idempotency === 'string' ? idempotency : undefined
    const log = (status: number) => {
      if (key !== undefined)
        seen.get(key)?.push({ at: arrivedAt.getTime(), status, idempotencyKey })
    }
    const answer = key === undefined ? undefined : (queued.get(key)?.shift() ?? standing.get(key))
    if (answer !== undefined) {
      log(answer.status)
      const retryAfter =
        typeof answer.retryAfter === 'function' ? answer.retryAfter(arrivedAt) : answer.retryAfter
      incoming.resume()
      incoming.on('end', () => {
        outgoing.writeHead(answer.status, {
          'Content-Type': 'application/json',
          ...(retryAfter === undefined ? {} : { 'Retry-After': retryAfter }),
        })
        outgoing.end(JSON.stringify({ error: answer.status === 429 ? 'rate-limited' : 'busy' }))
      })
      return
    }
    const forwarded = forwardRequest(
      {
        host: upstream.hostname,
        port: upstream.port,
        method: incoming.method,
        path: incoming.url,
        headers: { ...incoming.headers, host: upstream.host },
      },
      (response) => {
        log(response.statusCode ?? 0)
        outgoing.writeHead(response.statusCode ?? 502, response.headers)
        response.pipe(outgoing)
      }
    )
    forwarded.on('error', () => {
      outgoing.writeHead(502)
      outgoing.end()
    })
    incoming.pipe(forwarded)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  const watch = (route: ThrottledRoute): string => {
    const key = routeKey(route)
    if (!routes.has(key)) {
      routes.set(key, route)
      seen.set(key, [])
    }
    return key
  }
  return {
    origin: `http://127.0.0.1:${port}`,
    throttle: (route, answers) => {
      const key = watch(route)
      queued.set(key, [...(queued.get(key) ?? []), ...answers])
    },
    throttleUntilLifted: (route, answer) => {
      standing.set(watch(route), answer)
    },
    lift: () => {
      queued.clear()
      standing.clear()
    },
    requests: (route) => seen.get(routeKey(route)) ?? [],
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
