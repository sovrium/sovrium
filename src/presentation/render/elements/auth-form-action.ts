/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { StampedCredentialError } from './auth-form-credential-error'
import type { Languages } from '@/domain/models/app/languages'
import type { Component } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'
import type { ButtonVariant } from '@/presentation/design/button-default-classes'

/** Per-field label/placeholder override declared on an auth action. */
export type AuthFieldOverride = {
  readonly name: string
  readonly label?: string
  readonly placeholder?: string
}

/**
 * Auth action shape for form rendering
 */
export type AuthFormAction = {
  readonly type: string
  readonly method?: string
  readonly strategy?: string
  readonly provider?: string
  /** `verifyTwoFactor`: which code it checks, and whether "Trust this device" is offered. */
  readonly factor?: string
  readonly trustDevice?: boolean
  /**
   * Stamped by the page pass on a sign-in form of an app offering passkeys, so
   * its email field invites the browser's passkey autofill. Never authored.
   */
  readonly _passkeyAutofill?: boolean
  /**
   * Stamped by the page pass on an email sign-in form of an app serving a
   * password-reset request page: that page's address, which the Password label
   * row links to. Never authored.
   */
  readonly _recoveryHref?: string
  /**
   * Stamped by the page pass on a sign-in form declaring `credentialError`: the
   * refusal this instance draws, mail or no mail (`auth-form-facts-stamp.ts`).
   * Never authored.
   */
  readonly _credentialError?: StampedCredentialError
  /**
   * Stamped by the page pass on a `resetPassword` form: the page the emailed
   * link opens with its token (`auth-form-facts-stamp.ts`). Never authored.
   */
  readonly _resetLanding?: string
  /**
   * Stamped by the page pass on a `setNewPassword` form of an app declaring
   * `auth.loginPage`: that page, under the mount serving the app, which the
   * « your password is set » message links to. Never authored.
   */
  readonly _loginPage?: string
  /**
   * Stamped by the page pass on a `signup` form of an app claiming domains
   * (`auth.domains`): the claimed domains, in lower case, and nothing else of
   * the claims. Never authored.
   */
  readonly _claimedDomains?: readonly string[]
  /** Stamped by the invitation pass: the query key the page reads its token from. */
  readonly _invitationParam?: string
  /** `login`: the page an account still owing its two-step code is sent to. */
  readonly onTwoFactor?: { readonly navigate?: string }
  /**
   * Stamped on a `verifyTwoFactor` form by the two-step pass
   * (`two-factor-attempt-resolver.ts`): whether a sign-in waits for its code,
   * the sign-in page, and where that sign-in was headed. Never authored.
   */
  readonly _twoFactor?: {
    readonly expired: boolean
    readonly focusCode?: boolean
    readonly loginPage: string
    readonly destination?: string
  }
  /**
   * Stamped on an `enableTwoFactor` form drawn for an account the compulsory
   * two-step rule holds (`two-factor-requirement-stamp.ts`): the app's name,
   * which the notice above the form says. Never authored.
   */
  readonly _enrolmentRequiredBy?: string
  /** Stamped on a sign-in form whose page was reached from a refused session. Never authored. */
  readonly _sessionEnded?: boolean
  /** Stamped on a magic-link sign-in form whose page was reached from a refused link. Never authored. */
  readonly _linkExpired?: boolean
  /** Custom submit-button label (supports `$t:key`). Overrides the built-in. */
  readonly submitLabel?: string
  /** Custom in-flight (pending) submit-button label (supports `$t:key`). */
  readonly pendingLabel?: string
  /** The submit's weight, in the `button` component's variant vocabulary. */
  readonly submitVariant?: ButtonVariant
  /** Per-field label/placeholder overrides (each supports `$t:key`). */
  readonly fields?: readonly AuthFieldOverride[]
  readonly onSuccess?: {
    /**
     * Post-login redirect mode. `'role-landing'` sends the user to `auth.landingPath`, where the per-role
     * landing resolver redirects each role to its own `defaultLanding`.
     * Other/undefined values fall back to the explicit `navigate` path.
     */
    readonly type?: string
    readonly navigate?: string
    readonly toast?: { readonly message?: string; readonly variant?: string }
    /** `type: 'successPage'`: the page that replaces the form once its request is sent. */
    readonly title?: string
    readonly message?: string
  }
  readonly onError?: {
    readonly toast?: { readonly message?: string; readonly variant?: string }
  }
}

/**
 * Bundle of optional inputs threaded from the section renderer into
 * {@link renderAuthForm}: the bound table + component (for table-backed field
 * resolution) and the active page language + app translations (for `$t:key`
 * localization of submit/field labels). Bundled into one object to keep the
 * renderer parameter count under the ESLint `max-params` ceiling.
 */
export interface AuthFormRenderContext {
  readonly tables?: Tables
  readonly component?: Component
  readonly lang?: string
  readonly languages?: Languages
  /**
   * App-level `auth.landingPath`. When the
   * form's `onSuccess.type === 'role-landing'`, the post-login redirect target
   * resolves to this path; the existing per-role landing resolver
   * (render-page.tsx → resolveLandingPath) then routes each role onward.
   */
  readonly landingPath?: string
  /** The `summary` part's classes (`design.components.form` under the node's `classes`). */
  readonly summaryClassName?: string
}

/**
 * Resolves the post-login redirect target for an auth form.
 *
 * `onSuccess.type === 'role-landing'` sends
 * the user to `auth.landingPath`; the per-role landing resolver then routes
 * each role to its own `defaultLanding`. When `landingPath` is not configured
 * the mode degrades gracefully to no redirect. Any other `onSuccess` shape
 * uses the explicit `navigate` path unchanged.
 *
 * A magic-link sign-in naming no destination lands on `auth.landingPath` too:
 * its mailed link opens a page of its own, and the landing is where a reader
 * just signed in goes. A password form naming none stays on its page instead.
 */
export function resolveOnSuccessRedirect(
  action: AuthFormAction,
  landingPath?: string
): string | undefined {
  // A code form: where the waiting sign-in was headed wins over its own destination,
  // as the way back a sign-in page carries wins over the sign-in form's.
  const kept = action._twoFactor?.destination
  if (kept !== undefined) return kept
  if (action.onSuccess?.type === 'role-landing') return landingPath
  const named = action.onSuccess?.navigate
  const mailedLink = (action.method ?? 'login') === 'login' && action.strategy === 'magicLink'
  return named ?? (mailedLink ? landingPath : undefined)
}

/** What an auth form gives way to once sent: a title, a message, a link onward. */
export interface AuthSuccessPageView {
  readonly title?: string
  readonly message?: string
  readonly link?: { readonly href: string; readonly label: string }
}

/**
 * The success page an auth form declares (`onSuccess.type: 'successPage'`), with
 * its title and message — `$form.<field>` in them is filled in by the island
 * from what the reader typed.
 */
export function successPageOf(action: AuthFormAction): AuthSuccessPageView | undefined {
  const { onSuccess } = action
  if (onSuccess?.type !== 'successPage') return undefined
  return {
    ...(onSuccess.title !== undefined && { title: onSuccess.title }),
    ...(onSuccess.message !== undefined && { message: onSuccess.message }),
  }
}
