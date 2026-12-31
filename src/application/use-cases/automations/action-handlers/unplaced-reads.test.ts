/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a run notes of the customer organisations it read: one it named, those
 * whose records it was answered with, or everybody when a step does not say. And
 * that no step is added without saying which of these it is.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { withinReach } from '@/application/ports/services/organization-boundary'
import {
  reachOfInstanceJob,
  reachOfOrganization,
  reachOfStaff,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { createOrganizationsRead } from './organizations-read'
import { inStepOrganization } from './record/step-organization'
import { defaultActionHandlers } from './registry'
import { createRunWrittenFiles, RUN_BYTES } from './run-written-files'
import { notingUnplacedReads, UNPLACED_READS } from './unplaced-reads'
import type { ActionHandler, ActionOutcome, AutomationContext } from './shared'
import type { App } from '@/domain/models/app'

const APP = {
  name: 'studio',
  auth: { organizations: { sharedTables: ['rates'] } },
  tables: [
    { id: 1, name: 'projects', fields: [] },
    { id: 2, name: 'rates', fields: [] },
  ],
} as unknown as App

const JOB = reachOfInstanceJob(APP)
const BAKERY = reachOfOrganization(APP, { id: 'bakery' })
const EVERYONE = '*1000'

interface Asked {
  readonly props?: Readonly<Record<string, unknown>>
  readonly outcome?: ActionOutcome
  readonly reach?: OrganizationReach
  readonly app?: App
  readonly writtenFiles?: AutomationContext['writtenFiles']
}

/** What a run holds of whom, once it ran `wrapped` around a step answering `outcome`. */
const noted = async (
  wrapped: (handler: ActionHandler) => ActionHandler,
  {
    props = {},
    outcome = { status: 'success', output: {} },
    reach = JOB,
    app = APP,
    writtenFiles,
  }: Asked
): Promise<readonly string[]> => {
  const readOrganizations = createOrganizationsRead({ since: 1000 })
  const context = { readOrganizations, writtenFiles } as unknown as AutomationContext
  const step = wrapped(() => Effect.succeed(outcome))({ name: 'step', props }, app, context)
  // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- the step answers what the case gave it: it asks for no service
  await Effect.runPromise(step.pipe(withinReach(reach)) as Effect.Effect<ActionOutcome>)
  return readOrganizations.refs().map(({ record }) => record)
}

/** The step of this key, as the registry wraps it. */
const step = (key: string) => (handler: ActionHandler) =>
  notingUnplacedReads(new Map([[key, handler]])).get(key)!

const reading = (handler: ActionHandler) => inStepOrganization('reads', handler)
const records = (...organizations: readonly (string | undefined)[]): ActionOutcome => ({
  status: 'success',
  output: {
    records: organizations.map((organization, id) => ({
      id,
      fields: { name: 'Shelf', ...(organization === undefined ? {} : { organization }) },
    })),
  },
})
const total: ActionOutcome = { status: 'success', output: { rows: [{ name: 'Shelf', count: 2 }] } }

/** An agent's step given `knowledgeUsed` passages, whose tools read `reads`. */
const agent = (knowledgeUsed: number, reads: ActionOutcome['reads'] = []) =>
  noted(step('ai/agent'), {
    outcome: { status: 'success', output: { result: 'Done.', knowledgeUsed }, reads },
  })

describe('a record step naming no organisation', () => {
  const props = { table: 'projects' }

  test('notes those of the records it was answered with, and nobody when there are none', async () => {
    const outcome = records('bakery', 'florist', 'bakery')
    expect(await noted(reading, { props, outcome })).toEqual(['bakery', 'florist'])
    expect(await noted(reading, { props, outcome: records() })).toEqual([])
  })

  test('notes everybody for a total, and for a record that does not say whose it is', async () => {
    expect(await noted(reading, { props, outcome: total })).toEqual([EVERYONE])
    const outcome = records('florist', undefined)
    expect(await noted(reading, { props, outcome })).toEqual(['florist', EVERYONE])
  })

  test('notes the same in a run staff started, who read every organisation', async () => {
    const reach = reachOfStaff(APP)
    expect(await noted(reading, { props, outcome: total, reach })).toEqual([EVERYONE])
  })

  test('notes nobody when it failed, read a shared table, or runs in one organisation', async () => {
    const failed: ActionOutcome = { status: 'failure', error: 'no such field' }
    expect(await noted(reading, { props, outcome: failed })).toEqual([])
    expect(await noted(reading, { props: { table: 'rates' }, outcome: total })).toEqual([])
    expect(await noted(reading, { props, outcome: total, reach: BAKERY })).toEqual([])
  })
})

describe('a step that does not say whose data it answers with', () => {
  test('is a read of everybody: the list of the organisations, their names, for one', async () => {
    const outcome: ActionOutcome = {
      status: 'success',
      output: { organizations: [{ id: 'bakery', name: 'The Bakery', closedAt: null }], count: 1 },
    }
    expect(await noted(step('auth/listOrganizations'), { outcome })).toEqual([EVERYONE])
    expect(await noted(step('state/get'), {})).toEqual([EVERYONE])
  })

  test('notes nothing in a run of one organisation, nor in an app serving none', async () => {
    expect(await noted(step('state/get'), { reach: BAKERY })).toEqual([])
    const app = { name: 'desk' } as unknown as App
    expect(await noted(step('state/get'), { app })).toEqual([])
  })

  test('an agent read nobody when it called no tool and was given no passage', async () => {
    expect(await agent(0)).toEqual([])
    expect(await agent(0, [{ kind: 'table', table: 'projects' }])).toEqual([EVERYONE])
    expect(await agent(2)).toEqual([EVERYONE])
  })

  test('a file step reads nobody when the run brought the bytes in, or the step holds them', async () => {
    const writtenFiles = createRunWrittenFiles()
    writtenFiles.record('briefs', 'mine.csv', RUN_BYTES)
    const parse = (props: Asked['props']) =>
      noted(step('file/parseCsv'), { ...(props === undefined ? {} : { props }), writtenFiles })
    expect(await parse({ key: 'mine.csv' })).toEqual([])
    expect(await parse({ content: 'a,b' })).toEqual([])
    expect(await parse({ source: 'data:text/csv;base64,YSxi' })).toEqual([])
    expect(await parse({ key: 'stored.csv' })).toEqual([EVERYONE])
  })
})

/**
 * Every other step, by why its answer needs no such note. A step in neither list
 * fails the test below: say what its answer can hold, then place it.
 */
const PLACED: Readonly<Record<string, string>> = {
  'says whose its records are, or works in the one it names':
    'record/create record/read record/list record/update record/delete record/upsert record/batchCreate record/batchUpdate record/batchDelete record/batchUpsert record/aggregate',
  'answers with counts and names of fields, never with a value': 'calendar/importIcs ai/translate',
  'what it calls or runs is noted by that step or that run':
    'automation/call automation/return loop/each loop/repeat path/branch flow/stop flow/goto flow/commit filter/continue code/runTypescript',
  'answers with what it was handed, or with the key of what it made of it':
    'crypto/hash crypto/hmac crypto/sign crypto/verify data/set data/aggregate data/sort data/limit data/deduplicate data/merge data/split data/compare data/lookup data/parseXml data/buildXml data/parseCsv data/splitOut data/lineItems date/format date/parse date/add date/subtract date/diff date/startOf date/endOf date/now ai/generate ai/classify ai/extract analytics/track approval/request link/create link/delete auth/assignRole auth/banUser auth/createUser auth/inviteUser auth/unbanUser auth/addToGroup auth/removeFromGroup auth/registerOAuthClient auth/rotateOAuthClientSecret auth/deleteOAuthClient auth/grantAccess auth/revokeAccess auth/closeOrganization auth/eraseOrganization comment/create comment/delete comment/update comment/moderate notification/create notification/sms calendar/exportIcs file/upload file/generateCsv file/move file/copy file/delete file/signUrl file/compress file/transformImage file/extractAudio document/generatePdf document/generateImage document/generateDocx document/generateXlsx document/convert pdf/merge pdf/split pdf/pages pdf/watermark pdf/stamp pdf/fillForm pdf/fromImages signature/send signature/cancel email/send email/suppress email/unsuppress webhook/send webhook/response state/set state/delete state/filterNew delay/wait delay/webhook delay/queue app/seed sovrium/validateConfig',
  'answers with what is kept outside the app':
    'connection/call http/request http/get http/post http/put http/patch http/delete http/search http/readPage http/readFeed transfer/upload transfer/download transfer/list transfer/rename transfer/delete ssh/command instance/status instance/start instance/stop instance/restart instance/apply instance/rollback instance/remove instance/health instance/logs instance/backup instance/restore instance/seed instance/usage instance/hostResources instance/engineInstall instance/enginePrune sovrium/validateBundle computer/notify computer/keepAwake computer/list computer/read computer/write computer/move computer/copy computer/import computer/export computer/open computer/search computer/print computer/clipboard computer/status',
}

test('every step says whether its answer can hold what is stored of anyone', () => {
  const placed = Object.values(PLACED).flatMap((keys) => keys.split(' '))
  expect([...UNPLACED_READS.keys(), ...placed].toSorted()).toEqual(
    [...defaultActionHandlers.keys()].toSorted()
  )
})
