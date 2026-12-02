/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { timeLimitAmount, timeLimitMillis } from '@/domain/models/app/forms/form-availability-flow'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import type { Form } from '@/domain/models/app/forms'
import type { Languages } from '@/domain/models/app/languages'

/** The start a timed form's page was served with: the signed start, and the time left (ms). */
export interface FormClockStamp {
  readonly started: string
  readonly remainingMs: number
}

/** What the time-limit block draws, in the page language. */
export interface FormTimeLimitView {
  readonly limitMs: number
  readonly sentence: string
  readonly timerLabel: string
  readonly fiveLeft: string
  readonly oneLeft: string
  readonly upSent: string
  readonly clock?: FormClockStamp
}

/** `m:ss`, as the timer reads. */
export const formatTimeLeft = (ms: number): string => {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** The sentence under the title: how long the respondent has. */
const limitSentence = (limitMs: number, lang: string, languages: Languages | undefined): string => {
  const { amount, unit } = timeLimitAmount(limitMs)
  const key =
    unit === 'hour'
      ? amount === 1
        ? 'form.timeLimitHour'
        : 'form.timeLimitHours'
      : amount === 1
        ? 'form.timeLimitMinute'
        : 'form.timeLimitMinutes'
  return resolveInterpreterString(key, lang, languages).split('{count}').join(String(amount))
}

/** The time-limit block of a timed form, worded; `undefined` for an untimed form. */
export const formTimeLimitView = (
  form: Readonly<Form>,
  lang: string,
  languages: Languages | undefined,
  clock: FormClockStamp | undefined
): FormTimeLimitView | undefined => {
  const limitMs = timeLimitMillis(form.availability?.timeLimit)
  if (limitMs === undefined) return undefined
  const word = (key: string): string => resolveInterpreterString(key, lang, languages)
  return {
    limitMs,
    sentence: limitSentence(limitMs, lang, languages),
    timerLabel: word('form.timeLeft'),
    fiveLeft: word('form.timeLeftFive'),
    oneLeft: word('form.timeLeftOne'),
    upSent: word('form.timeUpSent'),
    ...(clock === undefined ? {} : { clock }),
  }
}
