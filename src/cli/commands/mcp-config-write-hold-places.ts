/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a whole file changes of what runs or sends by itself
 * (`self-running-change-service.ts`), and the sentences a held write's card
 * says of it: each place changed and what it was found to do (where it
 * reaches, what it starts, which channel it turns on, which agent runs on its
 * own), then what would stop, then the names. Every text the file wrote is
 * shown on one line, cut short and quoted.
 */

import {
  changedAutomations,
  changedReusableActions,
} from '@/domain/models/app/automations/outside-sending-service'
import { inBoth } from '@/domain/models/app/edit-operation-loss-words-service'
import {
  agentReaches,
  channelsTurnedOn,
  selfRunningChanges,
  type AgentReach,
  type ChannelTurnedOn,
  type SelfRunningChange,
} from '@/domain/models/app/self-running-change-service'
import {
  plainText,
  quoted,
  type ChangedRunner,
  type ChangedRunners,
  type HeldLoss,
} from './mcp-config-write-hold-words'
import type { App } from '@/domain/models/app'

/** What a whole file changes of what runs or sends by itself. */
export interface PlaceFindings {
  /** The automations and reusable actions added or changed, as the readings name them. */
  readonly runners: ChangedRunners
  /** Every other change outside the places that describe, removals of automations included. */
  readonly changes: readonly SelfRunningChange[]
  readonly agents: readonly AgentReach[]
  readonly channels: readonly ChannelTurnedOn[]
}

/** Whether a whole file changes anything outside the places that describe the app. */
export const changesAnything = ({ runners, changes }: PlaceFindings): boolean =>
  runners.automations.length + runners.reusableActions.length + changes.length > 0

/** The changes a whole file makes outside the places known only to describe the app. */
export const placeFindingsOf = (before: App | undefined, candidate: App): PlaceFindings => {
  const inputs = { before, candidate }
  const earlier = new Set((before?.automations ?? []).map((automation) => automation.name))
  const runners: ChangedRunners = {
    automations: changedAutomations(inputs).map(([name]) => ({ name, added: !earlier.has(name) })),
    reusableActions: changedReusableActions(inputs),
  }
  // Automations and reusable actions added or changed are named by their readings above.
  const changes = selfRunningChanges(inputs).filter(
    (change) =>
      !(change.place === 'automations' || change.place === 'actions') || change.does === 'removed'
  )
  return { runners, changes, agents: agentReaches(inputs), channels: channelsTurnedOn(inputs) }
}

/** How each place names one of its items. */
const PLACE_WORDS: Readonly<Record<string, string>> = {
  automations: 'automation',
  actions: 'reusable action',
  agents: 'agent',
  connections: 'connection',
  env: 'variable',
  tables: 'table',
  forms: 'form',
  pages: 'page',
  notifications: 'notification settings',
  auth: 'sign-in settings',
  buckets: 'bucket',
  components: 'component template',
}

/** The same places in French, each with its article. */
const PLACES_IN_FRENCH: Readonly<Record<string, string>> = {
  automations: 'l’automatisation',
  actions: 'l’action réutilisable',
  agents: 'l’agent',
  connections: 'la connexion',
  env: 'la variable',
  tables: 'la table',
  forms: 'le formulaire',
  pages: 'la page',
  notifications: 'les réglages des notifications',
  auth: 'les réglages de connexion',
  buckets: 'l’espace de fichiers',
  components: 'le modèle de composant',
}

const DOES_IN_FRENCH: Readonly<Record<SelfRunningChange['does'], string>> = {
  added: 'ajout',
  changed: 'changement',
  removed: 'retrait',
}

/** One change as a card names it: "the agent "helper", added". */
const changeLoss = (change: SelfRunningChange): HeldLoss => {
  const place = PLACES_IN_FRENCH[change.place] ?? `les réglages « ${change.place} »`
  const shown = change.title ?? change.name
  const inFrench = shown === undefined ? place : `${place} « ${plainText(shown)} »`
  return {
    ...inBoth(`${named(change)}, ${change.does}`, `${inFrench} (${DOES_IN_FRENCH[change.does]})`),
    count: null,
  }
}

/** "the agent "helper"", "the sign-in settings". */
const named = ({ place, name, title }: SelfRunningChange): string => {
  const word = PLACE_WORDS[place] ?? `"${place}" settings`
  const shown = title ?? name
  return shown === undefined ? `the ${word}` : `the ${word} ${quoted(shown)}`
}

/** What the place would now reach, by its kind. */
const reachSentence = (change: SelfRunningChange): string | undefined => {
  if (change.addresses.length === 0 || change.does === 'removed') return undefined
  const where = change.addresses
    .slice(0, 3)
    .map((address) => quoted(address))
    .join(', ')
  if (change.place === 'env')
    return `The variable ${quoted(change.name ?? '')} would now hold ${where}.`
  if (change.place === 'tables')
    return `${capital(named(change))} would post its records to ${where} by itself.`
  return `${capital(named(change))} would now reach ${where}.`
}

const capital = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

/** What a starter in a page, a form or a table would start. */
const startSentence = (change: SelfRunningChange): string | undefined =>
  change.starts.length === 0
    ? undefined
    : `${capital(named(change))} would start the automation ${change.starts.map((name) => quoted(name)).join(', ')}.`

/** What an agent added or changed would do by itself. */
const agentSentence = ({ name, scheduled, outside, handedBy }: AgentReach): string => {
  const doing = [
    ...(scheduled ? ['run on its own schedule'] : []),
    ...(outside.length > 0
      ? [
          `reach outside the app (${outside
            .slice(0, 3)
            .map((tool) => plainText(tool))
            .join(', ')})`,
        ]
      : []),
  ]
  const hands =
    handedBy.length > 0
      ? `; the automation ${handedBy
          .slice(0, 2)
          .map((each) => quoted(each))
          .join(', ')} hands it records`
      : ''
  const what = doing.length > 0 ? ` would ${doing.join(' and ')}` : ' would act for an automation'
  return `The agent ${quoted(name)}${what}${hands}.`
}

/** The sentences of what was found a whole file's places would do by themselves. */
export const placeSentences = (findings: PlaceFindings): readonly string[] => {
  const removed = findings.changes.filter((change) => change.does === 'removed')
  return [
    ...findings.changes.flatMap((change) => [reachSentence(change), startSentence(change)]),
    ...findings.agents.map(agentSentence),
    ...findings.channels.map(
      ({ kind, channel }) =>
        `Notifications of ${quoted(kind)} would be sent by ${plainText(channel)} too.`
    ),
    ...(removed.length > 0
      ? [`Would stop: ${removed.slice(0, 3).map(named).join(', ')}${more(removed.length, 3)}.`]
      : []),
  ].filter((sentence): sentence is string => sentence !== undefined)
}

const more = (count: number, shown: number): string =>
  count > shown ? ` and ${String(count - shown)} more` : ''

/** "Changed: the agent "a", the connection "b" and 38 more." */
export const placeNames = (findings: PlaceFindings): readonly string[] =>
  (['added', 'changed'] as const).flatMap((does) => {
    const changes = findings.changes.filter((change) => change.does === does)
    return changes.length === 0
      ? []
      : [
          `${capital(does)}: ${changes.slice(0, 3).map(named).join(', ')}${more(changes.length, 3)}.`,
        ]
  })

const moreChanges = (left: number): HeldLoss => ({
  ...inBoth(`${String(left)} more changes`, `${String(left)} autres changements`),
  count: null,
})

/** The losses of what changed when the readings found nothing, each about an unknown number. */
export const unreadLosses = (findings: PlaceFindings): readonly HeldLoss[] => {
  const runnerLoss =
    (place: 'automations' | 'actions') =>
    ({ name, added }: ChangedRunner): HeldLoss =>
      changeLoss({
        place,
        name,
        does: added ? 'added' : 'changed',
        title: undefined,
        addresses: [],
        starts: [],
      })
  const automations = findings.runners.automations.map(runnerLoss('automations'))
  const actions = findings.runners.reusableActions.map(runnerLoss('actions'))
  const others = findings.changes.map(changeLoss)
  const all = [...automations, ...(automations.length > 0 ? [] : actions), ...others]
  return all.length > 5 ? [...all.slice(0, 4), moreChanges(all.length - 4)] : all
}
