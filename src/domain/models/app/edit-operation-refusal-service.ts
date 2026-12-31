/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a change the app would not start with says (`would-break-app`).
 *
 * A small model reads the summary and a person hears it, so it says, in their
 * words, what the change touched, then one next step: the one thing to tell
 * the person. Never an option name, a file excerpt or the engine's error, and
 * never "try it another way" with nothing to try. A change the planner can see
 * would not fit the app (a person detail where nobody signs in, a rule nobody
 * could pass) is answered before the write, so it never reaches this wording.
 */

import { listWords } from './edit-operation-plan-service'
import type { AppPart } from '@/domain/models/api/config'

/** ` of <kind of thing>` when a part belongs to one, else nothing. */
const ofEntity = (part: AppPart): string => (part.entity === undefined ? '' : ` of ${part.entity}`)

/** Each kind of part, as the person names it. */
const PART_WORDS: Readonly<Record<AppPart['kind'], (part: AppPart) => string>> = {
  field: (part) => `the detail ${part.name}${ofEntity(part)}`,
  entity: (part) => part.name,
  access: (part) => `who may use ${part.name}${ofEntity(part)}`,
  page: (part) => `the page ${part.name}`,
  label: (part) => `the name ${part.name}${ofEntity(part)}`,
  automation: (part) => `the automation ${part.name}`,
  'sign-in': () => 'sign-in',
}

/** One part of the app, as the person names it. */
const partWords = (part: AppPart): string => PART_WORDS[part.kind](part)

/** "this change to …", naming what it touched; "this change" when it names nothing. */
export const changeWords = (touched: readonly AppPart[]): string =>
  touched.length === 0 ? 'this change' : `this change to ${listWords(touched.map(partWords))}`

const AS_ASKED = 'It could not be made as asked.'

/**
 * The summary of a change the app would not start with, nothing written;
 * `touched` is what the change would have added or changed.
 */
export const wouldBreakSummary = (touched: readonly AppPart[]): string =>
  `The app would not start with ${changeWords(touched)}, so nothing was written. ${AS_ASKED}`

/** What the file holds once a running app refused a change already written. */
export type RefusedLiveFileNow = 'previous' | 'saved-since' | 'refused-change'

/**
 * The summary of a change the running app refused after it was written: it
 * never says the change was taken back unless the previous version is back.
 */
export const refusedLiveSummary = (
  fileNow: RefusedLiveFileNow,
  touched: readonly AppPart[]
): string => {
  const change = changeWords(touched)
  switch (fileNow) {
    case 'previous':
      return `The running app refused ${change}, so it was taken back and nothing changed. ${AS_ASKED}`
    case 'saved-since':
      return `The running app refused ${change}. The file was saved again since, so it was left as saved, to be checked before another change.`
    case 'refused-change':
      return `The running app refused ${change} and it could not be taken back: the app's file still holds it. The previous version can be restored from the app's history.`
  }
}
