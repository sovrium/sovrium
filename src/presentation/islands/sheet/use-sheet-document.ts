/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The document a sheet island shows, and the queue of batches it sends.
 *
 * A gesture's batch is applied locally first, with the server's module and
 * ceilings: refused there, it is announced and never sent. Otherwise it is
 * shown at once and queued; batches leave one at a time, each made on the last
 * version the server answered. On a 409, a batch that only writes or clears
 * cells is sent again as it was after a random 50 to 250 ms, up to five times;
 * then, and at once for any other batch, the document is read again and the
 * batches still queued are replayed on it. A batch the server refuses is
 * dropped and its reason announced. A goal seek is never applied locally: the
 * server computes it, and the island takes the cells of its answer; nor is it
 * replayed after a reload, since it would be solved from a value the person
 * never saw: it is dropped and its gesture hears the conflict. The
 * gesture that sent a batch may hear its answer (`answered`), and say a
 * refusal itself. A batch that needs the engine chunk before it has loaded
 * waits for it under `Saving…`, with every batch after it, in order
 * (`sheet-engine-queue.ts`); a failed load keeps them waiting and says the
 * save failed, and the next change loads again.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import {
  readSheetDocument,
  sendSheetBatch,
  type BatchAnswer,
  type SheetTarget,
} from './sheet-client'
import {
  applyLocally,
  isContentOnly,
  loadSheetEngine,
  storedAfter,
  type Batch,
} from './sheet-edits'
import { writesIntoWaitingMerge } from './sheet-engine-queue'
import { saveStatusAfter, type SaveEvent, type SaveStatus } from './sheet-save-status'
import { refusalNoticeOf, type SheetWords } from './sheet-words'
import { drawnWhileWaiting, useEngineWait, type EngineWait } from './use-sheet-engine-wait'
import type { SheetLimits } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-batch-service'
import type { SheetDocument } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field-document'

/** How many times a content batch answered 409 is sent again before the document is reloaded. */
export const SHEET_RESENDS = 5

/** How many reloads one batch may take before it is given up. */
const SHEET_RELOADS = 3

/** What a 409 leads to: the same batch again after `waitMs`, or a reload and a replay. */
export const conflictPlan = (
  operations: Batch,
  resends: number,
  random: () => number = Math.random
): { readonly kind: 'resend'; readonly waitMs: number } | { readonly kind: 'reload' } =>
  isContentOnly(operations) && resends < SHEET_RESENDS
    ? { kind: 'resend', waitMs: 50 + Math.floor(random() * 201) }
    : { kind: 'reload' }

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const isGoalSeek = (operations: Batch): boolean => operations[0]?.op === 'goalSeek'

/** A batch applied locally; a goal seek, which only the server computes, as the document it leaves until answered. */
const localOf = (document: SheetDocument, operations: Batch, limits: SheetLimits) =>
  isGoalSeek(operations)
    ? ({ kind: 'applied', document } as const)
    : applyLocally(document, operations, limits)

/** What the gesture that sent a batch hears of its answer: `true` when it says a refusal itself. */
export type Answered = (answer: BatchAnswer) => boolean

/** What a gesture hears of its batch's answer: whether it said a refusal itself, and what the status line says once saved. */
export type Heard = (answer: BatchAnswer) => { readonly told: boolean; readonly saying?: string }

/** `queue` replayed on `base`, a batch that no longer applies left out. */
const replayed = (base: SheetDocument, queue: readonly Batch[], limits: SheetLimits) =>
  queue.reduce<SheetDocument>((document, operations) => {
    const outcome = localOf(document, operations, limits)
    return outcome.kind === 'applied' ? outcome.document : document
  }, base)

/** What the sender works with: the server's document, the queue, and how to show and announce. */
interface Sender {
  readonly target: SheetTarget
  readonly limits: SheetLimits
  readonly words: SheetWords
  readonly confirmed: MutableRefObject<SheetDocument>
  readonly queue: MutableRefObject<readonly Batch[]>
  readonly sending: MutableRefObject<boolean>
  readonly show: () => void
  readonly announce: (notice: string | undefined) => void
  /** Says what became of a change, with the changes still queued after it. */
  readonly report: (event: SaveEvent, pending: number) => void
  /** Who hears each batch's answer, by the batch sent. */
  readonly listeners: MutableRefObject<Map<Batch, Answered>>
}

/** Tells the gesture that sent `operations` its answer, once: whether it said a refusal itself. */
const tell = (sender: Sender, operations: Batch, answer: BatchAnswer): boolean => {
  const listener = sender.listeners.current.get(operations)
  sender.listeners.current.delete(operations)
  return listener?.(answer) === true
}

/** Take the head batch off the queue, saying why when it was not stored. */
function settleHead(sender: Sender, notice: string | undefined, event: SaveEvent): Promise<void> {
  const { queue } = sender
  queue.current = queue.current.slice(1)
  if (notice !== undefined) sender.announce(notice)
  sender.report(event, queue.current.length)
  sender.show()
  return sendHead(sender, 0, 0)
}

/** The sentence for a batch that was not stored: the word for its code, never the server's sentence. */
const refusalNotice = (words: SheetWords, answer: BatchAnswer): string =>
  refusalNoticeOf(words, answer.kind === 'refused' ? answer.code : undefined)

/** A 409: send the same batch again, or reload and replay, or give it up. */
async function onConflict(sender: Sender, resends: number, reloads: number): Promise<void> {
  const plan = conflictPlan(sender.queue.current[0] ?? [], resends)
  if (plan.kind === 'resend') {
    await pause(plan.waitMs)
    return sendHead(sender, resends + 1, reloads)
  }
  const fresh = reloads < SHEET_RELOADS ? await readSheetDocument(sender.target) : undefined
  if (fresh === undefined) {
    tell(sender, sender.queue.current[0] ?? [], { kind: 'failed' })
    return settleHead(sender, sender.words('spreadsheet.saveFailed'), 'failed')
  }
  const { confirmed } = sender
  confirmed.current = fresh
  const head = sender.queue.current[0] ?? []
  if (isGoalSeek(head)) {
    const said = tell(sender, head, { kind: 'conflict' })
    return settleHead(sender, said ? undefined : sender.words('spreadsheet.saveFailed'), 'refused')
  }
  sender.show()
  return sendHead(sender, 0, reloads + 1)
}

/** Send the batch at the head of the queue, then the next, until none is left. */
async function sendHead(sender: Sender, resends: number, reloads: number): Promise<void> {
  const operations = sender.queue.current[0]
  if (operations === undefined) {
    const { sending } = sender
    sending.current = false
    return
  }
  const base = sender.confirmed.current
  const local = localOf(base, operations, sender.limits)
  if (waitsForEngine(local)) return awaitEngine(sender, resends, reloads)
  if (local.kind !== 'applied') {
    tell(sender, operations, { kind: 'refused', code: local.code })
    return settleHead(sender, refusalNoticeOf(sender.words, local.code), 'refused')
  }
  const answer = await sendSheetBatch(sender.target, base.version, operations)
  if (answer.kind === 'conflict') return onConflict(sender, resends, reloads)
  if (answer.kind !== 'stored') {
    const event = answer.kind === 'refused' ? 'refused' : 'failed'
    const said = tell(sender, operations, answer)
    return settleHead(sender, said ? undefined : refusalNotice(sender.words, answer), event)
  }
  return onStored(sender, { operations, local: local.document, answer })
}

/** The code of a batch that needs the engine chunk before it has loaded: it waits, never refused. */
const NOT_LOADED = 'sheet-layout-not-loaded'

/** Whether a batch applied locally needs the engine chunk first. */
const waitsForEngine = (outcome: ReturnType<typeof localOf>): boolean =>
  outcome.kind !== 'applied' && outcome.code === NOT_LOADED

/**
 * The head batch needs the engine chunk (the document read again gave its
 * sheet a layout): load it and send again; a failed load keeps the queue as it
 * is and stops, so the next change sends it again.
 */
async function awaitEngine(sender: Sender, resends: number, reloads: number): Promise<void> {
  const loaded = await loadSheetEngine().then(
    () => true,
    () => false
  )
  if (loaded) return sendHead(sender, resends, reloads)
  sender.announce(sender.words('spreadsheet.saveFailed'))
  const { sending } = sender
  sending.current = false
}

/** A batch stored: the server's document taken in, the gesture told, the next batch sent. */
async function onStored(
  sender: Sender,
  sent: {
    readonly operations: Batch
    readonly local: SheetDocument
    readonly answer: Extract<BatchAnswer, { kind: 'stored' }>
  }
): Promise<void> {
  const { operations, local, answer } = sent
  const fresh = answer.rebased ? await readSheetDocument(sender.target) : undefined
  const { confirmed } = sender
  confirmed.current = fresh ?? storedAfter(local, answer.version, answer.cells)
  tell(sender, operations, answer)
  return settleHead(sender, undefined, 'stored')
}

export interface SheetDocumentState {
  readonly document: SheetDocument
  /** The last thing worth announcing: a batch refused or not saved. */
  readonly notice: string | undefined
  /** What the status line beside the tabs says. */
  readonly status: SaveStatus
  /** Apply a gesture's batch: `false` when it was refused, and nothing is sent; `answered` hears its answer. */
  readonly submit: (operations: Batch, answered?: Answered) => boolean
  /** Say something in the alert, or clear it (`undefined`). */
  readonly announce: (notice: string | undefined) => void
}

/**
 * While a change is queued or in flight, leaving the page asks first, in the
 * browser's own words. The listener exists only then, so an idle page keeps
 * none and stays eligible for the back-forward cache.
 */
function useLeavingAsks(saving: boolean): void {
  useEffect(() => {
    if (!saving) return
    const ask = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [saving])
}

/** The sender of a document's batches, and what it draws: the waiting batches that apply drawn too. */
function useSender({
  target,
  initial,
  limits,
  words,
  setNotice,
  setStatus,
  waiting,
}: {
  readonly target: SheetTarget
  readonly initial: SheetDocument
  readonly limits: SheetLimits
  readonly words: SheetWords
  readonly setNotice: (notice: string | undefined) => void
  readonly setStatus: (status: SaveStatus) => void
  readonly waiting: EngineWait
}) {
  const [document, setDocument] = useState(initial)
  const confirmed = useRef(initial)
  const queue = useRef<readonly Batch[]>([])
  const sending = useRef(false)
  const listeners = useRef(new Map<Batch, Answered>())
  // What is drawn: the server's document, the batches queued, and the waiting ones that apply
  // without the engine (a value typed behind a change that waits is shown as typed).
  const drawn = useCallback(
    (): SheetDocument =>
      replayed(confirmed.current, [...queue.current, ...drawnWhileWaiting(waiting)], limits),
    [limits, waiting]
  )
  const sender = useMemo<Sender>(
    () => ({
      ...{ target, limits, words, confirmed, queue, sending, listeners, announce: setNotice },
      report: (event: SaveEvent, pending: number) => setStatus(saveStatusAfter(event, pending)),
      show: () => setDocument(drawn()),
    }),
    [target, limits, words, drawn, setNotice, setStatus]
  )
  return { document, setDocument, sender, drawn }
}

export function useSheetDocument(
  target: SheetTarget,
  initial: SheetDocument,
  limits: SheetLimits,
  words: SheetWords
): SheetDocumentState {
  const [notice, setNotice] = useState<string | undefined>(undefined)
  const [status, setStatus] = useState<SaveStatus>('none')
  const waiting = useEngineWait(setNotice, setStatus, words)
  const { document, setDocument, sender, drawn } = useSender({
    ...{ target, initial, limits, words },
    ...{ setNotice, setStatus, waiting },
  })
  const submit = useCallback(
    (operations: Batch, answered?: Answered): boolean => {
      const outcome = localOf(drawn(), operations, limits)
      if (waiting.holds() || waitsForEngine(outcome)) {
        // It waits, in order; a value that applies without the engine is shown as typed meanwhile,
        // unless it writes inside a merge that is itself waiting.
        const drawnNow =
          outcome.kind === 'applied' &&
          !writesIntoWaitingMerge(waiting.pendingBatches(), operations)
        if (drawnNow) setDocument(outcome.document)
        return waiting.wait({ operations, answered })
      }
      if (outcome.kind !== 'applied') {
        setNotice(refusalNoticeOf(words, outcome.code))
        return false
      }
      setNotice(undefined)
      if (answered !== undefined) sender.listeners.current.set(operations, answered)
      sender.queue.current = [...sender.queue.current, operations]
      setStatus(saveStatusAfter('queued', sender.queue.current.length))
      setDocument(outcome.document)
      if (!sender.sending.current) {
        sender.sending.current = true
        void sendHead(sender, 0, 0)
      }
      return true
    },
    [limits, sender, words, waiting, drawn, setDocument]
  )
  // The batches that waited are given back to `submit` in the order they were made.
  waiting.submit = submit

  useLeavingAsks(status === 'saving')
  return { document, notice, status, submit, announce: setNotice }
}

/**
 * The island's submit with what the status line says once the change is
 * saved: `said` at once, or what the gesture that sent it makes of its answer
 * (`heard`), such as the value a goal seek found.
 */
export function useSayingSubmit(submit: SheetDocumentState['submit']): {
  readonly saying: string | undefined
  readonly submitSaying: (operations: Batch, said?: string, heard?: Heard) => boolean
} {
  const [saying, setSaying] = useState<string | undefined>(undefined)
  const submitSaying = useCallback(
    (operations: Batch, said?: string, heard?: Heard) => {
      const answered: Answered | undefined =
        heard &&
        ((answer) => {
          const { told, saying: line } = heard(answer)
          if (line !== undefined) setSaying(line)
          return told
        })
      const sent = submit(operations, answered)
      if (sent) setSaying(said)
      return sent
    },
    [submit]
  )
  return { saying, submitSaying }
}
