/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One observation window around one action — a clicked item OR a submitted
 * form — so both are judged on the same evidence by the same functions.
 *
 * `startObservation` rests the pointer in the corner, reads the landmarks,
 * takes the `before` shot, notes the focus for a skip link and opens a fresh
 * signal window; the caller acts; `finishObservation` waits up to three
 * seconds for the page to move, settles, reads the landmarks again, takes the
 * `after` shot and reduces everything to the diff and the signals with their
 * `why` (`action-signals.ts`). `observedVerdict` is `verdictOf` over both.
 *
 * Plain async.
 */

import { writeFileSync } from 'node:fs'
import { trackRequests, waitForSettled } from '../page-settle'
import { signalReasonsOf, type ActionSignals } from './action-signals'
import {
  diffLandmarks,
  verdictOf,
  type LandmarkDiff,
  type Landmarks,
  type Verdict,
} from './dom-diff'
import { readLandmarks } from './explore-dom'
import { focusedElementOf, type SignalRecorder } from './explore-signals'
import { pixelDiffRatio } from './pixel-diff'
import type { ItemSignals } from './explore-record'
import type { Page } from '@playwright/test'

const OUTCOME_WAIT_MS = 3000
const POLL_MS = 150

/** Wait for the page's requests to settle. */
export const settle = async (page: Page, label: string): Promise<void> => {
  const tracker = trackRequests(page)
  try {
    await waitForSettled(tracker, label)
  } finally {
    tracker.dispose()
  }
}

/** Wait up to three seconds for the page to move; returns as soon as it does. */
const waitForOutcome = async (page: Page, before: string): Promise<void> => {
  const deadline = Date.now() + OUTCOME_WAIT_MS
  while (Date.now() < deadline) {
    const now = JSON.stringify(await readLandmarks(page).catch(() => ({})))
    if (now !== before) return
    await new Promise((done) => setTimeout(done, POLL_MS))
  }
}

/** A viewport shot, written to `file` when given; `undefined` when it failed. */
const shoot = async (page: Page, file: string | undefined): Promise<Buffer | undefined> => {
  const png = await page.screenshot({ animations: 'disabled' }).catch(() => undefined)
  if (png !== undefined && file !== undefined) writeFileSync(file, png)
  return png
}

export interface ObservationStart {
  readonly landmarks: Landmarks
  readonly png: Buffer | undefined
  readonly skipLink: boolean
  readonly focusBefore?: string
}

export interface Observation {
  readonly after: Landmarks
  readonly diff: LandmarkDiff
  readonly signals: ItemSignals
}

/** Before the action. The pointer rests in the corner, so a hover style never reads as a change. */
export const startObservation = async (
  page: Page,
  recorder: SignalRecorder,
  options: { readonly skipLink: boolean; readonly shotFile?: string }
): Promise<ObservationStart> => {
  await page.mouse.move(0, 0)
  const landmarks = await readLandmarks(page)
  const png = await shoot(page, options.shotFile)
  const focusBefore = options.skipLink ? await focusedElementOf(page) : undefined
  await recorder.reset()
  return {
    landmarks,
    png,
    skipLink: options.skipLink,
    ...(focusBefore === undefined ? {} : { focusBefore }),
  }
}

/** After the action: wait, settle, read, shoot, and gather the signals with their `why`. */
export const finishObservation = async (
  page: Page,
  recorder: SignalRecorder,
  start: ObservationStart,
  options: { readonly label: string; readonly shotFile?: string }
): Promise<Observation> => {
  await waitForOutcome(page, JSON.stringify(start.landmarks))
  await settle(page, options.label)
  const after = await readLandmarks(page)
  const focusTarget = start.skipLink ? await focusedElementOf(page) : undefined
  await page.mouse.move(0, 0)
  const png = await shoot(page, options.shotFile)
  const observed: ActionSignals = {
    ...(await recorder.read()),
    pixelDiff: start.png === undefined || png === undefined ? null : pixelDiffRatio(start.png, png),
    ...(focusTarget === undefined ? {} : { focusTarget }),
  }
  const why = signalReasonsOf(start.landmarks.url, observed, start.skipLink, start.focusBefore)
  return { after, diff: diffLandmarks(start.landmarks, after), signals: { ...observed, why } }
}

/** The verdict of an observation: `verdictOf` over the diff, the traffic and the `why`. */
export const observedVerdict = (
  observation: Observation,
  traffic: { readonly requests: number; readonly serverErrors: number; readonly pageErrors: number }
): Verdict => verdictOf({ diff: observation.diff, ...traffic, reasons: observation.signals.why })
