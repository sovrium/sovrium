/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { LiveWait } from '@/domain/models/api/config'
import type {
  CountRead,
  CountTarget,
  WriteStakes,
} from '@/domain/models/app/edit-operation-plan-service'
import type { RefusedLiveFileNow } from '@/domain/models/app/edit-operation-refusal-service'

/** The configuration could not be read at all: no file, or one that will not parse. */
export class ConfigUnreadable extends Data.TaggedError('ConfigUnreadable')<{
  /** What went wrong, as an operator reads it. */
  readonly reason: string
}> {}

/** The configuration as one edit operation reads it, in one read. */
export interface ConfigEditSnapshot {
  /** The root file's bytes: what an operation edits. */
  readonly rootText: string
  /** The digest of those bytes, the guard of the write that follows. */
  readonly sha256: string
  /**
   * The configuration, `$ref`s resolved, as parsed and never decoded: what an
   * operation reads and names. A `$ref` to a protected location is left out.
   */
  readonly parsed: unknown
  /**
   * The same with nothing left out, when something was: only to decode an app
   * that needs what `parsed` leaves out. No answer names anything from it.
   */
  readonly whole?: unknown
  /**
   * The `$ref`s `parsed` leaves out, as paths from the project; absent when it
   * holds everything. While there is one, an operation writes nothing back from
   * `parsed`: what it lacks would leave the file.
   */
  readonly leftOut?: readonly string[]
  /** Which partial each top-level entry came from, for the decode's findings. */
  readonly refSources: ReadonlyMap<string, string>
  /** Whether the root file is YAML, the one format an operation edits as text. */
  readonly editable: boolean
}

/** Why the guarded write wrote nothing. */
export type ConfigEditRefusal =
  /** The file changed between the read and the write. */
  | 'file-changed'
  /** The candidate does not decode, or would not boot. */
  | 'would-break-app'
  /** The running app's database would refuse the change. */
  | 'database-would-refuse'
  /** The file is outside what this project may write. */
  | 'not-allowed-here'

/**
 * What the file holds after a running app refused a change already written:
 * the previous version put back, an edit someone saved in between (left
 * alone), or still the refused change, because putting it back failed.
 */
export type ConfigEditFileNow = RefusedLiveFileNow

/** What the guarded write did with one candidate. */
export type ConfigEditWrite =
  | {
      readonly _tag: 'Written'
      /** A running instance of this app took the change before the answer. */
      readonly live: boolean
      /** When it is not live: what the person waits for to see it. */
      readonly waitsFor?: LiveWait
    }
  | {
      readonly _tag: 'Refused'
      readonly reason: ConfigEditRefusal
      readonly detail: string
      /** Set only when the running app refused a change that was written. */
      readonly fileNow?: ConfigEditFileNow
    }
  | {
      readonly _tag: 'NeedsConsent'
      /**
       * The digest of the plan the person is asked about: the bytes it was read
       * from and the bytes it would write, so it names no other change.
       */
      readonly planHash: string
      /** Each thing the person decides on, counted; `null` when it could not be counted. */
      readonly losses: ReadonlyArray<{ readonly what: string; readonly count: number | null }>
      /** What the plan does, in words a model reads, when the writer said it. */
      readonly summary?: string | undefined
      /** Set when the plan would send records outside the app, as the writer classed it. */
      readonly sendsOutside?: boolean | undefined
    }

/**
 * The in-process mark of a held plan that would send records outside the app.
 * It rides beside an answer's own fields, on the writer's held answer and on
 * the operation's `needs-consent` result, under a symbol: no wire carries it
 * (a JSON answer, a schema encode and a frame all skip symbol keys), and the
 * card that asks the person reads it rather than any wording.
 */
export const SENDS_OUTSIDE: unique symbol = Symbol('sovrium.held.sends-outside')

/** An answer, marked when its held plan sends records outside the app. */
export type MarkedSendsOutside<T> = T & { readonly [SENDS_OUTSIDE]?: true }

/** `answer`, marked when `sends` says its held plan sends records outside the app. */
export const markSendsOutside = <T extends object>(
  answer: T,
  sends: boolean | undefined
): MarkedSendsOutside<T> => (sends === true ? { ...answer, [SENDS_OUTSIDE]: true } : answer)

/** Whether an answer carries the mark of a plan that sends records outside the app. */
export const sendsOutside = (answer: unknown): boolean =>
  typeof answer === 'object' &&
  answer !== null &&
  (answer as { readonly [SENDS_OUTSIDE]?: unknown })[SENDS_OUTSIDE] === true

/**
 * The project an edit operation changes: one read, and one write through the
 * guarded writer every config change takes (the jail, decode before write, the
 * migration pre-flight, the consent check, the snapshot the undo restores, the
 * atomic write), followed by the wait for a running app to take it.
 *
 * Provided by the stdio surfaces only (`sovrium op`, `sovrium mcp` with the
 * write opt-in); an HTTP-served instance never builds one.
 */
export class ConfigEditWorkspace extends Context.Service<
  ConfigEditWorkspace,
  {
    readonly read: Effect.Effect<ConfigEditSnapshot, ConfigUnreadable>
    /**
     * Write `content` over the root file `basedOn` was read from, refused when
     * its digest changed since, then wait, bounded, for a running instance of
     * this app to take it. One the running app refuses is put back to
     * `basedOn`'s bytes, unless someone wrote the file in between, and answered
     * refused.
     */
    readonly write: (
      content: string,
      basedOn: Pick<ConfigEditSnapshot, 'rootText' | 'sha256'>,
      /**
       * Values records would lose, counted by the plan: the write is held for
       * the person's yes to exactly this plan unless none is lost.
       */
      stakes?: WriteStakes
    ) => Effect.Effect<ConfigEditWrite, ConfigUnreadable>
    /**
     * Count records where the app keeps them, in order; `null` for one that
     * could not be counted. Never fails: a database that cannot be read
     * answers `null` for each.
     */
    readonly count: (targets: readonly CountTarget[]) => Effect.Effect<readonly CountRead[]>
  }
>()('ConfigEditWorkspace') {}
