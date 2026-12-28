/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `notification` `create` — notify people of something, one notification per
 * recipient, of a kind the app declares, on the channels each chose for it.
 *
 * `recipients` is read with its type kept, so `'{{trigger.mentions}}'` stays
 * the list of ids it names; a list of templates gives one id each, and a
 * comma-separated text is read as a list too. An id that names nobody is
 * skipped. The notification stores its source's table and record id only.
 *
 * In an app serving several customer organisations, the people reached are those
 * of the organisation the run works in, and staff. A step of an automation
 * serving every organisation works in the one its `source` record belongs to,
 * where the notification is filed; naming no source, it writes to whom its
 * author says. Of a record whose organisation is closed, staff alone are told:
 * its people no longer open it.
 */

import { Effect } from 'effect'
import { OrganizationLifecycleRepository } from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { sendNotificationsProgram } from '@/application/use-cases/automations/notification-programs'
import { parseSentJson } from '@/domain/kernel/format/sent-json-text'
import { logError } from '@/infrastructure/logging/logger'
import { typedOwnProp } from './document/run'
import { inRecordOrganization, organizationOfRecord } from './record/record-organization'
import { actionAttributes, recordProp, stringProp } from './shared'
import type { ActionHandler, ActionOutcome, ActionRunContext } from './shared'
import type { App } from '@/domain/models/app'

/** The ids a recipients value names: a list, a JSON list, or comma-separated text. */
const recipientIdsOf = (raw: unknown): readonly string[] => {
  if (Array.isArray(raw)) return raw.flatMap((entry) => recipientIdsOf(entry))
  if (typeof raw !== 'string') return raw === undefined || raw === null ? [] : [String(raw)]
  const text = raw.trim()
  // Not a JSON list: read it as comma-separated text below.
  const list = text.startsWith('[') ? parseSentJson(text) : undefined
  if (list !== undefined) return recipientIdsOf(list)
  return text
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0)
}

/** The record a notification is about, when the step names one. */
const sourceOf = (
  raw: unknown
): { readonly table: string; readonly recordId: string } | undefined => {
  if (typeof raw !== 'object' || raw === null) return undefined
  const source = raw as Readonly<Record<string, unknown>>
  const table = String(source['table'] ?? '').trim()
  const recordId = String(source['recordId'] ?? '').trim()
  return table === '' || recordId === '' ? undefined : { table, recordId }
}

const FAILED = {
  status: 'failure',
  error: 'notification.create: the notifications could not be written',
} as const

type NamedRecord = Parameters<typeof organizationOfRecord>[1]

/**
 * Whether `record` belongs to a closed organisation, for the two runs still at
 * work about one: a job serving every organisation, already inside the record's
 * own, and a run staff started from none.
 */
const isOfAClosedOne = Effect.fnUntraced(function* (app: App, record: NamedRecord) {
  const reach = yield* OrganizationBoundary
  const id =
    reach.kind === 'one'
      ? reach.organizationId
      : reach.kind === 'staff'
        ? yield* organizationOfRecord(app, record)
        : undefined
  if (id === undefined) return false
  return yield* (yield* OrganizationLifecycleRepository).isClosed({ organizationId: id })
})

const createNotifications = (
  [action, app, automation]: Readonly<Parameters<ActionHandler>>,
  runContext: ActionRunContext | undefined,
  staffAlone: boolean
) =>
  Effect.gen(function* () {
    const props = recordProp(action, 'props') ?? {}
    const title = stringProp(props, 'title').trim()
    if (title === '') {
      return {
        status: 'failure',
        error: 'notification.create: the title is empty once rendered',
      } as const
    }
    const body = stringProp(props, 'body').trim()
    const sent = yield* Effect.result(
      sendNotificationsProgram(app, {
        kind: stringProp(props, 'kind'),
        recipientIds: recipientIdsOf(typedOwnProp(props, 'recipients', runContext)),
        title,
        body: body === '' ? undefined : body,
        source: sourceOf(props['source']),
        startedAs: { userId: automation?.userId, byPerson: automation?.startedByHand === true },
        staffAlone,
      })
    )
    if (sent._tag === 'Failure') {
      logError('[automations] notification.create could not write the notifications', sent.failure)
      return FAILED
    }
    return { status: 'success', output: sent.success } as const
  })

export const handleNotificationCreate: ActionHandler = (...step) => {
  const [action, app, , runContext] = step
  const source = sourceOf(recordProp(action, 'props')?.['source'])
  const record = { tableName: source?.table, recordId: source?.recordId ?? '' }
  return Effect.gen(function* () {
    const { kind } = yield* OrganizationBoundary
    return yield* inRecordOrganization(app, record, runContext, (within) =>
      Effect.gen(function* () {
        // A run of one organisation ends with it, so it is not asked again here.
        const staffAlone =
          (kind === 'job' || kind === 'staff') && (yield* isOfAClosedOne(app, record))
        return yield* createNotifications(step, within, staffAlone)
      })
    )
  }).pipe(
    Effect.catch((cause) =>
      Effect.sync(() => {
        logError('[automations] notification.create could not read its source record', cause)
        return FAILED as ActionOutcome
      })
    ),
    Effect.withSpan('automations.handle-notification-create', {
      attributes: actionAttributes(action),
    })
  )
}
