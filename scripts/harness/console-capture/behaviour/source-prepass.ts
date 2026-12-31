/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which (page, source) pairs the BROWSER actually requests — decided at run
 * time, before the fault template runs.
 *
 * A browser route can only break a request the browser makes. Many console
 * pages read their sources on the SERVER and arrive with the data already in
 * the document (measured on crm: 47 of 69 pairs), and an intercept on those
 * never fires. Such a pair is not an authoring defect and not a failed capture:
 * it is `notApplicable: server-fetched`, with its own total and its own index
 * section, and the fault template skips it. A pair the browser DID request and
 * whose intercept still never fired keeps the INVALID "declared but never
 * triggered" verdict — that one is a defect.
 *
 * One passive page load per distinct page, as admin, no fault installed.
 */

import { openCaptureContext, type StorageState } from '../browser-context'
import { COMPONENT_USAGE_ENDPOINT, withMountPrefix } from '../capture-routes'
import { trackRequests, waitForSettled } from '../page-settle'
import { endpointGlob } from './console-sources'
import { globToRegExp, type ShotJob } from './matrix'
import type { Browser } from '@playwright/test'

/** Every URL the browser requested while loading each page. */
export const requestedUrlsByPage = async (input: {
  readonly browser: Browser
  readonly baseUrl: string
  readonly mount: string
  readonly clock: string
  readonly storageState?: StorageState
  readonly pages: readonly string[]
}): Promise<ReadonlyMap<string, readonly string[]>> => {
  const out = new Map<string, readonly string[]>()
  for (const page of input.pages) {
    const context = await openCaptureContext(input.browser, {
      viewport: { width: 1440, height: 900 },
      dpr: 1,
      scheme: 'light',
      clock: input.clock,
      ...(input.storageState === undefined ? {} : { storageState: input.storageState }),
    })
    try {
      const tab = await context.newPage()
      const urls: string[] = []
      tab.on('request', (r) => urls.push(r.url()))
      const tracker = trackRequests(tab)
      try {
        await tab.goto(`${input.baseUrl}${withMountPrefix(page, input.mount)}`, {
          waitUntil: 'load',
          timeout: 60_000,
        })
        await waitForSettled(tracker, `pre-pass ${page}`)
      } finally {
        tracker.dispose()
      }
      out.set(page, urls)
    } finally {
      await context.close()
    }
  }
  return out
}

/** Whether a source job's endpoint was requested on its page. Pure. */
export const isBrowserFetched = (
  job: Pick<ShotJob, 'route' | 'source'>,
  requested: ReadonlyMap<string, readonly string[]>
): boolean => {
  if (job.source === undefined) return true
  const pattern = globToRegExp(endpointGlob(job.source.endpoint))
  return (requested.get(job.route) ?? []).some((url) => pattern.test(url))
}

/** `N pairs, M browser-fetched, K server-fetched`, over distinct (page, endpoint) pairs. Pure. */
export const prepassCensus = (
  jobs: readonly Pick<ShotJob, 'route' | 'source'>[],
  requested: ReadonlyMap<string, readonly string[]>
): string => {
  const pairs = new Map<string, boolean>()
  for (const job of jobs)
    if (job.source !== undefined)
      pairs.set(`${job.route} ${job.source.endpoint}`, isBrowserFetched(job, requested))
  const browser = [...pairs.values()].filter(Boolean).length
  return `${String(pairs.size)} pairs, ${String(browser)} browser-fetched, ${String(pairs.size - browser)} server-fetched`
}

/**
 * The host's live design-system catalogue: every component the host declares —
 * the admin-gated endpoint `--routes all` reads. An empty component list is a
 * legitimate answer; a failing endpoint throws, because a silently empty
 * catalogue would capture nothing.
 */
export const readLiveCatalogue = async (input: {
  readonly browser: Browser
  readonly baseUrl: string
  readonly storageState?: StorageState
}): Promise<{ readonly components: readonly string[] }> => {
  const context = await input.browser.newContext({
    ...(input.storageState === undefined ? {} : { storageState: input.storageState }),
  })
  try {
    const names = async (endpoint: string, key: string): Promise<readonly string[]> => {
      const response = await context.request.get(`${input.baseUrl}${endpoint}`, {
        failOnStatusCode: false,
      })
      if (!response.ok()) throw new Error(`${endpoint} answered ${String(response.status())}`)
      const body = (await response.json()) as { items?: readonly Record<string, unknown>[] }
      return (body.items ?? []).flatMap((item) =>
        typeof item[key] === 'string' && item[key] !== '' ? [item[key] as string] : []
      )
    }
    return {
      components: await names(`${COMPONENT_USAGE_ENDPOINT}?subject=component`, 'name'),
    }
  } finally {
    await context.close()
  }
}
