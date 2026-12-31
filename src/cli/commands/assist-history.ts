/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The History tab of one builder window: one line for each change, stop and
 * going back, newest first. History only grows.
 *
 * How the app was is kept before EACH change (a rename by hand and a going back
 * included), and is that line's way back, in this window and in later ones
 * (`assist-checkpoints.ts`), with the values the change took from the records,
 * which going back returns. Going back always asks first, and is itself a line
 * on top with its own way back (`assist-history-going-back.ts`). Both are kept
 * just before the files are written, and the line replaces them
 * (`assist-history-unfinished.ts`). A stopped request has no way back: its
 * changes have theirs.
 */

import { logError } from '@/infrastructure/logging/logger'
import { LINE_MAX_LENGTH, wentBackWords } from './assist-going-back-words'
import { pointNow, readApp, rootFileOf, type AppNow, type AppPoint } from './assist-history-app'
import { earlierHistory } from './assist-history-earlier'
import { goBack, type GoingBackAnswer, type GoingBackRefused } from './assist-history-going-back'
import {
  dropStarted,
  keepStarted,
  settleUnfinished,
  type StartedLine,
} from './assist-history-unfinished'
import type { TakenByWrite, TakenDetail, ValuesCopy } from './app-prelude-dropped-data'
import type { CheckpointStore } from './assist-checkpoints'
import type { KeptRecords } from './assist-history-losses'
import type { LineGoneOver } from './assist-history-returning'
import type { BuilderLocale } from './assist-provider'
import type { StoredLine } from './assist-transcript'
import type { ServedApp } from './mcp-apps-list'

/** One line of the History tab. */
export interface HistoryEntry {
  readonly id: string
  readonly at: string
  readonly text: string
  readonly kind: 'change' | 'restore' | 'stopped' | 'sample-removed'
  readonly touchedData: boolean
  readonly canGoBack: boolean
}

/** What going back to before a change needs or did. */
export type RestoreAnswer =
  | { readonly kind: 'unknown' }
  | Extract<GoingBackAnswer, { readonly kind: 'needs-consent' }>
  /** The app is as it was before, and `line` is the going back's own line. */
  | { readonly kind: 'restored'; readonly line: HistoryEntry }
  | { readonly kind: 'refused'; readonly text: string }

interface HistoryWords {
  readonly stopped: (request: string) => string
  readonly refused: Readonly<Record<Exclude<GoingBackRefused['why'], 'holds-records'>, string>>
  /** One kind of thing the app keeps, with its number and what of it is in the trash. */
  readonly kept: (records: KeptRecords) => string
  /** The refusal of a going back that would delete the records in `list`. */
  readonly holdsRecords: (list: string, onlyOne: boolean) => string
}

const WORDS: Readonly<Record<BuilderLocale, HistoryWords>> = {
  en: {
    stopped: (request) => `Stopped: ${request}`,
    refused: {
      unreadable: 'The app could not be read. Nothing was written; try again in a moment.',
      changed:
        'Part of the app was changed outside this chat since then, and going back would lose it. Nothing was written. Say here what you want changed instead.',
      'not-allowed':
        'Going back was refused. Nothing was written. Say here what you want changed instead.',
    },
    kept: ({ what, count, trashed }) => {
      if (count === null) return what
      if (trashed === 0) return `${count} ${what}`
      return `${count} ${what} (${trashed === count ? '' : `${trashed} `}in the trash)`
    },
    holdsRecords: (list, onlyOne) =>
      onlyOne
        ? `Going back would delete ${list}, and the app keeps it. Nothing was written. Delete it for good in the app first, then go back.`
        : `Going back would delete ${list}, and the app keeps them. Nothing was written. Delete them for good in the app first, then go back.`,
  },
  fr: {
    stopped: (request) => `Arrêté : ${request}`,
    refused: {
      unreadable: 'L’app n’a pas pu être lue. Rien n’a été écrit ; réessaie dans un instant.',
      changed:
        'Une partie de l’app a été changée hors de cette conversation depuis, et revenir en arrière la perdrait. Rien n’a été écrit. Dis plutôt ici ce que tu veux changer.',
      'not-allowed':
        'Le retour en arrière a été refusé. Rien n’a été écrit. Dis plutôt ici ce que tu veux changer.',
    },
    kept: ({ what, count, trashed }) => {
      if (count === null) return `des ${what}`
      if (trashed === 0) return `${count} ${what}`
      return `${count} ${what} (${trashed === count ? '' : `dont ${trashed} `}dans la corbeille)`
    },
    holdsRecords: (list, onlyOne) =>
      onlyOne
        ? `Revenir en arrière supprimerait ${list}, et l’app garde cette fiche. Rien n’a été écrit. Supprime-la d’abord définitivement dans l’app, puis reviens en arrière.`
        : `Revenir en arrière supprimerait ${list}, et l’app les garde. Rien n’a été écrit. Supprime-les d’abord définitivement dans l’app, puis reviens en arrière.`,
  },
}

/** What a refused going back answers, in words. */
const refusalWords = (words: HistoryWords, refused: GoingBackRefused): string =>
  refused.why === 'holds-records'
    ? words.holdsRecords(
        refused.kept.map(words.kept).join(', '),
        refused.kept.length === 1 && refused.kept[0]?.count === 1
      )
    : words.refused[refused.why]

/** What a window remembers between its frames. */
interface HistoryBook {
  /** Oldest first. */
  entries: ReadonlyArray<HistoryEntry>
  /** The app before the request in progress, or the last one: the names the person knew it by. */
  names: unknown
  /** How the app was before each line that can be gone back on, by the line's id. */
  readonly points: Map<string, AppPoint>
  readonly followUps: Map<string, string>
  /** How the app was before each change that has no line yet, by the id it will have. */
  readonly started: Map<string, AppPoint>
  /** Where each point is kept across launches, once the window's transcript is open. */
  store: CheckpointStore | undefined
}

/** One change of the app to list, and how the app was before it, when it could be read. */
interface ListedChange {
  readonly id: string
  readonly kind: 'change' | 'restore'
  readonly text: string
  readonly touchedData: boolean
  readonly before: AppPoint | undefined
  readonly taken: TakenByWrite | undefined
}

/** A line that is a change or a going back: the ones kept for a later window. */
type ListedLine = HistoryEntry & { readonly kind: ListedChange['kind'] }

const isListedChange = (entry: HistoryEntry): entry is ListedLine =>
  entry.kind === 'change' || entry.kind === 'restore'

/** Keep the line `entry` for a later window, with the way back `point`. */
const keepLine = async (
  app: ServedApp,
  book: HistoryBook,
  { id, at, kind, text, touchedData }: ListedLine,
  point: AppPoint
): Promise<void> => {
  const configText = point.files[rootFileOf(app)] ?? ''
  try {
    await book.store?.save({ id, at, kind, text, touchedData, configText, ...point })
  } catch (cause) {
    // The change is made: this window still goes back on it, a later one cannot.
    logError('[assist] a way back could not be kept for a later window', cause)
  }
}

/** Keep the values a line's change took; the next going back over it says which it could not. */
const keepValues = async (
  book: HistoryBook,
  id: string,
  copies: readonly ValuesCopy[]
): Promise<void> => {
  try {
    await book.store?.saveValues(id, copies)
  } catch (cause) {
    logError('[assist] the values a change took could not be kept', cause)
  }
}

/** Before the files of a change are written: keep its way back, and what it takes. */
const starting = async (
  app: ServedApp,
  book: HistoryBook,
  line: StartedLine,
  taken: TakenByWrite
): Promise<void> => {
  book.started.set(line.id, line.before)
  await keepStarted(app, book.store, line, taken)
}

/** The change `id` has no line: what was kept for it goes, unless the app changed all the same. */
const notMade = async (app: ServedApp, book: HistoryBook, id: string): Promise<void> => {
  const before = book.started.get(id)
  book.started.delete(id)
  if (before !== undefined) await dropStarted(app, book.store, id, before)
}

/** List a change, and keep the way back to before it: its line. */
const list = async (
  app: ServedApp,
  book: HistoryBook,
  { id, kind, text, touchedData, before, taken }: ListedChange
): Promise<HistoryEntry> => {
  const at = new Date().toISOString()
  const canGoBack = before !== undefined
  book.started.delete(id)
  const line = { id, at, kind, text: text.slice(0, LINE_MAX_LENGTH), touchedData, canGoBack }
  book.entries = [...book.entries, line]
  if (before === undefined) return line
  const point = { ...before, took: taken?.took ?? [] }
  book.points.set(id, point)
  if (taken !== undefined) await keepValues(book, id, taken.copies)
  await keepLine(app, book, line, point)
  return line
}

/** Forget what a line took once it is settled: it comes back once, and is told as lost once. */
const forget = async (
  app: ServedApp,
  book: HistoryBook,
  id: string,
  settled: readonly TakenDetail[]
): Promise<void> => {
  const point = book.points.get(id)
  const line = book.entries.find((entry) => entry.id === id)
  if (point === undefined || line === undefined || !isListedChange(line)) return
  const without = { ...point, took: (point.took ?? []).filter((each) => !settled.includes(each)) }
  book.points.set(id, without)
  // The line first: ended between the two, a copy no line speaks of is only never read.
  await keepLine(app, book, line, without)
  const copies = (await book.store?.values(id)) ?? []
  const isSettled = ({ table, column }: ValuesCopy): boolean =>
    settled.some((each) => each.table === table && each.column === column)
  await keepValues(
    book,
    id,
    copies.filter((copy) => !isSettled(copy))
  )
}

/** The lines a going back on the one at `at` goes over, with what each took. */
const goneOver = (book: HistoryBook, at: number): readonly LineGoneOver[] =>
  book.entries.slice(at).map(({ id }) => ({
    id,
    took: book.points.get(id)?.took ?? [],
    copies: async () => (await book.store?.values(id)) ?? [],
  }))

/** Whether a line changed the app: a stop is listed, and changed nothing itself. */
const changedTheApp = ({ kind }: HistoryEntry): boolean => kind !== 'stopped'

const restore = async (
  app: ServedApp,
  book: HistoryBook,
  locale: BuilderLocale,
  { id, consentedPlanHash }: { readonly id: string; readonly consentedPlanHash: string | undefined }
): Promise<RestoreAnswer> => {
  const point = book.points.get(id)
  const at = book.entries.findIndex((entry) => entry.id === id)
  const line = book.entries[at]
  if (point === undefined || line === undefined) return { kind: 'unknown' }
  const later = book.entries.slice(at + 1).filter(changedTheApp).length
  const { followUps } = book
  const over = goneOver(book, at)
  const ownId = crypto.randomUUID()
  const asked = { id, point, later, over, consentedPlanHash, followUps }
  const answer = await goBack(app, {
    ...asked,
    starting: async (from, touchedData, taken) =>
      starting(
        app,
        book,
        { id: ownId, kind: 'restore', quoted: line.text, touchedData, before: from },
        taken
      ),
  }).catch(async (cause: unknown) => {
    await notMade(app, book, ownId)
    throw cause
  })
  if (answer.kind !== 'written') await notMade(app, book, ownId)
  if (answer.kind === 'needs-consent') return answer
  if (answer.kind === 'refused')
    return { kind: 'refused', text: refusalWords(WORDS[locale], answer) }
  for (const [gone, settled] of Map.groupBy(answer.settled, (each) => each.line))
    await forget(
      app,
      book,
      gone,
      settled.map(({ taken }) => taken)
    )
  const own = await list(app, book, {
    id: ownId,
    kind: 'restore',
    text: wentBackWords(locale, line.text, answer.pending),
    touchedData: answer.deletedData,
    before: answer.from,
    taken: answer.taken,
  })
  return { kind: 'restored', line: own }
}

/** List what earlier windows left in `store`, and keep this window's points there. */
const openOn = async (
  app: ServedApp,
  book: HistoryBook,
  locale: BuilderLocale,
  [store, conversation]: readonly [CheckpointStore, readonly StoredLine[]]
): Promise<void> => {
  book.store = store
  const saved = await settleUnfinished(app, store, locale, await store.load())
  const earlier = earlierHistory(saved, conversation, rootFileOf(app))
  earlier.points.forEach((point, id) => book.points.set(id, point))
  book.entries = [...earlier.entries, ...book.entries]
  await store.keepOnly(new Set(earlier.points.keys()))
}

/** The History tab of one window, in the window's language. */
export const createHistory = (app: ServedApp, locale: BuilderLocale) => {
  const words = WORDS[locale]
  const book: HistoryBook = {
    entries: [],
    names: undefined,
    points: new Map(),
    followUps: new Map(),
    started: new Map(),
    store: undefined,
  }
  return {
    entries: (): ReadonlyArray<HistoryEntry> => book.entries.toReversed(),

    /**
     * List what earlier windows changed, from the points `store` keeps and the
     * lines of the conversation, and keep this window's points there too; the
     * points no line goes back to are dropped. A change Sovrium ended before its
     * line was written is listed too.
     */
    open: async (store: CheckpointStore, conversation: readonly StoredLine[]): Promise<void> =>
      openOn(app, book, locale, [store, conversation]),

    /** Note the app's names as a request starts: what the AI is told, and a card's words. */
    noteNames: async (): Promise<void> => {
      const read = await readApp(app)
      if (read !== undefined) book.names = read.app
    },

    /** The whole app as it was when the last request started. */
    namesAsOf: (): unknown => book.names,

    /** The app as it is now. */
    now: async (): Promise<AppNow | undefined> => readApp(app),

    /** How the app is before a change, to hand to `change` once it is made. */
    point: async (): Promise<AppPoint | undefined> => pointNow(app),

    /** Just before the files of the change `id` are written, with what it takes. */
    starting: async (
      id: string,
      before: AppPoint | undefined,
      taken: TakenByWrite
    ): Promise<void> => {
      if (before === undefined) return
      const line = { id, kind: 'change' as const, quoted: '', touchedData: false, before }
      await starting(app, book, line, taken)
    },

    /** The change `id` was not made after all, or made nothing to list. */
    notMade: async (id: string): Promise<void> => notMade(app, book, id),

    /** List a change made, with how the app was before it as its way back, and what it took. */
    change: async (
      id: string,
      text: string,
      before: AppPoint | undefined,
      taken?: TakenByWrite
    ): Promise<void> => {
      await list(app, book, { id, kind: 'change', text, touchedData: false, before, taken })
    },

    stopped: (request: string): void => {
      const text = words.stopped(request).slice(0, LINE_MAX_LENGTH)
      const at = new Date().toISOString()
      const line = { id: crypto.randomUUID(), at, text, kind: 'stopped' as const }
      book.entries = [...book.entries, { ...line, touchedData: false, canGoBack: false }]
    },

    /** Go back to before the change `id`; what the person must allow first, when it is not yet. */
    restore: async (id: string, consentedPlanHash?: string): Promise<RestoreAnswer> =>
      restore(app, book, locale, { id, consentedPlanHash }),
  }
}

/** The History tab of one window. */
export type History = ReturnType<typeof createHistory>
