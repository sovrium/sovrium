/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where each kind of step may carry what a run reads: every type and operator
 * pair of the action registry, classified. Only the pairs named here as
 * staying inside are read as inside the app; every other pair, and any pair
 * not named at all, may carry the run outside. A unit test reads the registry
 * and fails on any pair left out, so a new operator is classified when it is
 * added. A `$ref` step is read through the action it runs. Pure.
 */

/** How far a kind of step may carry what a run reads. */
export type StepReach = 'inside' | 'inside-unless-anyone-signs-up' | 'outside'

/** The pairs that stay inside the app, whatever they read. */
const INSIDE: readonly string[] = [
  'data/aggregate',
  'data/buildXml',
  'data/compare',
  'data/deduplicate',
  'data/limit',
  'data/lineItems',
  'data/lookup',
  'data/merge',
  'data/parseCsv',
  'data/parseXml',
  'data/set',
  'data/sort',
  'data/split',
  'data/splitOut',
  'date/add',
  'date/diff',
  'date/endOf',
  'date/format',
  'date/now',
  'date/parse',
  'date/startOf',
  'date/subtract',
  'delay/queue',
  'delay/wait',
  'delay/webhook',
  'filter/continue',
  'flow/commit',
  'flow/goto',
  'flow/stop',
  'loop/each',
  'loop/repeat',
  'path/branch',
  'record/aggregate',
  'record/batchCreate',
  'record/batchDelete',
  'record/batchUpdate',
  'record/batchUpsert',
  'record/create',
  'record/delete',
  'record/list',
  'record/read',
  'record/update',
  'record/upsert',
  'state/delete',
  'state/filterNew',
  'state/get',
  'state/increment',
  'state/list',
  'state/set',
  'automation/return',
]

/**
 * The pairs that stay inside only where nobody signs themselves up: an in-app
 * notification reaches the people of the app, and where anyone may become
 * one, recipients filled from the run may be anyone.
 */
const INSIDE_UNLESS_ANYONE_SIGNS_UP: readonly string[] = ['notification/create']

/** The pairs that may carry what a run reads beyond the app, or that cannot be read from here. */
const OUTSIDE: readonly string[] = [
  'ai/agent',
  'ai/classify',
  'ai/extract',
  'ai/generate',
  'ai/transcribe',
  'ai/translate',
  'analytics/track',
  'app/seed',
  'approval/request',
  'auth/addToGroup',
  'auth/assignRole',
  'auth/banUser',
  'auth/closeOrganization',
  'auth/createUser',
  'auth/deleteOAuthClient',
  'auth/eraseOrganization',
  'auth/grantAccess',
  'auth/inviteUser',
  'auth/listGrantees',
  'auth/listOrganizations',
  'auth/registerOAuthClient',
  'auth/removeFromGroup',
  'auth/revokeAccess',
  'auth/rotateOAuthClientSecret',
  'auth/unbanUser',
  'automation/call',
  'browser/agent',
  'browser/run',
  'calendar/exportIcs',
  'calendar/importIcs',
  'code/runTypescript',
  'comment/create',
  'comment/delete',
  'comment/list',
  'comment/moderate',
  'comment/update',
  'computer/clipboard',
  'computer/copy',
  'computer/export',
  'computer/import',
  'computer/keepAwake',
  'computer/list',
  'computer/move',
  'computer/notify',
  'computer/open',
  'computer/print',
  'computer/read',
  'computer/search',
  'computer/status',
  'computer/write',
  'connection/call',
  'crypto/hash',
  'crypto/hmac',
  'crypto/sign',
  'crypto/verify',
  'digest/collect',
  'digest/release',
  'document/convert',
  'document/generateDocx',
  'document/generateImage',
  'document/generatePdf',
  'document/generateXlsx',
  'email/send',
  'email/stats',
  'email/suppress',
  'email/unsuppress',
  'file/compress',
  'file/copy',
  'file/delete',
  'file/download',
  'file/extractAudio',
  'file/extractText',
  'file/generateCsv',
  'file/getMetadata',
  'file/list',
  'file/move',
  'file/parseCsv',
  'file/parseXlsx',
  'file/signUrl',
  'file/transformImage',
  'file/upload',
  'http/delete',
  'http/get',
  'http/patch',
  'http/post',
  'http/put',
  'http/readFeed',
  'http/readPage',
  'http/request',
  'http/search',
  'instance/apply',
  'instance/backup',
  'instance/engineInstall',
  'instance/enginePrune',
  'instance/health',
  'instance/hostResources',
  'instance/logs',
  'instance/remove',
  'instance/restart',
  'instance/restore',
  'instance/rollback',
  'instance/seed',
  'instance/start',
  'instance/status',
  'instance/stop',
  'instance/usage',
  'link/create',
  'link/delete',
  'link/update',
  'notification/sms',
  'pdf/fillForm',
  'pdf/fromImages',
  'pdf/inspect',
  'pdf/merge',
  'pdf/pages',
  'pdf/split',
  'pdf/stamp',
  'pdf/watermark',
  'ref',
  'signature/cancel',
  'signature/send',
  'sovrium/validateBundle',
  'sovrium/validateConfig',
  'ssh/command',
  'transfer/delete',
  'transfer/download',
  'transfer/list',
  'transfer/rename',
  'transfer/upload',
  'webhook/response',
  'webhook/send',
]

/** Every classified pair, by `type/operator` (a `$ref` step by `ref`). */
export const STEP_REACH: ReadonlyMap<string, StepReach> = new Map([
  ...INSIDE.map((pair) => [pair, 'inside'] as const),
  ...INSIDE_UNLESS_ANYONE_SIGNS_UP.map((pair) => [pair, 'inside-unless-anyone-signs-up'] as const),
  ...OUTSIDE.map((pair) => [pair, 'outside'] as const),
])

/** The key a step is classified by: `type/operator`, or the type alone when it has no operator. */
export const stepPairOf = (step: Readonly<Record<string, unknown>>): string =>
  typeof step['operator'] === 'string'
    ? `${String(step['type'])}/${step['operator']}`
    : String(step['type'])

/** How far `step` may carry what its run reads; a pair nobody classified may carry it outside. */
export const stepReachOf = (step: Readonly<Record<string, unknown>>): StepReach =>
  STEP_REACH.get(stepPairOf(step)) ?? 'outside'
