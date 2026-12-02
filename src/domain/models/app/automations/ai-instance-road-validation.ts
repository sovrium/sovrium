/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  instanceReachIndex,
  type AiOfferEntity,
  type InstanceReach,
} from './ai-instance-reach-service'
import { aiStartedRunsOf } from './ai-record-start-service'
import { offersToAi } from './reachable-steps-service'
import { rawTriggersOf } from './trigger-entries-service'

/**
 * No AI road reaches an `instance` action. Two rules, run beside the other
 * AI-access rules (`auth/ai-access-validation.ts`) in the same AppSchema
 * filter, whatever the host switch says: an app is often validated where the
 * switch is off.
 *
 *   - An action template or an automation offered with `aiAccess` must not
 *     reach an `instance` step at any depth: in a branch or a loop, through a
 *     `$ref` to another template or through an `automation/call`.
 *   - An automation started by a record event on a table an AI client can
 *     write (`ai-record-start-service`) is started by that client as surely as
 *     one offered to it, so it must not reach one either; and so is an
 *     `automation-failure` automation watching a run an AI client can start.
 *
 * "Reach" is `ai-instance-reach-service`'s reading, the one the MCP server
 * withholds tools by. Each rule answers its first refusal. Pure.
 */

type Raw = Readonly<Record<string, unknown>>

const listOf = (app: Raw, key: 'actions' | 'automations'): readonly Raw[] => {
  const list = app[key]
  return Array.isArray(list) ? list.filter(isRecord) : []
}

const describeOffer = (entity: AiOfferEntity): string =>
  `${entity.kind === 'template' ? 'Action template' : 'Automation'} '${entity.name}'`

const describeThrough = (reach: InstanceReach): string =>
  reach.through === undefined ? '' : ` through ${reach.through.kind} '${reach.through.name}'`

const offeredRefusal = (
  reachOf: (entity: AiOfferEntity) => InstanceReach | undefined,
  entity: AiOfferEntity
): string | undefined => {
  const reach = reachOf(entity)
  if (reach === undefined) return undefined
  return `${describeOffer(entity)} has aiAccess but reaches the instance step '${reach.step}' (instance/${reach.operator})${describeThrough(reach)}: no instance action can be offered to an AI client. Remove aiAccess, or start it from an automation only your team can run.`
}

const offeredEntities = (app: Raw): readonly AiOfferEntity[] => [
  ...listOf(app, 'actions')
    .filter((template) => offersToAi(template['aiAccess']))
    .map((template) => ({ kind: 'template' as const, name: String(template['name']) })),
  ...listOf(app, 'automations')
    .filter((automation) => offersToAi(automation['aiAccess']))
    .map((automation) => ({ kind: 'automation' as const, name: String(automation['name']) })),
]

/** Whether a trigger of `automation` is one an AI client may start it by without an offer. */
const startsWithoutOffer = (automation: Raw): boolean =>
  rawTriggersOf(automation).some(
    (trigger) => trigger['type'] === 'record' || trigger['type'] === 'automation-failure'
  )

const startedRefusal = (
  app: Raw,
  reachOf: (entity: AiOfferEntity) => InstanceReach | undefined
): string | undefined => {
  const reaching = listOf(app, 'automations').some(
    (automation) =>
      startsWithoutOffer(automation) &&
      reachOf({ kind: 'automation', name: String(automation['name']) }) !== undefined
  )
  if (!reaching) return undefined
  const started = aiStartedRunsOf(app)
  const reachOfName = (name: string) => reachOf({ kind: 'automation', name })
  const byRecord = started.byRecord.flatMap((entry) => {
    const reach = reachOfName(entry.name)
    return reach === undefined
      ? []
      : [
          `Automation '${entry.name}' starts on a record event on '${entry.table}', which an AI client can write (${entry.road}), and reaches the instance step '${reach.step}' (instance/${reach.operator})${describeThrough(reach)}: no instance action can be started by an AI client. Remove the write from the table's aiAccess, or start the operation from a trigger only your team can fire.`,
        ]
  })
  const byFailure = started.byFailure.flatMap((entry) => {
    const reach = reachOfName(entry.name)
    return reach === undefined
      ? []
      : [
          `Automation '${entry.name}' starts when '${entry.watched}' fails, which an AI client can start (${entry.road}), and reaches the instance step '${reach.step}' (instance/${reach.operator})${describeThrough(reach)}: no instance action can be started by an AI client. Watch only automations your team starts, or start the operation from a trigger only your team can fire.`,
        ]
  })
  return [...byRecord, ...byFailure][0]
}

/**
 * The first AI road to an `instance` step `app` declares, worded for the
 * decode error, or `true` when there is none.
 */
export const validateNoAiRoadToInstance = (app: unknown): true | string => {
  if (!isRecord(app)) return true
  const reachOf = instanceReachIndex(app)
  const offered = offeredEntities(app)
    .map((entity) => offeredRefusal(reachOf, entity))
    .find((message) => message !== undefined)
  return offered ?? startedRefusal(app, reachOf) ?? true
}
