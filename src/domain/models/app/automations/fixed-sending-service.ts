/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a whole file's automations send outside the app without reading the run:
 * an email, a text or a web request whose every word is written in the config
 * (a fixed message, one attaching a file of `assets`), which
 * `outside-sending-service.ts` leaves out since it carries no record. And
 * whether nothing an app runs by itself can leave it, the one case where a held
 * write's card may say so.
 */

import {
  appStepsOf,
  callsUnnamed,
  changedAutomations,
  fillsFromRun,
  placesOf,
  recordsOf,
  stepNameOf,
  stepsOf,
  wayOf,
  type AppSteps,
  type OutsideSend,
} from './outside-sending-service'
import { stepPairOf, stepReachOf } from './step-reach-service'
import type { App } from '@/domain/models/app'

type Node = Readonly<Record<string, unknown>>

/** A send whose words are the same at every run: it carries no record. */
export type FixedSend = OutsideSend & { readonly fixed: true }

/**
 * Every fixed email, text and web request of the automations a candidate adds
 * or changes, followed through the reusable actions and the automations they
 * run. An email or a text to the record's own address is left out, as one
 * filled from the run is. Any other fixed step cannot be read as a send from
 * here: it is not named, and {@link staysInsideTheApp} says no of it.
 */
export const findFixedSends = (inputs: {
  readonly before: unknown
  readonly candidate: App
}): readonly FixedSend[] => {
  const { candidate } = inputs
  const read = appStepsOf(candidate)
  return changedAutomations(inputs).flatMap(([automation, node]) => {
    const steps = stepsOf(read, node) ?? []
    const { table } = recordsOf(node, steps)
    return steps.flatMap((step): readonly FixedSend[] => {
      const way = wayOf(candidate, step)
      if (way === undefined || way === 'step' || fillsFromRun(step, way)) return []
      const places = placesOf(candidate, table, step, way)
      if (places.length === 0) return []
      const nothingCarried = { table: undefined, where: undefined, label: '', details: [] }
      return [{ automation, way, step: stepNameOf(step), places, ...nothingCarried, fixed: true }]
    })
  })
}

/** Whether a step works inside the app only, or starts an automation read with the others. */
const isInside = (read: AppSteps, step: Node): boolean =>
  stepPairOf(step) === 'automation/call'
    ? !callsUnnamed(read, step)
    : stepReachOf(step) === 'inside'

/**
 * Whether nothing the app runs by itself can leave it: every step of every
 * automation and reusable action is of a kind that stays inside, and no table
 * has a webhook. All of them are read, not only the ones a change touches,
 * since a record one automation writes may start another. Anything not known to
 * stay inside is a no.
 */
export const staysInsideTheApp = (app: App): boolean => {
  const read = appStepsOf(app)
  const lists = [
    ...[...read.index.automations.values()].map((automation) => stepsOf(read, automation)),
    ...[...read.index.templates.values()].map((template) =>
      read.walker.fromTemplate(template).map(({ step }) => step)
    ),
  ]
  return (
    !(app.tables ?? []).some((table) => (table.webhooks ?? []).length > 0) &&
    lists.every((steps) => steps?.every((step) => isInside(read, step)) === true)
  )
}
