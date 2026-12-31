/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a page draws when a read it is drawn from FAILED (a server error, the
 * deadline passing, the connection failing): an alert saying its data could
 * not be loaded, with a Retry link to the same address.
 *
 * Two places draw it:
 *
 *  - the PAGE, when the record it is named after could not be read. The page
 *    keeps its chrome (its sidebar, its navigation, every component not drawn
 *    from `$record`) and its title, and the alert stands where its content
 *    was. The route answers that page 503 (`page-render-pipeline.ts`);
 *  - a SECTION, when its own read failed while the rest of the page was read.
 *    The section says so in place, rather than drawing itself empty, which
 *    would claim there is no data.
 *
 * Only a FAILED read draws this. A read the endpoint refused, or that found
 * nothing, keeps its 404 or its empty state: an outage is never an absence,
 * and an absence never an outage (`SystemReadFailedError`).
 *
 * The words are the engine's (`page.readFailed`, `page.sectionReadFailed`,
 * `page.retry`), in the page's language.
 */

import { isSystemReadFailed } from '@/domain/errors/system-read-failed-error'
import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { substituteRecordInMeta } from '@/presentation/render/resolve/page-collection-resolver'
import type { Languages } from '@/domain/models/app/languages'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'

/** The page's language and the app's languages, for the engine's words. */
export interface ReadFailureWords {
  readonly locale?: string | undefined
  readonly languages?: Languages | undefined
}

/** The marker a reader resolves to when its read failed, never when it found nothing. */
export const READ_FAILED = 'read-failed' as const

/**
 * The value a reader resolves to, or {@link READ_FAILED} when its read failed.
 * Any other rejection is not this module's to swallow.
 */
export const orReadFailed = <T>(read: Promise<T>): Promise<T | typeof READ_FAILED> =>
  read.catch((error: unknown) =>
    isSystemReadFailed(error) ? READ_FAILED : Promise.reject<typeof READ_FAILED>(error)
  )

/**
 * The address a Retry opens: the path the visitor asked for and its query,
 * less the parameter that asks for the content alone. Always a path on this
 * site: a request path that would read as another site's address once written
 * into a link gives the empty address, which opens the same document again.
 */
export const retryAddressOf = (
  path: string,
  query: Readonly<Record<string, string>> | undefined
): string => {
  const kept = Object.entries(query ?? {}).filter(([name]) => name !== '_partial')
  const address = kept.length === 0 ? path : `${path}?${new URLSearchParams(kept).toString()}`
  return toSafeRedirectPath(address) ?? ''
}

/** The alert itself: the sentence under `key`, and the Retry link. */
export const readFailureAlert = (
  key: 'page.readFailed' | 'page.sectionReadFailed',
  address: string,
  words: ReadFailureWords
): Component =>
  ({
    type: 'alert',
    alertVariant: 'destructive',
    children: [
      {
        type: 'text',
        element: 'p',
        content: resolveInterpreterString(key, words.locale, words.languages),
      },
      {
        type: 'link',
        props: { href: address },
        content: resolveInterpreterString('page.retry', words.locale, words.languages),
      },
    ],
  }) as Component

/** Whether a top-level entry draws anything from the page's record. */
const drawsFromRecord = (entry: unknown): boolean => JSON.stringify(entry).includes('$record')

/**
 * The page whose record could not be read: its chrome kept, its content
 * replaced by the alert where the content began, its title with no record
 * token left in it. With no request to name, an empty address opens the same
 * document again.
 */
export function pageReadFailurePage(
  page: Page,
  address: string | undefined,
  words: ReadFailureWords | undefined
): Page {
  const components = page.components ?? []
  const first = components.findIndex(drawsFromRecord)
  const kept = components.filter((entry) => !drawsFromRecord(entry))
  const at = first === -1 ? kept.length : first
  const alert = readFailureAlert('page.readFailed', address ?? '', words ?? {})
  return {
    ...page,
    meta: substituteRecordInMeta(page.meta, {}),
    components: [...kept.slice(0, at), alert, ...kept.slice(at)] as Page['components'],
  }
}
