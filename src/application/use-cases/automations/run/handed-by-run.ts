/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a run was handed by the run that started it, apart from what the engine says of
 * that run: the input of a call, the error a failure handler is told, or all that a
 * request the app sent itself carries.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  requestLineOf,
  textsOf,
} from '@/domain/models/app/automations/unsaid-starting-data-service'
import { failureToldIn, SAID_OF_A_FAILURE } from './told-failure'

type Values = Readonly<Record<string, unknown>>

/** The values a run was started with that another run handed it, by their names. */
const handedOf = (triggerData: Values): Values => {
  const failure = failureToldIn(triggerData) !== undefined
  const line = requestLineOf(triggerData)
  // A call hands its input; the engine says the rest: who called, and how deep.
  const called = !Object.hasOwn(line, 'method') && Object.hasOwn(triggerData, 'input')
  const held = failure ? (triggerData['body'] as Values) : triggerData
  return Object.fromEntries(
    Object.entries(held).filter(([key]) => {
      if (failure) return !SAID_OF_A_FAILURE.has(key)
      return called ? key === 'input' : !Object.hasOwn(line, key)
    })
  )
}

/** `triggerData` with `shown` applied to each value another run handed it. */
export const withHanded = <T>(triggerData: T, shown: (value: unknown) => unknown): T => {
  if (!isRecord(triggerData)) return triggerData
  const handed = Object.fromEntries(
    Object.entries(handedOf(triggerData)).map(([key, value]) => [key, shown(value)])
  )
  return failureToldIn(triggerData) === undefined
    ? { ...triggerData, ...handed }
    : { ...triggerData, body: { ...(triggerData['body'] as Values), ...handed } }
}

/** Every text and number another run handed `triggerData`. */
export const handedTextsOf = (triggerData: unknown): readonly string[] =>
  isRecord(triggerData) ? textsOf(handedOf(triggerData)) : []
