/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the configurations an app was started with say of the runs in its
 * history ({@link RunJudge}): each is read once, for every automation it
 * declares, and what they say is put together. One of them is enough to hold a
 * past run concerned.
 */

import { rawTriggersOf } from '@/domain/models/app/automations/trigger-entries-service'
import { NO_PLACES } from '@/domain/models/app/automations/unsaid-starting-data-service'
import {
  mayCarryPasswords,
  mergedSources,
  NO_SOURCES,
  passwordSourcesOf,
} from './account-password-sources'
import { mergedPlaces, startingPlacesOf } from './starting-places'
import { pastRunsOf } from './unfollowed-accounts'
import type {
  PastRuns,
  PasswordSources,
  RunJudge,
} from '@/application/ports/services/run-history-judge'
import type { App } from '@/domain/models/app'
import type { StartingPlaces } from '@/domain/models/app/automations/unsaid-starting-data-service'

/** What one configuration, or several together, say of one automation. */
export interface AutomationReading {
  readonly sources: PasswordSources
  readonly places: StartingPlaces
  readonly concerned: boolean
  readonly answering: ReadonlySet<string>
  /** Whether it handles failures: a run of it may quote what the one it tells hides. */
  readonly tells: boolean
}

export type Readings = ReadonlyMap<string, AutomationReading>

/** What the configurations kept say together. */
export interface KeptReadings {
  readonly readings: Readings
  /** When the oldest of them started; none when none was kept. */
  readonly since: Date | undefined
  /** One of them could not be read: it counts as holding every past run concerned. */
  readonly unreadable: boolean
  readonly appNames: readonly string[]
}

/** Nothing could be read of what was kept. */
export const NOTHING_KEPT: KeptReadings = {
  readings: new Map(),
  since: undefined,
  unreadable: true,
  appNames: [],
}

/** What `app` says of each automation it declares. */
export const readingsOf = (app: App): Readings =>
  new Map(
    (app.automations ?? []).map((automation) => {
      const { name } = automation
      // A configuration an earlier version kept may spell its trigger another way.
      const tells = rawTriggersOf(automation).some(({ type }) => type === 'automation-failure')
      const { concerned, answering } = pastRunsOf(app, name)
      const sources = passwordSourcesOf(app, name)
      const places = startingPlacesOf(app, name)
      return [name, { sources, places, concerned, answering: new Set(answering), tells }]
    })
  )

const merged = (one: AutomationReading, other: AutomationReading): AutomationReading => ({
  sources: mergedSources(one.sources, other.sources),
  places: mergedPlaces(one.places, other.places),
  concerned: one.concerned || other.concerned,
  answering: new Set([...one.answering, ...other.answering]),
  tells: one.tells || other.tells,
})

/** What several configurations say together. */
export const mergedReadings = (all: readonly Readings[]): Readings =>
  all.reduce<Readings>((sofar, readings) => {
    const added = [...readings].map(([name, reading]) => {
      const known = sofar.get(name)
      return [name, known === undefined ? reading : merged(known, reading)] as const
    })
    return new Map([...sofar, ...added])
  }, new Map())

const UNKNOWN: PastRuns = {
  concerned: true,
  answering: new Set(),
  declared: new Set(),
  unknown: true,
  places: NO_PLACES,
}

/** The judge of the runs of `app`, by what it says now and by what was `kept`. */
export const judgeFrom = (app: App, kept: KeptReadings): RunJudge => {
  const together = mergedReadings([kept.readings, readingsOf(app)])
  const pastRuns = (name: string, ranAt: number | undefined): PastRuns => {
    const reading = together.get(name)
    if (reading === undefined) return UNKNOWN
    const { concerned, answering, places } = reading
    const steps = { answering, declared: reading.sources.declared }
    // What it did then, nothing kept says: a password place still hides, an address one shows nothing.
    const unsure = { ...UNKNOWN, ...steps, places: { ...NO_PLACES, passwords: places.passwords } }
    if (!kept.readings.has(name)) return unsure
    if (kept.since === undefined || ranAt === undefined || ranAt < kept.since.getTime()) {
      return unsure
    }
    return kept.unreadable
      ? { ...UNKNOWN, ...steps, places }
      : { concerned, ...steps, unknown: false, places }
  }
  const isPlain = (name: string): boolean => {
    const reading = together.get(name)
    return (
      reading !== undefined &&
      !reading.tells &&
      !mayCarryPasswords(reading.sources) &&
      !pastRuns(name, kept.since?.getTime()).concerned
    )
  }
  const opens = [...together.values()].some(
    ({ sources, concerned }) => concerned || mayCarryPasswords(sources)
  )
  const { since, unreadable } = kept
  return {
    sourcesOf: (name) => together.get(name)?.sources ?? NO_SOURCES,
    placesOf: (name) => together.get(name)?.places ?? NO_PLACES,
    pastRunsOf: pastRuns,
    mayHaveOpened: (ranAt) =>
      opens || unreadable || since === undefined || ranAt === undefined || ranAt < since.getTime(),
    plain: [...together.keys()].filter(isPlain),
    since: kept.since,
    appNames: [...new Set([app.name, ...kept.appNames])],
  }
}
