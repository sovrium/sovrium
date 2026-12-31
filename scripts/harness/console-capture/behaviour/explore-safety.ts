/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What explore must NOT execute, and why. Pure.
 *
 * Matched on what the element DOES — its `data-action-type`, the endpoint and
 * method it calls, its `href`, the dialog it sits in — NEVER on its visible
 * label: a label is translated, reworded and duplicated, and a deny-list keyed
 * on "Delete" stops protecting the day the copy changes.
 *
 * Everything else runs, on the throwaway host. Opening a destructive dialog IS
 * executed — only its confirm is denied — and `--explore-allow-destructive`
 * runs the destructive confirms last, in a final pass per page. Downloads run
 * (the request is the fact); the file is discarded.
 */

export type DenyReason = 'external' | 'ends-session' | 'outward' | 'irreversible' | 'destructive'

export interface ActionFacts {
  /** `href` as written, for links. */
  readonly href?: string
  /** The origin of the host under exploration. */
  readonly origin: string
  readonly actionType?: string
  readonly actionMethod?: string
  /** The endpoint the element (or its form) calls, and its HTTP method. */
  readonly endpoint?: string
  readonly method?: string
  readonly id?: string
  /** The element's ARIA role and `data-variant` (a shadcn destructive menu item). */
  readonly role?: string
  readonly variant?: string
  /** True when the element sits inside an open confirmation dialog. */
  readonly inConfirmDialog: boolean
}

const DESTRUCTIVE_PATHS = [
  '/ban',
  '/revoke',
  '/remove',
  '/disconnect',
  '/delete',
  '/remove-user',
  '/revoke-sessions',
]

const isExternal = (href: string, origin: string): boolean => {
  if (/^(mailto|tel|sms):/i.test(href)) return true
  if (!/^https?:\/\//i.test(href)) return false
  return URL.canParse(href) && new URL(href).origin !== origin
}

/** Why `facts` must not be executed, or `undefined` when it may. */
export const denyReasonOf = (facts: ActionFacts): DenyReason | undefined => {
  if (facts.href !== undefined && isExternal(facts.href, facts.origin)) return 'external'
  const endpoint = (facts.endpoint ?? facts.href ?? '').toLowerCase()
  if (facts.actionMethod === 'logout' || endpoint.includes('/api/auth/sign-out'))
    return 'ends-session'
  if (
    endpoint.includes('/oauth') ||
    endpoint.includes('/authorize') ||
    endpoint.includes('/sign-in/social')
  )
    return 'outward'
  if (
    facts.id === 'gdpr-erase-btn' ||
    endpoint.includes('/erasure') ||
    endpoint.includes('/delete-user')
  )
    return 'irreversible'
  // A destructive MENU ITEM acts on click — no confirm follows (sign-out is one:
  // config menu actions reach the DOM with no action hook, so the variant is the
  // only non-label signal). A destructive BUTTON usually opens a confirm, and
  // opening it is executed.
  if (facts.role === 'menuitem' && facts.variant === 'destructive') return 'destructive'
  const method = (facts.method ?? '').toUpperCase()
  const destructivePath = DESTRUCTIVE_PATHS.some((p) => endpoint.includes(p))
  if ((method === 'DELETE' || destructivePath) && (facts.inConfirmDialog || method === 'DELETE'))
    return 'destructive'
  return undefined
}

/** Whether a deny reason is lifted by `--explore-allow-destructive` (run last). */
export const liftedByAllowDestructive = (reason: DenyReason | undefined): boolean =>
  reason === 'destructive'
