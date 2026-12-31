/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a run another run started hides: all that the run its row names hides, and so on
 * back to the first of them, or to the tenth.
 *
 * What it was handed was made from what that run read. Each text of it is looked for on the
 * row of the run that handed it: it reads as it does there. A run that completed keeps `***`
 * in place of its password, so a text it handed on whole is found by the sentence around the
 * three stars, and what stood there is hidden wherever the started run says it again.
 *
 * A text nothing on that row explains is hidden whole, and so is every text handed once a
 * run on the way has left the history, does not hold what started it, or is one too many.
 */

import { hiddenPartsOf, saidLengthOf } from '@/domain/models/app/automations/masked-copy-service'
import { RELAY_MAX_HOPS, parseRelay } from '@/domain/models/app/automations/run-relay-service'
import { holdsStartingData } from '@/domain/models/app/automations/stored-trigger-body-service'
import {
  hasRunEnded,
  isRunPaused,
} from '@/domain/models/app/automations/trigger/trigger-history-service'
import { textsOf } from '@/domain/models/app/automations/unsaid-starting-data-service'
import {
  heldPasswords,
  maskPasswords,
  type HeldPasswords,
  type KeptStep,
} from './account-passwords'
import { handedTextsOf } from './handed-by-run'
import { SECRET_MASK } from './secret-props'
import { failureToldIn } from './told-failure'
import {
  hidesNothing,
  keptBy,
  maskOfRun,
  maskShown,
  mayHoldPassword,
  type JudgedRun,
  type RunMask,
} from './unsaid-run'
import type { RunJudge } from '@/application/ports/services/run-history-judge'

/** A run as it is judged with those that led to it: its row, and its steps when they are needed. */
export interface RunInHand extends JudgedRun {
  /** The raw column that names the run that started it. */
  readonly relay: unknown
  /** Where it stands, when its row says; a run that has not ended has not written its steps. */
  readonly status?: string | undefined
  readonly steps: readonly KeptStep[]
  /** Its steps are needed and cannot be read: nothing judges it. */
  readonly unread?: boolean
}

/** The runs in hand, by id. */
export type RunsInHand = ReadonlyMap<string, RunInHand>

/** The shortest part of a text hidden where a run says a part of it alone. */
const PART_LENGTH = 8

/** `texts`, and each part of them a run may say alone. */
const withParts = (texts: readonly string[]): readonly string[] =>
  texts.flatMap((text) => [text, ...text.split(/\s+/).filter((part) => part.length >= PART_LENGTH)])

/**
 * The run whose hidden texts `run` hides too, by id: the one its row names, or the one an
 * earlier version told it of. None in an app where no run may have held a password.
 */
export const starterOf = (
  judge: RunJudge,
  { relay, ranAt, word, triggerData }: Pick<RunInHand, 'relay' | 'ranAt' | 'word' | 'triggerData'>
): string | undefined => {
  if (!judge.mayHaveOpened(ranAt)) return undefined
  const named = parseRelay(relay)
  if (named !== undefined) return 'run' in named ? named.run : undefined
  return word.follows === undefined ? failureToldIn(triggerData)?.runId : undefined
}

/**
 * Whether a run goes on, its last steps not on its row yet, and holds its passwords on it:
 * they are followed to what started it, and hidden by their value.
 */
const isStillWriting = ({ status, word }: RunInHand): boolean =>
  status !== undefined && !hasRunEnded(status) && !isRunPaused(status) && word.follows === true

/** `own`, with all that was handed hidden but the texts `shows`. */
const hiddenWhole = (
  own: RunMask,
  run: RunInHand,
  shows: ReadonlySet<string>,
  tells?: RunMask
): RunMask => {
  const texts = handedTextsOf(run.triggerData).filter((text) => !shows.has(text))
  const hidden: HeldPasswords = new Set([
    ...(tells?.hidden ?? []),
    ...heldPasswords(withParts(texts)),
  ])
  return {
    ...own,
    handed: shows,
    tells: { passwords: hidden, hidden, ...(tells?.tells && { tells: tells.tells }) },
  }
}

/** What the texts of a recorded run say, as its row holds them and as `mask` shows them. */
const saidBy = ({ triggerData, error, steps }: RunInHand, mask: RunMask) => {
  const held = [triggerData, error, steps]
  const texts = new Set([...textsOf(held), ...textsOf(maskShown(held, mask))])
  const copies = [...texts]
    .filter((text) => text.includes(SECRET_MASK))
    .toSorted((one, other) => saidLengthOf(other) - saidLengthOf(one))
  return { texts, copies }
}

/** What `text` hides by the copy of it among `copies`; `undefined` when there is none. */
const hiddenIn = (text: string, copies: readonly string[]): readonly string[] | undefined =>
  copies
    .map((copy) => ({ copy, parts: hiddenPartsOf(copy, text) }))
    .find(
      ({ copy, parts }) => parts !== undefined && maskPasswords(text, heldPasswords(parts)) === copy
    )?.parts

/**
 * What `texts`, made by the run `by` from what it held, hide besides what `mask` hides of
 * it, and which of them its row says: nothing judges the others.
 */
export const judgedByRow = (texts: readonly string[], by: RunInHand, mask: RunMask) => {
  const said = saidBy(by, mask)
  const read = texts.map((text) => {
    const parts =
      said.texts.has(text) ||
      said.texts.has(maskShown(text, mask)) ||
      maskShown(text, mask) === SECRET_MASK
        ? []
        : hiddenIn(text, said.copies)
    return { text, parts }
  })
  return {
    hidden: read.flatMap(({ parts }) => parts ?? []),
    judged: new Set(read.flatMap(({ text, parts }) => (parts === undefined ? [] : [text]))),
    unjudged: read.flatMap(({ text, parts }) => (parts === undefined ? [text] : [])),
  }
}

/** A run that led to another: its row, and what it hides. */
interface Starter {
  readonly row: RunInHand
  readonly mask: RunMask
}

/** `own`, with `tells` hidden too when it hides anything. */
const telling = (own: RunMask, tells: RunMask): RunMask =>
  hidesNothing(tells) ? own : { ...own, tells }

/** `own`, with each text `run` was handed hidden as the row of its starter says it. */
const asItsRowSays = (own: RunMask, run: RunInHand, { row, mask }: Starter): RunMask => {
  const { hidden, judged, unjudged } = judgedByRow(handedTextsOf(run.triggerData), row, mask)
  const besides = new Set([...mask.hidden, ...heldPasswords(withParts([...hidden, ...unjudged]))])
  const tells = { ...mask, hidden: besides }
  return unjudged.length > 0 ? { ...own, handed: judged, tells } : telling(own, tells)
}

/** `own`, the mask of `run`, with what the run `starter` that started it hides. */
const withStarter = (judge: RunJudge, own: RunMask, run: RunInHand, starter: Starter): RunMask => {
  const { row, mask } = starter
  const mayHold = mayHoldPassword(judge, row)
  if (!mayHold && hidesNothing(mask)) return own
  // Its row does not hold what it was handed either: nothing tells it from the rest.
  if (!holdsStartingData(run.triggerData)) return { ...own, keeps: keptBy(run) }
  const shows = mask.keeps ?? mask.handed
  if (shows !== undefined) return hiddenWhole(own, run, shows, mask)
  return mayHold && !isStillWriting(row) ? asItsRowSays(own, run, starter) : telling(own, mask)
}

/** `own`, the mask of `run`, when the run that started it is out of reach. */
const withoutStarter = (judge: RunJudge, own: RunMask, run: RunInHand): RunMask => {
  const told = failureToldIn(run.triggerData)
  // The failure of a run that held no password, and that no run started, is read whole.
  if (told !== undefined && !told.startedByAnother && !mayHoldPassword(judge, told)) return own
  return holdsStartingData(run.triggerData)
    ? hiddenWhole(own, run, new Set())
    : { ...own, keeps: keptBy(run) }
}

/** What `run` hides, those of `inHand` that led to it included; `hops` more are followed. */
export const maskAmong = (
  judge: RunJudge,
  run: RunInHand,
  inHand: RunsInHand,
  hops = RELAY_MAX_HOPS
): RunMask => {
  const judged = maskOfRun(judge, run, run.steps)
  const own = run.unread === true ? { ...judged, keeps: keptBy(run) } : judged
  const id = starterOf(judge, run)
  if (id === undefined || own.keeps !== undefined) return own
  const row = hops > 0 ? inHand.get(id) : undefined
  return row === undefined
    ? withoutStarter(judge, own, run)
    : withStarter(judge, own, run, { row, mask: maskAmong(judge, row, inHand, hops - 1) })
}
