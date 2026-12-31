/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { appendFile, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from '@/specs/fixtures'
import type { AutomationConfig, AutomationStep } from '../actions/computer/computer-runs'
import type { AppEncoded } from '@/domain/models/app'
import type { APIRequestContext } from '@playwright/test'

/**
 * Shared shapes of the `folder` trigger's specs.
 *
 * The folder is a real temporary directory, bound on a server with
 * `SOVRIUM_COMPUTER_FOLDER_<NAME>` or granted in the desktop app. A run is
 * observed through the runs API (`GET /api/automations/runs`), whatever the
 * engine underneath, so the same reading works on a server and on a desktop
 * engine, on SQLite and on PostgreSQL.
 *
 * Timing. The product promise is a run within a minute of the file arriving (ADR-115 D7), so a
 * wait for a run is bounded by {@link RUN_WITHIN_MS}. Every absence ("no second run", "this file
 * starts nothing") is read only AFTER a later file's run has appeared: the engine scans the folder
 * whole, so a later file handled proves the earlier one was looked at again. None of these specs
 * needs the operating system's change events: the engine's own look-again finds every file (the
 * scan is the truth).
 */

/** The product's promise: a file arriving starts its run within a minute. */
export const RUN_WITHIN_MS = 60_000

/** The file of a run, as its trigger data names it. */
export interface ArrivedFile {
  readonly folder: string
  readonly path: string
  readonly name: string
  readonly extension: string
  readonly size: number
  readonly modifiedAt: string
}

/** One run a `folder` trigger started, as the runs API lists it. */
export interface FolderRun {
  readonly id: string
  readonly status: string
  readonly triggerType: string
  readonly file: ArrivedFile | undefined
}

/** A receipt the owner scanned, as her scanner saved it. */
export const receiptPdf = (shop: string, amount: string): string =>
  `%PDF-1.7\nreceipt 2026-11-14, ${shop}, ${amount} EUR\n%%EOF\n`

/** The `expenses` table the receipts are logged into. */
export const EXPENSES_TABLE = {
  id: 1,
  name: 'expenses',
  fields: [{ id: 1, name: 'receipt', type: 'single-line-text' as const }],
}

/** The step every `folder` automation of these specs runs: log the receipt by its name. */
export const logReceipt: AutomationStep = {
  name: 'logReceipt',
  type: 'record',
  operator: 'create',
  props: { table: 'expenses', data: { receipt: '{{trigger.data.file.name}}' } },
}

/** An automation started by each file finishing to arrive in `folder`. */
export const onFileIn = (
  name: string,
  folder: string,
  options: {
    readonly fileTypes?: readonly string[]
    readonly actions?: readonly AutomationStep[]
  } = {}
): AutomationConfig => ({
  name,
  trigger: {
    type: 'folder',
    folder,
    ...(options.fileTypes === undefined ? {} : { fileTypes: [...options.fileTypes] }),
  },
  actions: [...(options.actions ?? [logReceipt])],
})

/** Atelier Nord's books: email-and-password sign-in, the expenses table, and `automations`. */
export const atelierNordBooks = (automations: readonly AutomationConfig[]): AppEncoded => ({
  name: 'atelier-nord',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [EXPENSES_TABLE],
  automations: [...automations],
})

/** Every run of `automation` the caller may read, oldest first. */
export const folderRunsOf = async (
  api: APIRequestContext,
  automation: string
): Promise<readonly FolderRun[]> => {
  const response = await api.get(
    `/api/automations/runs?automationName=${encodeURIComponent(automation)}`
  )
  expect(response.status(), `the runs of ${automation} are readable`).toBe(200)
  const { runs } = (await response.json()) as {
    readonly runs: readonly {
      readonly id: string
      readonly status: string
      readonly triggerType: string
      readonly triggerData?: unknown
      readonly startedAt: string | null
    }[]
  }
  return [...runs]
    .sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)))
    .map((run) => ({
      id: run.id,
      status: run.status,
      triggerType: run.triggerType,
      file: (run.triggerData as { readonly file?: ArrivedFile } | null | undefined)?.file,
    }))
}

/** The paths of the files `automation`'s runs were started for, oldest first. */
export const handledPathsOf = async (
  api: APIRequestContext,
  automation: string
): Promise<readonly string[]> =>
  (await folderRunsOf(api, automation)).map((run) => run.file?.path ?? '(no file in trigger data)')

/**
 * Wait, within the product's minute, until `automation` has started a run for
 * `path`, and answer that file's runs.
 */
export const expectRunFor = async (
  api: APIRequestContext,
  automation: string,
  path: string,
  timeout = RUN_WITHIN_MS
): Promise<readonly FolderRun[]> => {
  await expect
    .poll(async () => (await handledPathsOf(api, automation)).includes(path), {
      message: `${automation} started a run for ${path}`,
      timeout,
      intervals: [500, 1000, 2000],
    })
    .toBe(true)
  return (await folderRunsOf(api, automation)).filter((run) => run.file?.path === path)
}

/** How many runs `automation` started for `path` so far. */
export const runCountFor = async (
  api: APIRequestContext,
  automation: string,
  path: string
): Promise<number> =>
  (await handledPathsOf(api, automation)).filter((handled) => handled === path).length

/**
 * Write a file the way a slow copy does: `chunks` appended one after the
 * other, `pauseMs` apart, each append moving the modification time forward.
 */
export const writeInBursts = async (
  folderPath: string,
  relative: string,
  chunks: readonly string[],
  pauseMs: number
): Promise<void> => {
  const at = join(folderPath, relative)
  for (const [index, chunk] of chunks.entries()) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs))
    await appendFile(at, chunk)
    const now = new Date()
    await utimes(at, now, now)
  }
}
