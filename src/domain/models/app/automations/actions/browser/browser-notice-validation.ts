/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  actionName,
  browserActionsOfConfig,
  propsOf,
  type BrowserActionAt,
} from './browser-action-validation'
import { credentialHostsOf } from './browser-credential-service'

/**
 * The notices a valid browser action earns, printed by `validate`, `start`
 * and `build` without refusing the config:
 *
 * - **A credential written alone in an agent allowed on several hosts** is
 *   typed only on the host of its start page: the notice names the
 *   credential, that host, and the remedy (`{ value, hosts }`).
 * - **`heal: true` on a fill that types a secret** (a `$env` value, a one-time
 *   code, or `sensitive: true`) is ignored: such a step is never healed.
 *
 * Pure: runs over the raw config.
 */

const NOTICE_CREDENTIAL = 'browser-credential-host'
const NOTICE_HEAL = 'browser-heal-secret'

const stringsOf = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []

/** The notice of each short-form credential of an agent allowed on several hosts. */
const credentialNotices = (at: BrowserActionAt): readonly string[] => {
  if (at.action['operator'] !== 'agent') return []
  const props = propsOf(at.action)
  const allowedHosts = stringsOf(props['allowedHosts'])
  const credentials = isRecord(props['credentials']) ? props['credentials'] : {}
  const { startUrl } = props
  if (allowedHosts.length < 2 || typeof startUrl !== 'string') return []
  return Object.entries(credentials).flatMap(([name, written]) => {
    if (typeof written !== 'string') return []
    const hosts = credentialHostsOf(written, { startUrl, allowedHosts })
    const where =
      hosts.length === 0
        ? 'on no host, since the start address is a template'
        : `only on ${hosts.join(', ')}, the host of startUrl`
    return [
      `${NOTICE_CREDENTIAL}: ${actionName(at)}: the credential \`${name}\` is written alone, so it is typed ${where}. To type it on another allowed host, declare it as { value, hosts }.`,
    ]
  })
}

/** Whether a written step types a secret: a `$env` value, a one-time code, or `sensitive: true`. */
const typesSecret = (step: Readonly<Record<string, unknown>>): boolean =>
  step['do'] === 'fill' &&
  (step['sensitive'] === true ||
    (typeof step['value'] === 'string' && step['value'].includes('$env.')))

/** The notice of each `heal: true` on a fill typing a secret. */
const healNotices = (at: BrowserActionAt): readonly string[] => {
  if (at.action['operator'] !== 'run') return []
  return stringsOrRecords(propsOf(at.action)['steps']).flatMap((step, index) =>
    step['heal'] === true && typesSecret(step)
      ? [
          `${NOTICE_HEAL}: ${actionName(at)}, browser step ${String(index + 1)} (fill): \`heal: true\` is ignored on a step typing a secret: on a miss it fails on its own locator.`,
        ]
      : []
  )
}

const stringsOrRecords = (value: unknown): readonly Readonly<Record<string, unknown>>[] =>
  Array.isArray(value) ? value.filter(isRecord) : []

/** Every notice of the config's browser actions, in the order written. */
export const collectBrowserActionNotices = (config: unknown): readonly string[] => {
  const actions = browserActionsOfConfig(config)
  return [...actions.flatMap(credentialNotices), ...actions.flatMap(healNotices)]
}
