/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The browser half: run a scenario's `setup` once, and replay each matrix cell
 * in a fresh context, taking the shots it owns and writing each PNG and record
 * the moment it lands.
 *
 * Plain async over Playwright, deliberately — `behaviour-run.ts` bridges each
 * call with `Effect.tryPromise` and a typed catch, so the orchestration stays an
 * Effect program while the page code reads like the page code it drives.
 *
 * A step that fails stops its cell: every shot the cell had not yet taken is
 * recorded as not captured, with the failure — a listed fact, never a silently
 * missing state. A failed `setup` does the same for every cell of its scenario.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openCaptureContext, type StorageState } from '../browser-context'
import { isHarnessConsoleNoise } from './console-noise'
import { shotLocationOf } from './shot-paths'
import {
  degradedRecordOf,
  parseShotRecord,
  serializeManifest,
  type HostKind,
  type ShotRecord,
} from './shot-record'
import { takeShot, type FaultEvidence, type Observed } from './shot-taker'
import { executeStep, FAULT_STEP_KINDS, type StepEnv } from './step-actions'
import type { AiMockControl } from './ai-mock'
import type { MailService } from './mailpit'
import type { CellJob, SetupJob, ShotJob } from './matrix'
import type { Step } from './scenario-schema'
import type { Browser, BrowserContext, Page } from '@playwright/test'

/**
 * The fault axis's per-page state (`fault-steps.ts`), injected so this module
 * stays the orchestration and the fault semantics live in one place.
 */
export interface FaultAxis {
  /** Attach to a fresh page; answers the per-page controller. */
  readonly attach: (page: Page, context: BrowserContext, env: StepEnv) => FaultController
}

export interface FaultController {
  /** Whether a request was answered by one of this page's route handlers. */
  readonly isInjected: (request: unknown) => boolean
  /** Whether a request is being HELD (a loading fault): the settle must not wait for it. */
  readonly isHeld: (request: unknown) => boolean
  readonly execute: (step: Step) => Promise<void>
  /** Before a fault shot: wait for its state, answer the evidence. */
  readonly prepareShot: (job: ShotJob, observed: Observed) => Promise<FaultEvidence>
  /** After a shot: release held responses. */
  readonly afterShot: () => Promise<void>
}

export interface RunContext {
  readonly browser: Browser
  readonly baseUrl: string
  readonly mount: string
  readonly clock: string
  readonly hostKind: HostKind
  readonly runId: string
  readonly repoRoot: string
  readonly force: boolean
  readonly mail: MailService | undefined
  readonly faults?: FaultAxis
  /** The run's seed password: what a setup `signIn` step signs in with. */
  readonly seedPassword?: string
  /** The AI mock's control API, when the run has `--ai mock`. */
  readonly aiMock?: AiMockControl
}

export interface CellRun extends RunContext {
  readonly storageState?: StorageState
  /** Setup scenarios already run on this host × dataset, for the record. */
  readonly mutations: readonly string[]
}

/** A shot is done when its record names files that exist, and it is neither invalid nor degraded. */
export const isShotDone = (
  rt: Pick<RunContext, 'repoRoot' | 'hostKind' | 'runId'>,
  job: ShotJob
): boolean => {
  const location = shotLocationOf(job, rt.hostKind, rt.runId)
  const file = join(rt.repoRoot, location.runFolder, location.record)
  if (!existsSync(file)) return false
  try {
    const record = parseShotRecord(readFileSync(file, 'utf8'), file)
    return (
      record.invalid === undefined &&
      record.degraded === undefined &&
      record.files.length > 0 &&
      record.files.every((f) => existsSync(join(rt.repoRoot, location.runFolder, f)))
    )
  } catch {
    // A truncated record (a kill mid-write) reads as not done: the shot is retaken.
    return false
  }
}

/** Write a record beside its PNGs, creating the directory. */
export const writeShotRecord = (
  rt: Pick<RunContext, 'repoRoot' | 'hostKind' | 'runId'>,
  job: ShotJob,
  record: ShotRecord
): void => {
  const location = shotLocationOf(job, rt.hostKind, rt.runId)
  mkdirSync(join(rt.repoRoot, location.runFolder, location.dir), { recursive: true })
  writeFileSync(join(rt.repoRoot, location.runFolder, location.record), serializeManifest(record))
}

interface Observer {
  readonly current: () => Observed
  readonly reset: () => void
}

const observe = (page: Page, isInjected: (request: unknown) => boolean): Observer => {
  let state: Observed = { responses: [], pageErrors: [], consoleErrors: [] }
  page.on('response', (r) =>
    state.responses.push({ status: r.status(), url: r.url(), injected: isInjected(r.request()) })
  )
  page.on('pageerror', (e) => state.pageErrors.push(e.message.slice(0, 500)))
  page.on('console', (m) => {
    if (m.type() === 'error' && !isHarnessConsoleNoise(m.text()))
      state.consoleErrors.push(m.text().slice(0, 500))
  })
  return {
    current: () => state,
    reset: () => {
      state = { responses: [], pageErrors: [], consoleErrors: [] }
    },
  }
}

const openPage = async (
  rt: RunContext,
  options: Parameters<typeof openCaptureContext>[1],
  storage: Readonly<Record<string, string>> | undefined
): Promise<{ readonly context: BrowserContext; readonly page: Page }> => {
  const context = await openCaptureContext(rt.browser, options)
  if (storage !== undefined)
    await context.addInitScript(
      `try { for (const [k, v] of Object.entries(${JSON.stringify(storage)})) window.localStorage.setItem(k, v) } catch {}`
    )
  return { context, page: await context.newPage() }
}

const firstLine = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? ''

/**
 * Run a scenario's setup once, desktop light, as its role. Throws on the first
 * failing step: the caller records the scenario's shots as not captured.
 *
 * Answers the session the setup ENDED on when a `signIn` step switched it, so a
 * caller that replays a setup one step per call carries the switch to the next
 * step; `undefined` when the setup kept the role's own jar.
 */
export const runSetup = async (
  unit: SetupJob,
  rt: RunContext,
  storageState?: StorageState
): Promise<StorageState | undefined> => {
  const { context, page } = await openPage(
    rt,
    {
      viewport: { width: 1440, height: 900 },
      dpr: 1,
      scheme: 'light',
      clock: rt.clock,
      ...(storageState === undefined ? {} : { storageState }),
    },
    undefined
  )
  try {
    const observer = observe(page, () => false)
    let isHeld: (request: unknown) => boolean = () => false
    const env: StepEnv = {
      page,
      baseUrl: rt.baseUrl,
      mount: rt.mount,
      surface: 'console',
      mail: rt.mail,
      startedAt: new Date(),
      ignoreForSettle: (request) => isHeld(request),
      captured: new Map(),
      matched: {},
      responses: () => observer.current().responses,
      ...(rt.seedPassword === undefined ? {} : { seedPassword: rt.seedPassword }),
      ...(rt.aiMock === undefined ? {} : { aiMock: rt.aiMock }),
    }
    const faults = rt.faults?.attach(page, context, env)
    if (faults !== undefined) ({ isHeld } = faults)
    for (const step of unit.steps) {
      if (step.kind === 'goto') observer.reset()
      if (FAULT_STEP_KINDS.has(step.kind)) {
        if (faults === undefined) throw new Error(`step \`${step.kind}\` needs the fault axis`)
        await faults.execute(step)
      } else await executeStep(env, step)
    }
    return unit.steps.some((step) => step.kind === 'signIn')
      ? await context.storageState()
      : undefined
  } finally {
    await context.close()
  }
}

/** Replay one cell; write and return the record of every shot it owned. */
export const runCell = async (cell: CellJob, rt: CellRun): Promise<readonly ShotRecord[]> => {
  const pending = cell.shots.filter((job) => rt.force || !isShotDone(rt, job))
  if (pending.length === 0) return []
  const wanted = new Map(pending.map((job) => [job.state, job]))
  const records: ShotRecord[] = []
  const { context, page } = await openPage(
    rt,
    {
      viewport: { width: cell.viewport.width, height: cell.viewport.height },
      dpr: cell.dpr,
      scheme: cell.scheme,
      isMobile: cell.viewport.isMobile,
      hasTouch: cell.viewport.hasTouch,
      clock: rt.clock,
      ...(cell.locale === undefined ? {} : { locale: cell.locale }),
      ...(rt.storageState === undefined ? {} : { storageState: rt.storageState }),
    },
    cell.storage
  )
  try {
    let isInjected: (request: unknown) => boolean = () => false
    const observer = observe(page, (request) => isInjected(request))
    let isHeld: (request: unknown) => boolean = () => false
    const env: StepEnv = {
      page,
      baseUrl: rt.baseUrl,
      mount: rt.mount,
      surface: cell.surface,
      mail: rt.mail,
      startedAt: new Date(),
      ignoreForSettle: (request) => isHeld(request),
      captured: new Map(),
      matched: {},
      responses: () => observer.current().responses,
    }
    const faults = rt.faults?.attach(page, context, env)
    if (faults !== undefined) ({ isInjected, isHeld } = faults)
    let status: number | null = null
    let expectStatus: number | undefined
    let startedAt = Date.now()
    for (const step of cell.steps) {
      if (wanted.size === 0) break
      if (step.kind === 'goto' || step.kind === 'mailLink') {
        observer.reset()
        startedAt = Date.now()
      }
      if (step.kind === 'shot') {
        const job = wanted.get(step.state)
        if (job === undefined) continue
        const evidence =
          job.fault === undefined || faults === undefined
            ? undefined
            : await faults.prepareShot(job, observer.current())
        const record = await takeShot({
          page,
          cell,
          job,
          observed: observer.current(),
          status,
          ...(expectStatus === undefined ? {} : { expectStatus }),
          startedAt,
          hostKind: rt.hostKind,
          runId: rt.runId,
          repoRoot: rt.repoRoot,
          mutations: rt.mutations,
          keepLoading: job.faultKind === 'loading',
          ...(env.matched.last === undefined ? {} : { waitMatched: env.matched.last }),
          ...(evidence === undefined ? {} : { fault: evidence }),
        })
        if (faults !== undefined) await faults.afterShot()
        writeShotRecord(rt, job, record)
        records.push(record)
        wanted.delete(step.state)
      } else if (FAULT_STEP_KINDS.has(step.kind)) {
        if (faults === undefined) throw new Error(`step \`${step.kind}\` needs the fault axis`)
        await faults.execute(step)
      } else {
        const navigation = await executeStep(env, step)
        if (navigation !== undefined) {
          ;({ status, expectStatus } = navigation)
        }
      }
    }
  } catch (error) {
    const reason = firstLine(error)
    for (const job of wanted.values()) {
      const record = degradedRecordOf(job, rt.hostKind, reason)
      writeShotRecord(rt, job, record)
      records.push(record)
    }
    wanted.clear()
  } finally {
    await context.close()
  }
  return records
}
