/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { ComputerFailureCode } from '@/domain/models/app/automations/actions/computer/computer-failure-service'
import type { ComputerNotifyArgs } from '@/domain/models/app/automations/actions/computer/computer-notify-service'
import type { SearchAnswer } from '@/domain/models/app/automations/actions/computer/computer-search-service'
import type { ComputerStatus } from '@/domain/models/app/automations/actions/computer/computer-status-service'

/**
 * A `computer` operation that did not act. `code` is one of the family's
 * twelve ([internal ref] D2) and `message` starts with it and names no absolute
 * path: both are what the step records.
 */
export class ComputerFailure extends Data.TaggedError('ComputerFailure')<{
  readonly code: ComputerFailureCode
  readonly message: string
}> {}

/** A place in a person's folder: the folder's name and a plain path relative to it. */
export interface ComputerPlace {
  readonly folder: string
  readonly path: string
}

/** One entry of a listed folder: what it is, never followed. */
export interface ComputerListEntry {
  readonly name: string
  /** Relative to the folder. */
  readonly path: string
  readonly kind: 'file' | 'folder' | 'link' | 'other'
  readonly size: number
  /** ISO 8601. */
  readonly modifiedAt: string
}

/** A window of one level of a folder, in name order, with the true total. */
export interface ComputerListing {
  readonly entries: readonly ComputerListEntry[]
  readonly total: number
  readonly more: boolean
}

/** What a file read holds: its bytes and the metadata a run history may keep. */
export interface ComputerFileRead {
  readonly bytes: Uint8Array
  readonly size: number
  /** ISO 8601. */
  readonly modifiedAt: string
  /** Lower-case hexadecimal. */
  readonly sha256: string
}

/** What a file written holds, as a run history may keep it. */
export interface ComputerFileWritten {
  readonly size: number
  readonly sha256: string
}

/** How a write, a copy or a move treats a file already at its target, and its size cap. */
export interface ComputerWriteOptions {
  readonly replace: boolean
  /** The most one file may hold (`SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES`). */
  readonly maxBytes: number
}

/** What `open` opens: a web or `mailto:` address, or a file of a granted folder. */
export type ComputerOpenTarget = { readonly url: string } | ComputerPlace

/** The run a keep-awake, print or status call is made for: its id and its automation's name. */
export interface ComputerRun {
  readonly runId: string
  readonly automation: string
}

/** What a search looks for: the words of `query` in the names of `folder` and its subfolders. */
export interface ComputerSearchQuery {
  readonly folder: string
  /** Rendered; a file matches when its name holds every word. */
  readonly query: string
  /** The extensions kept, without the dot; every type when absent. */
  readonly fileTypes?: readonly string[] | undefined
}

/** Where a printed document comes from: a bucket file or a file of a granted folder. */
export type ComputerPrintSource = { readonly bucket: string; readonly key: string } | ComputerPlace

/** A document sent to the print queue, already read, its type already allowed. */
export interface ComputerPrintJob {
  readonly source: ComputerPrintSource
  readonly copies: number
  readonly contentType: string
  readonly bytes: Uint8Array
}

/**
 * ComputerHost — the `computer` family's operations on the machine the engine
 * runs on ([internal ref] D3, D3a).
 *
 * Its Live decides, at each call, whether the family may act (the switch of
 * D1), who acts (the desktop app for what a person sees, the engine for the
 * rest) and with which OS adapter. A caller never decides any of it: it asks,
 * and gets the result or a {@link ComputerFailure}.
 *
 * `keepAwake` is the run's hold (D3a): the step marks the run and takes a hold;
 * the run loop tells the host when the run waits (released), works again
 * (taken again) and ends (released for good). The hold's total held time is
 * capped by the operator; reaching the cap releases it for good, and the run
 * reads why through `notes`.
 */
export class ComputerHost extends Context.Service<
  ComputerHost,
  {
    /** Show a notification through the desktop app; `computer_unsupported` without one. */
    readonly notify: (args: ComputerNotifyArgs) => Effect.Effect<void, ComputerFailure>
    /**
     * Open an address or a document through the desktop app, after the
     * engine's own checks of the target ([internal ref] D6); `computer_unsupported`
     * without the desktop app.
     */
    readonly open: (target: ComputerOpenTarget) => Effect.Effect<void, ComputerFailure>
    /**
     * Put text on the clipboard through the desktop app ([internal ref] D3): a text
     * over the limit, or one too long for one channel line, is refused before
     * the desktop app is asked (`text_too_large`); `computer_unsupported`
     * without the desktop app. Nothing reads the clipboard.
     */
    readonly clipboard: (text: string) => Effect.Effect<void, ComputerFailure>
    /**
     * Send a document to the default printer's queue, by the engine itself
     * through the system's print queue; `computer_unsupported` where the
     * system has no adapter or no default printer.
     */
    readonly print: (
      job: ComputerPrintJob,
      run: ComputerRun
    ) => Effect.Effect<void, ComputerFailure>
    /** The machine's power and network state, read now, never sampled. */
    readonly status: (run: ComputerRun) => Effect.Effect<ComputerStatus, ComputerFailure>
    /**
     * The engine's own work on a person's folders ([internal ref] D3, D5): every
     * place confined to its folder at each use, files never followed through
     * a link, written whole or not at all, never executable.
     */
    readonly files: {
      /** One level of a folder (or a subfolder of it), in name order, a window of it. */
      readonly list: (place: {
        readonly folder: string
        readonly path?: string | undefined
      }) => Effect.Effect<ComputerListing, ComputerFailure>
      readonly read: (
        place: ComputerPlace,
        maxBytes: number
      ) => Effect.Effect<ComputerFileRead, ComputerFailure>
      /** Write `bytes` at `place`, creating its missing subfolders. */
      readonly write: (
        place: ComputerPlace,
        bytes: Uint8Array,
        options: ComputerWriteOptions
      ) => Effect.Effect<ComputerFileWritten, ComputerFailure>
      readonly copy: (
        from: ComputerPlace,
        to: ComputerPlace,
        options: ComputerWriteOptions
      ) => Effect.Effect<ComputerFileWritten, ComputerFailure>
      readonly move: (
        from: ComputerPlace,
        to: ComputerPlace,
        options: { readonly replace: boolean }
      ) => Effect.Effect<void, ComputerFailure>
      /**
       * The files of a folder and its subfolders whose name holds every word,
       * newest first, a window of them with the true total. The walk never
       * follows a link, skips hidden entries, is bounded and stops when the
       * caller is interrupted.
       */
      readonly search: (query: ComputerSearchQuery) => Effect.Effect<SearchAnswer, ComputerFailure>
    }
    readonly keepAwake: {
      /**
       * The `computer/keepAwake` step: mark the run as one that keeps the
       * machine awake and take its hold unless one is held. Answers when the
       * cap would release the hold, in epoch milliseconds.
       */
      readonly hold: (
        run: ComputerRun
      ) => Effect.Effect<{ readonly heldUntil: number }, ComputerFailure>
      /**
       * The run is about to work: take its hold again when it is marked, holds
       * none and has time left under the cap. `heldEarlier` marks a run this
       * engine does not know yet but whose earlier segment held (a run resumed
       * after a restart). Never fails: a hold that cannot be taken is logged.
       */
      readonly working: (run: ComputerRun, heldEarlier: boolean) => Effect.Effect<void>
      /** The run waits (a delay, an approval, a person): its hold is released until it works again. */
      readonly waiting: (runId: string) => Effect.Effect<void>
      /** The run ended, whatever its outcome: its hold is released and the run forgotten. */
      readonly ended: (runId: string) => Effect.Effect<void>
      /** What happened to the run's hold since the last read, worded for its record (the cap). */
      readonly notes: (runId: string) => Effect.Effect<readonly string[]>
    }
  }
>()('ComputerHost') {}
