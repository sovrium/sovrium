/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One page request's read width: at most `width` of its reads run at once,
 * however deep in the page each is asked for.
 *
 * Made once where the page's request starts (`page-render-pipeline.ts`) and
 * handed to every reader that request reads its own API with (a list's or a
 * section's system source, a list nested in a container, the page data plan's
 * planned reads) and to the render, whose direct reads of its data take their
 * places too (`withReadsInTurn`, `render/page/page-data-reader.ts`). Only those
 * LEAF reads take a place, never the component or the section asking for them,
 * and a leaf starts no other read, so a read waiting for its turn never holds a
 * place another one needs.
 *
 * - Reads start in the order they are asked for; the next starts as soon as
 *   one settles, answered or failed (a read that throws frees its place too).
 * - Once the answer is over (`end`: its last part sent, its reader gone, or
 *   the server answered in its place), a read still waiting, or one asked
 *   later, starts nothing: it rejects with {@link PageReadEndedError}.
 * - A read whose own signal aborts while it waits leaves the line at once,
 *   rejected the same way, and the reads behind it move up; one whose signal
 *   aborted before its turn starts nothing either.
 */

/** A read whose turn came once its page's answer was over, or once its asker gave it up. */
export class PageReadEndedError extends Error {
  constructor() {
    super('the page read was not started: its answer is over')
    this.name = 'PageReadEndedError'
  }
}

/** One page request's read width ({@link pageReadWidth}). */
export interface PageReadWidth {
  /** Run `read` once a place is free, `signal` saying its asker gave it up. */
  readonly take: <T>(read: () => Promise<T>, signal?: AbortSignal) => Promise<T>
  /** The answer is over: every read still waiting, and every later one, starts nothing. */
  readonly end: () => void
}

interface Turns {
  /** How many reads hold a place. */
  readonly running: number
  /** What starts each read waiting for its turn, in the order they were asked for. */
  readonly waiting: ReadonlyArray<() => void>
  /** Whether the answer is over. */
  readonly ended: boolean
}

/** A read width of `width` places, for one page request. */
export const pageReadWidth = (width: number): PageReadWidth => {
  const turns: Turns = { running: 0, waiting: [], ended: false }
  const become = (next: Partial<Turns>): void => {
    Object.assign(turns, next)
  }
  const settled = (): void => {
    const [next, ...rest] = turns.waiting
    become({ running: turns.running - 1, waiting: rest })
    next?.()
  }
  return {
    take: <T>(read: () => Promise<T>, signal?: AbortSignal): Promise<T> =>
      new Promise<void>((start, drop) => {
        const begin = (): void => {
          signal?.removeEventListener('abort', leave)
          become({ running: turns.running + 1 })
          start()
        }
        // Its asker gave it up while it waited: it leaves the line, holding no place.
        const leave = (): void => {
          if (!turns.waiting.includes(begin)) return
          become({ waiting: turns.waiting.filter((waiting) => waiting !== begin) })
          drop(new PageReadEndedError())
        }
        // Once the answer is over a read starts nothing, so it never waits for a place.
        if (turns.ended || turns.running < width) begin()
        else {
          become({ waiting: [...turns.waiting, begin] })
          if (signal?.aborted === true) leave()
          else signal?.addEventListener('abort', leave, { once: true })
        }
      }).then(() =>
        new Promise<T>((resolve) => {
          resolve(
            turns.ended || signal?.aborted === true
              ? Promise.reject(new PageReadEndedError())
              : read()
          )
        }).finally(settled)
      ),
    end: () => {
      const { waiting } = turns
      become({ ended: true, waiting: [] })
      waiting.forEach((begin) => begin())
    },
  }
}

/**
 * Run `answer` with `width` ended once it is answered, whichever way, and as
 * soon as `gone` aborts (nobody waits for the answer any more: its reader
 * left, or the server answered in its place): a read still waiting then
 * starts nothing. An answer that ends the width itself later (a page sent in
 * parts ends it with its stream) says so through `handOn`, and only `gone`
 * ends it before then.
 */
export const widthUntilAnswered = async <A>(
  width: PageReadWidth,
  gone: AbortSignal | undefined,
  answer: (handOn: () => void) => Promise<A>
): Promise<A> => {
  const handed = { on: false }
  const end = (): void => width.end()
  if (gone?.aborted === true) end()
  else gone?.addEventListener('abort', end, { once: true })
  try {
    return await answer(() => {
      handed.on = true
    })
  } finally {
    gone?.removeEventListener('abort', end)
    if (!handed.on) end()
  }
}
