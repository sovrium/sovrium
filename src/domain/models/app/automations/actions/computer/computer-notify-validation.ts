/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { holdsTemplate } from '../../open-trigger-service'
import { describeThrough, type ReachedStep } from '../../reachable-steps-service'
import { stepRootsOf, type StepRoot } from '../../step-roots-service'
import { MAX_COMPUTER_NOTIFY_TITLE_LENGTH } from './notify'

/**
 * What a `computer/notify` step may not be written with, refused at
 * validation ([internal ref] D5 limits): a title written as plain text over 100
 * characters. Such a title would be cut on every run, so the author is told
 * before the app starts; a title built from run data is cut when it is shown
 * and never refused, since run data must never fail a notification.
 *
 * The title and the body may hold templates in every automation, one anyone
 * may start included ([internal ref] D6): they are text shown, never a place
 * reached. `computer/keepAwake` takes no props, so it has nothing to judge.
 *
 * Every step a root can run is judged as part of it (`reachable-steps-service`),
 * and each message names the root, the step and the limit. Pure.
 */

type RawRecord = Readonly<Record<string, unknown>>

const isNotifyStep = (step: RawRecord): boolean =>
  step['type'] === 'computer' && step['operator'] === 'notify'

const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** The refusal of one reached notify step, or `undefined` when its title is within the limit. */
const titleRefusal = (root: StepRoot, { step, through }: ReachedStep): string | undefined => {
  const props = isRecord(step['props']) ? step['props'] : {}
  const { title } = props
  if (typeof title !== 'string' || holdsTemplate(title)) return undefined
  const { length } = [...title]
  if (length <= MAX_COMPUTER_NOTIFY_TITLE_LENGTH) return undefined
  const where = `${capitalised(root.label)}, step '${String(step['name'] ?? '(unnamed)')}'${describeThrough(through)}`
  return `${where}: the notification title is written with ${String(length)} characters, and a title written as plain text holds at most ${String(MAX_COMPUTER_NOTIFY_TITLE_LENGTH)}. Shorten it, and put the rest in the body.`
}

/**
 * Refuse every `computer/notify` step whose title is written as plain text
 * longer than the title's limit.
 *
 * @returns one message per refused step, empty when every title fits
 */
export function validateComputerNotifySteps(config: unknown): readonly string[] {
  if (!isRecord(config)) return []
  const messages = stepRootsOf(config, isNotifyStep).flatMap((root) =>
    root.steps
      .filter((reached) => isNotifyStep(reached.step))
      .flatMap((reached) => {
        const refusal = titleRefusal(root, reached)
        return refusal === undefined ? [] : [refusal]
      })
  )
  return [...new Set(messages)]
}
