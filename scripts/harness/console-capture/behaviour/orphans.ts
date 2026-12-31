/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a shot record still belongs to the CURRENT plan — and when it does
 * not, why. A run folder accumulates records across a campaign; when a
 * scenario is edited, split, retired or newly guarded, its old records stay on
 * disk. Reported, they would describe shots the plan no longer takes, so a
 * manifest (and `--reindex`) leaves them out and counts them per reason. Pure.
 */

import { unmetRequirement, type HostProfile } from './host-profile'
import { routeKindOfSlug, type HostScenarios } from './matrix'
import type { Scenario } from './scenario-schema'

export type OrphanReason =
  | 'scenario removed'
  | 'state removed'
  | 'dataset removed'
  | 'host excluded by requires'
  | 'item no longer walked'

export interface HostPlan {
  readonly scenarios: ReadonlyMap<string, Scenario>
  /** Absent when the host's profile could not be read: `requires` is then not judged. */
  readonly profile?: HostProfile
}

export type Plan = ReadonlyMap<string, HostPlan>

/** The states a scenario photographs — including the preset-named ones of a fault template. */
export const plannedStates = (scenario: Scenario): ReadonlySet<string> => {
  const states = scenario.steps.flatMap((step) => (step.kind === 'shot' ? [step.state] : []))
  if (scenario.faults === undefined) return new Set(states)
  const { faults } = scenario
  return new Set(
    states.flatMap((state) =>
      faults.map((preset) => (states.length === 1 ? preset : `${state}-${preset}`))
    )
  )
}

/** Why `record` is no longer planned on its host, or `undefined` when it is. */
export const orphanReasonOf = (
  record: {
    readonly host: string
    readonly scenario: string
    readonly state: string
    readonly dataset: 'empty' | 'seeded'
    readonly item?: string
  },
  plan: Plan
): OrphanReason | undefined => {
  const host = plan.get(record.host)
  const scenario = host?.scenarios.get(record.scenario)
  if (scenario === undefined) return 'scenario removed'
  if (!plannedStates(scenario).has(record.state)) return 'state removed'
  if (scenario.datasets !== undefined && !scenario.datasets.includes(record.dataset))
    return 'dataset removed'
  if (
    host?.profile !== undefined &&
    unmetRequirement(scenario.requires, host.profile, record.dataset) !== undefined
  )
    return 'host excluded by requires'
  if (
    scenario.forEach === 'consoleRoutes' &&
    scenario.routesInclude !== undefined &&
    record.item !== undefined &&
    !scenario.routesInclude.includes(routeKindOfSlug(record.item))
  )
    return 'item no longer walked'
  return undefined
}

/** The plan of the loaded hosts. */
export const planOf = (
  hosts: readonly {
    readonly host: string
    readonly sources: readonly HostScenarios[]
    readonly profile?: HostProfile
  }[]
): Plan =>
  new Map(
    hosts.map(({ host, sources, profile }) => [
      host,
      {
        scenarios: new Map(
          sources.flatMap((source) => source.file.scenarios.map((s) => [s.id, s] as const))
        ),
        ...(profile === undefined ? {} : { profile }),
      },
    ])
  )
