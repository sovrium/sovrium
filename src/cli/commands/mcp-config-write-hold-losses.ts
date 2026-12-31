/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How each loss of a held write is named on its card, in English for the
 * answer and in French beside it for the window that speaks it
 * (`edit-operation-loss-words-service.ts`): what would be sent outside, what a
 * run would delete, change in bulk or shut out, what would open to anyone.
 */

import { WHAT_EACH_RUN_CARRIES } from '@/domain/models/app/automations/sent-place-words-service'
import { inBoth, type LossWords } from '@/domain/models/app/edit-operation-loss-words-service'
import type {
  OutsideSend,
  SentPlace,
} from '@/domain/models/app/automations/outside-sending-service'
import type { RunDeletion, RunEffect } from '@/domain/models/app/automations/run-deletion-service'
import type { RecordExposure } from '@/domain/models/app/record-exposure-service'

/** Each name once, the places as an answer lists them. */
const listed = (names: readonly string[]): string => [...new Set(names)].join(', ')

/** How a loss names a send: the records that leave, or the fixed message or request. */
export const sentLoss = (
  send: Pick<OutsideSend, 'way' | 'label' | 'table'> & { readonly fixed: boolean },
  places: readonly Pick<SentPlace, 'name' | 'french'>[]
): LossWords => {
  const carried = send.table === undefined ? WHAT_EACH_RUN_CARRIES.french : send.label
  const [fixed, fixedInFrench] =
    send.way === 'web'
      ? ['the same request', 'la même requête']
      : ['the same message', 'le même message']
  return inBoth(
    `${send.fixed ? fixed : send.label} sent to ${listed(places.map(({ name }) => name))}`,
    `${send.fixed ? fixedInFrench : carried}, à ${listed(places.map(({ name, french }) => french ?? name))}`
  )
}

/** What each effect of a run is called in French. */
const RUN_IN_FRENCH: Readonly<Record<RunEffect, (label: string) => string>> = {
  ban: (label) => label,
  change: (label) => `modification en masse (${label})`,
  delete: (label) => `suppression (${label})`,
}

/** What a run would delete, change in bulk or shut out. */
export const runLoss = ({
  does,
  label,
  french,
}: Pick<RunDeletion, 'does' | 'label' | 'french'>): LossWords => {
  const done = does === 'ban' ? '' : does === 'change' ? ' changed in bulk' : ' deleted'
  return inBoth(
    `${label}${done} each time it runs`,
    `${RUN_IN_FRENCH[does](french ?? label)} à chaque fois qu’elle tourne`
  )
}

const ACTIONS_IN_FRENCH: Readonly<Record<RecordExposure['action'], string>> = {
  see: 'voir',
  change: 'modifier',
  delete: 'supprimer',
}

/** What one opening is called, in business words. */
export const openedLoss = ({ field, label, action }: RecordExposure): LossWords => {
  if (field !== undefined) return inBoth(`${field.label} of ${label}`, `${field.label} (${label})`)
  if (action === 'see') return { what: label }
  return inBoth(
    `${label}, which anyone could ${action}`,
    `${label}, que n’importe qui pourrait ${ACTIONS_IN_FRENCH[action]}`
  )
}
