/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `calendarFeed` action: a split chunk the clipboard runtime fetches on
 * the first press of a subscribe button (`clipboard-runtime.ts`), so a page
 * that never subscribes never loads it.
 *
 * A press asks the address route the button names to make the reader's feed
 * address, and answers it as a `webcal://` address, the scheme a calendar app
 * subscribes to; only the scheme changes. The address exists only in the
 * route's answer and on the clipboard: the server never draws one, so a view
 * never replaces the address she already subscribed with. A refused or failed
 * press rejects, and the button runs its `onError`.
 *
 * NO RUNTIME IMPORT. Anything imported here that the core also imports would be
 * moved by the bundler into a chunk shared by both, which the core then loads
 * on every page. The clipboard write stays in the core.
 */

/** The webcal address the button's route makes for the reader. */
async function mintFeedAddress(button: Element): Promise<string> {
  const { endpoint } = JSON.parse(button.getAttribute('data-action-config') ?? '{}') as {
    readonly endpoint?: unknown
  }
  if (typeof endpoint !== 'string') throw new TypeError('calendarFeed: no endpoint')
  const response = await fetch(endpoint, { method: 'POST', credentials: 'same-origin' })
  if (response.status !== 201) throw new Error(`calendarFeed: ${response.status}`)
  const { url } = (await response.json()) as { readonly url?: unknown }
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) {
    throw new Error('calendarFeed: no address')
  }
  return url.replace(/^https?:/i, 'webcal:')
}

/** The address as the clipboard item the press already asked to write. */
export async function feedAddressBlob(button: Element): Promise<Blob> {
  return new Blob([await mintFeedAddress(button)], { type: 'text/plain' })
}
