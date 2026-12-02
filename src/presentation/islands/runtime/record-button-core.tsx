/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The pressable half of a `type: 'button'` field — what it says, and what
 * pressing it does — with no gate of its own and no class merging.
 *
 * Split out of `record-button.tsx` so a surface that has ALREADY decided the
 * button belongs (a record page's `record-field`, decided on the server) mounts
 * it without the condition matcher and the class merger the grid needs: those
 * two cost a lazy island ~100 KB it would never run. `RecordButton` composes
 * this with its `visibleWhen` gate and the host's classes, so every surface
 * still draws and runs the same button.
 */

import { useCallback, useId, useState } from 'react'
import { verdictAttributes, withVerdict } from '@/presentation/design/disabled-reason'
import { pendingControlProps } from '@/presentation/design/pending-state'
import { renderPendingContent } from '@/presentation/design/spinner-mark'
import {
  buttonRequestFailed,
  classifyButtonResponse,
  type ButtonStrings,
} from './record-button-outcome'
import { renderToast } from './toast'
import type { DisabledVerdict } from '@/presentation/design/disabled-verdict'

/** Follows a navigation address, filled from a record; `newTab` asks for a new tab. */
export type FollowRecordUrl = (
  template: string,
  record: Readonly<Record<string, unknown>> | undefined,
  newTab?: boolean
) => unknown

/** The button field's config, carried from the table schema to the client. */
export interface RecordButtonConfig {
  readonly label: string
  readonly action: 'url' | 'automation' | 'call'
  readonly url?: string
  /** The finished `url` is an address its record holds on another site: a new tab. */
  readonly opensApart?: boolean
  readonly automation?: string
  readonly visibleWhen?: Readonly<Record<string, unknown>>
  /** Why the button is disabled on a record its `disabledWhen` holds for; may read `$record.*`. */
  readonly disabledReason?: string
}

export interface RecordButtonCoreProps {
  readonly config: RecordButtonConfig
  readonly fieldName: string
  /** Table name — required to invoke an automation button. */
  readonly table?: string
  /** Record the button sits on. Absent on a create form, where no record exists yet. */
  readonly recordId?: string
  /** The record a `url` still naming `$record.*` is filled from, at the press. */
  readonly record?: Readonly<Record<string, unknown>>
  /**
   * The host's navigation: follows the `url` as the config wrote it, filled
   * from `record` under the one navigation rule, or follows the finished `url`
   * the server filled under it. Every host hands one over, so no button
   * follows an address by a rule of its own.
   */
  readonly follow: FollowRecordUrl
  /** See `RecordButtonProps.onInvoked`. */
  readonly onInvoked?: () => void
  /** The caption while the automation runs, in the page language; English when absent. */
  readonly pendingLabel?: string
  /** The `action.*` words (in-flight caption, the run's outcome) where they differ from English. */
  readonly strings?: ButtonStrings
  /** The button's classes, idle and pending; the defaults below when absent. */
  readonly classFor?: (pending: boolean) => string
  /**
   * The button is disabled on this record — the server's verdict, read from
   * the record's `_disabled` — with the reason it gives, already filled from
   * the record. Drawn `aria-disabled`, focusable, and a press starts nothing.
   */
  readonly disabledOnRecord?: DisabledVerdict
}

export const RECORD_BUTTON_CLASS =
  'text-primary hover:bg-primary-subtle rounded px-2 py-1 text-sm disabled:opacity-50'

/**
 * While its run is in flight the button keeps its full ink: the 50 % fade above
 * means "cannot be pressed here", which a pending button is not — it is working.
 */
export const RECORD_BUTTON_PENDING_CLASS = 'text-primary rounded px-2 py-1 text-sm cursor-progress'

const invokeUrl = (table: string, recordId: string, fieldName: string): string =>
  `/api/tables/${encodeURIComponent(table)}/records/${encodeURIComponent(recordId)}/buttons/${encodeURIComponent(fieldName)}`

/** The record's call route, which redirects to its room on the operator's video service. */
const callUrl = (table: string, recordId: string, fieldName: string): string =>
  `${invokeUrl(table, recordId, fieldName)}/call`

/** The caption while the run is in flight: the host's, else the page's word, else English. */
const pendingWord = (pendingLabel: string | undefined, strings: ButtonStrings): string =>
  pendingLabel ?? strings?.['action.running'] ?? 'Running…'

/**
 * A call opens the record's room in a new tab: a link, which the server
 * answers with a redirect to the operator's video service.
 */
function RecordCallLink(props: RecordButtonCoreProps): React.ReactNode {
  const { config, fieldName, table, recordId, classFor } = props
  if (!table || !recordId) return null
  return (
    <a
      href={callUrl(table, recordId, fieldName)}
      target="_blank"
      rel="noopener noreferrer"
      className={classFor?.(false) ?? RECORD_BUTTON_CLASS}
      data-button-field={fieldName}
      data-button-action="call"
    >
      {config.label}
    </a>
  )
}

export function RecordButtonCore(props: RecordButtonCoreProps): React.ReactNode {
  return props.config.action === 'call' ? (
    <RecordCallLink {...props} />
  ) : (
    <RecordActionButton {...props} />
  )
}

/** A button that opens a url or runs an automation against its record. */
function RecordActionButton(props: RecordButtonCoreProps): React.ReactNode {
  const { config, fieldName, table, recordId, onInvoked, classFor, strings } = props
  const { disabledOnRecord, record, follow } = props
  const [pending, setPending] = useState(false)
  const reasonId = useId()

  const canInvoke = config.action === 'automation' && Boolean(table) && Boolean(recordId)

  const run = useCallback(() => {
    if (config.action === 'url') {
      if (config.url) follow(config.url, record, config.opensApart === true)
      return
    }
    if (!table || !recordId || pending) return
    setPending(true)
    void fetch(invokeUrl(table, recordId, fieldName), { method: 'POST' })
      .then((response) => classifyButtonResponse(response, strings))
      .catch(() => buttonRequestFailed(strings))
      .then((outcome) => {
        // The outcome goes to the shared toaster — an `aria-live` region — so
        // it is announced rather than left in a `title` attribute that only a
        // hovering mouse ever finds.
        renderToast(outcome.message, outcome.variant)
        if (outcome.changed) onInvoked?.()
      })
      .finally(() => {
        setPending(false)
      })
  }, [config, record, follow, table, recordId, fieldName, onInvoked, pending, strings])
  // A button the record disables stays focusable and starts nothing.
  const onClick = disabledOnRecord === undefined ? run : undefined

  const disabled = config.action === 'automation' && !canInvoke
  const className =
    classFor?.(pending) ?? (pending ? RECORD_BUTTON_PENDING_CLASS : RECORD_BUTTON_CLASS)

  const button = (
    <button
      type="button"
      className={className}
      data-button-field={fieldName}
      data-button-action={config.action}
      data-control-id={`field:${fieldName}`}
      disabled={disabled}
      {...verdictAttributes(disabledOnRecord, reasonId)}
      {...pendingControlProps(pending)}
      onClick={onClick}
    >
      {pending ? renderPendingContent(pendingWord(props.pendingLabel, strings)) : config.label}
    </button>
  )
  return withVerdict(button, disabledOnRecord, reasonId)
}
