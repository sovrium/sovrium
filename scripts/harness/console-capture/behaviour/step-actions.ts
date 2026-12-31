/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every step that is not a `shot`, executed on one page. Shared by the setup
 * run and the matrix cells, so a step means the same thing in both.
 *
 * Each interaction is followed by the request settle (`page-settle.ts`), so the
 * next step — or the shot — sees the page after whatever the click fetched.
 * A failed step THROWS; the caller records the shots it can no longer take.
 */

import { readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { withMountPrefix } from '../capture-routes'
import { trackRequests, waitForSettled } from '../page-settle'
import { seedAiMock, type AiMockControl } from './ai-mock'
import { locatorOf, runMacro } from './macros'
import { readMailLink, rebaseLink, type MailService } from './mailpit'
import { globToRegExp, type Surface } from './matrix'
import { synthFile, type SynthFile } from './synth-files'
import type { Step, UploadFile } from './scenario-schema'
import type { Page } from '@playwright/test'

const NAVIGATION_TIMEOUT_MS = 60_000
const ACTION_TIMEOUT_MS = 15_000
const WAIT_TIMEOUT_MS = 15_000
const MAIL_TIMEOUT_MS = 30_000

/** The step kinds the fault axis executes (`fault-steps.ts`); this module refuses them. */
export const FAULT_STEP_KINDS: ReadonlySet<Step['kind']> = new Set([
  'intercept',
  'clearIntercepts',
  'offline',
  'expireSession',
])

export interface StepEnv {
  readonly page: Page
  readonly baseUrl: string
  /** Applied to page routes of console and auth surfaces only; the API stays at the root. */
  readonly mount: string
  readonly surface: Surface
  readonly mail: MailService | undefined
  /** When this cell (or setup) opened its context: older mail belongs to another run. */
  readonly startedAt: Date
  /** Requests the settle must not wait for (held on purpose by a loading fault). */
  readonly ignoreForSettle: (request: unknown) => boolean
  /** `captureUrl` values of this cell (or setup), for `$captured.<name>` in a later `goto`. */
  readonly captured: Map<string, string>
  /** The target the latest `waitForAny` matched, described; the next shot records it. */
  readonly matched: { last?: string }
  /** The run's seed password, for a `signIn` step (seeded hosts only). */
  readonly seedPassword?: string
  /** The AI mock's control API, for an `aiMock` step (`--ai mock` only). */
  readonly aiMock?: AiMockControl
  /** Responses seen since the last navigation, for `waitForResponse`. */
  readonly responses: () => readonly { readonly status: number; readonly url: string }[]
}

/** What a navigating step answered. */
export interface Navigation {
  readonly status: number | null
  readonly expectStatus?: number
}

/**
 * The URL a `goto` opens. Three spellings, in this order:
 * - a path holding `$captured.<name>` is the captured URL, used as is — it was
 *   read off the real address bar, mount and all;
 * - `app:/path` is an app-root path from a console file: never mount-prefixed;
 * - anything else is mount-prefixed on console and auth surfaces only.
 * Throws on a `$captured` name nothing captured.
 */
export const gotoUrl = (
  env: Pick<StepEnv, 'baseUrl' | 'mount' | 'surface' | 'captured'>,
  path: string
): string => {
  const resolved = path.replace(/\$captured\.([A-Za-z][A-Za-z0-9_]*)/g, (_all, name: string) => {
    const value = env.captured.get(name)
    if (value === undefined)
      throw new Error(`goto ${path}: nothing was captured as \`${name}\` in this cell`)
    return value
  })
  // A path that IS a captured address was read off the address bar, mount and all.
  if (path.startsWith('$captured.')) return `${env.baseUrl}${resolved}`
  if (resolved.startsWith('app:')) return `${env.baseUrl}${resolved.slice('app:'.length)}`
  return `${env.baseUrl}${env.surface === 'app' ? resolved : withMountPrefix(resolved, env.mount)}`
}

/** Run `act`, then wait for the requests it started to land. */
const settled = async (
  env: Pick<StepEnv, 'page' | 'ignoreForSettle'>,
  label: string,
  act: () => Promise<unknown>
): Promise<void> => {
  const tracker = trackRequests(env.page, env.ignoreForSettle)
  try {
    await act()
    await waitForSettled(tracker, label)
  } finally {
    tracker.dispose()
  }
}

/** The fixed origin a same-site API call carries, so an origin check accepts it. */
const requestHeaders = (baseUrl: string): Record<string, string> => ({
  origin: baseUrl,
  referer: `${baseUrl}/`,
})

/**
 * Execute one non-shot step. Answers the navigation for `goto` and `mailLink`,
 * `undefined` otherwise.
 */
const runStep = async (env: StepEnv, step: Step): Promise<Navigation | undefined> => {
  const { page } = env
  switch (step.kind) {
    case 'goto': {
      let status: number | null = null
      await settled(env, step.path, async () => {
        const response = await page.goto(gotoUrl(env, step.path), {
          waitUntil: 'load',
          timeout: NAVIGATION_TIMEOUT_MS,
        })
        status = response?.status() ?? null
      })
      return {
        status,
        ...(step.expectStatus === undefined ? {} : { expectStatus: step.expectStatus }),
      }
    }
    case 'click':
      await settled(env, 'click', () =>
        locatorOf(page, step.target).click({ timeout: ACTION_TIMEOUT_MS })
      )
      return undefined
    case 'hover':
      await settled(env, 'hover', () =>
        locatorOf(page, step.target).hover({ timeout: ACTION_TIMEOUT_MS })
      )
      return undefined
    case 'check':
      await settled(env, 'check', () =>
        locatorOf(page, step.target).check({ timeout: ACTION_TIMEOUT_MS })
      )
      return undefined
    case 'select':
      await settled(env, 'select', () =>
        locatorOf(page, step.target).selectOption(step.value, { timeout: ACTION_TIMEOUT_MS })
      )
      return undefined
    case 'fill':
      await locatorOf(page, step.target).fill(step.value, { timeout: ACTION_TIMEOUT_MS })
      return undefined
    case 'press':
      await settled(env, 'press', () =>
        step.target === undefined
          ? page.keyboard.press(step.key)
          : locatorOf(page, step.target).press(step.key, { timeout: ACTION_TIMEOUT_MS })
      )
      return undefined
    case 'upload':
      await settled(env, 'upload', () =>
        locatorOf(page, step.target).setInputFiles(uploadPayload(step.file), {
          timeout: ACTION_TIMEOUT_MS,
        })
      )
      return undefined
    case 'waitFor':
      await locatorOf(page, step.target).waitFor({
        state: step.state ?? 'visible',
        timeout: step.timeoutMs ?? WAIT_TIMEOUT_MS,
      })
      return undefined
    case 'waitForResponse': {
      const pattern = globToRegExp(step.match)
      const hit = (r: { readonly status: number; readonly url: string }): boolean =>
        pattern.test(r.url) && (step.status === undefined || r.status === step.status)
      // The response may already have landed during the previous step's settle.
      if (env.responses().some(hit)) return undefined
      await page.waitForResponse((r) => hit({ status: r.status(), url: r.url() }), {
        timeout: step.timeoutMs ?? WAIT_TIMEOUT_MS,
      })
      return undefined
    }
    case 'waitForUrl':
      await page.waitForURL(globToRegExp(step.match), {
        timeout: step.timeoutMs ?? WAIT_TIMEOUT_MS,
      })
      return undefined
    case 'request': {
      const response = await page.request.fetch(`${env.baseUrl}${step.path}`, {
        method: step.method,
        headers: requestHeaders(env.baseUrl),
        ...(step.body === undefined ? {} : { data: step.body }),
        failOnStatusCode: false,
        // A request is ONE call: a short link's 302 IS its answer (the click is
        // recorded there), and following it to the target judged the target.
        maxRedirects: 0,
      })
      const status = response.status()
      const ok =
        step.expectStatus === undefined
          ? response.ok() || (status >= 300 && status < 400)
          : status === step.expectStatus
      if (!ok)
        throw new Error(
          `request ${step.method} ${step.path} answered ${String(response.status())}` +
            `${step.expectStatus === undefined ? '' : `, expected ${String(step.expectStatus)}`}: ` +
            (await response.text()).slice(0, 300)
        )
      return undefined
    }
    case 'use':
      await settled(env, step.macro, () => runMacro(page, step.macro, step.target))
      return undefined
    case 'mailLink': {
      if (env.mail?.kind !== 'ready')
        throw new Error(
          env.mail === undefined
            ? 'no-smtp: a mailLink step needs --smtp mailpit'
            : `no-smtp: a mailLink step needs Mailpit — ${env.mail.reason}`
        )
      const link = await readMailLink({
        apiBase: env.mail.apiBase,
        to: step.to,
        matching: step.matching,
        since: env.startedAt,
        timeoutMs: step.timeoutMs ?? MAIL_TIMEOUT_MS,
      })
      let status: number | null = null
      await settled(env, 'mailLink', async () => {
        status =
          (await page.goto(rebaseLink(link, env.baseUrl), { waitUntil: 'load' }))?.status() ?? null
      })
      return { status }
    }
    case 'captureUrl': {
      const url = new URL(page.url())
      if (step.param === undefined) env.captured.set(step.as, `${url.pathname}${url.search}`)
      else {
        const value = url.searchParams.get(step.param)
        if (value === null)
          throw new Error(`captureUrl: ${url.pathname}${url.search} has no ?${step.param}`)
        env.captured.set(step.as, value)
      }
      return undefined
    }
    case 'waitForAny': {
      const state = step.state ?? 'visible'
      const index = await Promise.any(
        step.targets.map((t, i) =>
          locatorOf(page, t)
            .waitFor({ state, timeout: step.timeoutMs ?? WAIT_TIMEOUT_MS })
            .then(() => i)
        )
      ).catch(() => {
        throw new Error(
          `waitForAny: none of ${String(step.targets.length)} target(s) became ${state}`
        )
      })
      env.matched.last = JSON.stringify(step.targets[index])
      return undefined
    }
    case 'setLanguage': {
      const response = await page.request.post(`${env.baseUrl}/api/auth/update-user`, {
        headers: requestHeaders(env.baseUrl),
        data: { language: step.language },
        failOnStatusCode: false,
      })
      if (!response.ok())
        throw new Error(
          `setLanguage ${step.language} answered ${String(response.status())}: ${(await response.text()).slice(0, 300)}`
        )
      return undefined
    }
    case 'signIn': {
      if (env.seedPassword === undefined)
        throw new Error(`signIn ${step.email}: the run has no seed password (a seeded host only)`)
      const response = await page.request.post(`${env.baseUrl}/api/auth/sign-in/email`, {
        headers: requestHeaders(env.baseUrl),
        data: { email: step.email, password: env.seedPassword },
        failOnStatusCode: false,
      })
      if (!response.ok())
        throw new Error(
          `signIn ${step.email} answered ${String(response.status())}: ${(await response.text()).slice(0, 300)}`
        )
      return undefined
    }
    case 'aiMock':
      if (env.aiMock === undefined) throw new Error('an aiMock step needs --ai mock')
      await seedAiMock(env.aiMock, step.seed)
      return undefined
    case 'pause':
      await new Promise<void>((resolve) => setTimeout(resolve, step.ms))
      return undefined
    case 'shot':
      throw new Error('a shot is taken by the cell runner, not executed as an action')
    default:
      throw new Error(`step \`${step.kind}\` belongs to the fault axis and is not executed here`)
  }
}

/** A step, as the failure message names it: its kind and its payload, short. */
export const describeStep = (step: Step): string => {
  const { kind, ...payload } = step
  const json = JSON.stringify(payload)
  return `${kind} ${json.length > 160 ? `${json.slice(0, 157)}...` : json}`
}

/**
 * Execute one non-shot step. Answers the navigation for `goto` and `mailLink`,
 * `undefined` otherwise. A failure names the step and its target, so a broken
 * selector is findable in the scenario file from the record alone.
 */

const FIXTURE_TYPES: Readonly<Record<string, string>> = {
  '.csv': 'text/csv',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
}

/**
 * The bytes an `upload` sends: synthesised, or read from a committed fixture
 * under `behaviour/` (the decoder already refused a path that leaves it). A
 * missing fixture throws, so the step fails rather than uploading nothing.
 */
const uploadPayload = (file: UploadFile): SynthFile =>
  'synth' in file
    ? synthFile(file.name, file.synth)
    : {
        name: file.name,
        mimeType: FIXTURE_TYPES[extname(file.fixture)] ?? 'application/octet-stream',
        buffer: readFileSync(join(import.meta.dir, file.fixture)),
      }

export const executeStep = async (env: StepEnv, step: Step): Promise<Navigation | undefined> => {
  try {
    return await runStep(env, step)
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? ''
    throw new Error(`${describeStep(step)}: ${message}`, { cause: error })
  }
}
