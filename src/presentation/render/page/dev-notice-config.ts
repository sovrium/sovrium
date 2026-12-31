/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  hasDevCredentials,
  isDevModeEnabled,
  parseDevNoticeEnvConfig,
  resolveDevName,
  type DevNoticeEnvConfig,
} from '@/domain/models/process-env/dev-notice'
import { renderEnv } from '@/presentation/render/page/render-env'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'

/**
 * The notice's render-ready shape: only the slots that actually have content.
 * Resolving to this narrow type at the boundary means the component never has
 * to re-derive "is this set?" from raw env strings, and an absent slot is
 * structurally `undefined` rather than an empty string to be re-checked.
 */
export interface DevNoticeDisplayConfig {
  /** Present only when `SOVRIUM_DEV_NAME` is set and non-empty after trim. */
  readonly name?: string
  /** Present only when BOTH display credentials are set (`hasDevCredentials`). */
  readonly credentials?: { readonly email: string; readonly password: string }
  /** Present only when `SOVRIUM_DEV_URL` is set and non-empty. */
  readonly url?: string
}

/** Trim, then collapse the empty string to `undefined` — env vars set to `''` are absent. */
const presence = (value: string | undefined): string | undefined => {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? undefined : trimmed
}

/**
 * Pure resolver — exported so the mapping is directly testable without touching
 * the process environment. Returns `undefined` when the master switch is off, which is
 * the single gate every injection point renders through.
 */
export const resolveDevNoticeDisplayConfig = (
  config: DevNoticeEnvConfig
): DevNoticeDisplayConfig | undefined => {
  if (!isDevModeEnabled(config)) return undefined
  // Empty/whitespace collapses to `undefined` (the `Dev mode` fallback title); the
  // name is never translated, only substituted into the localized title template.
  const name = resolveDevName(config)
  const url = presence(config.url)
  // `hasDevCredentials` is the shared partial-configuration guard: an email
  // without a password (or vice versa) counts as absent rather than rendering a
  // half-filled credentials block.
  const credentials = hasDevCredentials(config)
    ? { email: presence(config.email) ?? '', password: presence(config.password) ?? '' }
    : undefined
  return {
    ...(name ? { name } : {}),
    ...(credentials ? { credentials } : {}),
    ...(url ? { url } : {}),
  }
}

/**
 * Resolved ONCE per environment record rather than per render.
 *
 * The environment is fixed for the lifetime of a server process, so parsing it
 * on every page render would repeat an Effect Schema decode thousands of times
 * for a value that cannot change. The renders of one server all read the same
 * record (`render-env.ts`: the live process environment, never a copy), so it
 * is decoded once, on the first render, and kept beside that record.
 */
const resolvedByEnv = new WeakMap<object, DevNoticeDisplayConfig | undefined>()

const resolvedDevNotice = (env: ProcessEnvShape): DevNoticeDisplayConfig | undefined => {
  if (resolvedByEnv.has(env)) return resolvedByEnv.get(env)
  const resolved = resolveDevNoticeDisplayConfig(parseDevNoticeEnvConfig(env))
  resolvedByEnv.set(env, resolved)
  return resolved
}

/**
 * The process-wide dev-notice display configuration, or `undefined` when
 * `SOVRIUM_DEV_MODE` is not enabled.
 *
 * Every injection point (dynamic page, default homepage, standalone and closed
 * form documents, static error fallbacks) resolves visibility through this one
 * accessor — mirroring how `isBadgeEnabled` is the badge's single gate — so the
 * opt-in polarity can never drift apart across surfaces.
 */
export const getDevNoticeDisplayConfig = (): DevNoticeDisplayConfig | undefined =>
  resolvedDevNotice(renderEnv())
