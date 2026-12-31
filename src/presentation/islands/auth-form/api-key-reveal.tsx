/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A new API key, shown once. Leaving the screen forgets it, so the reader
 * confirms they copied it before Done lets them leave — the same guard the
 * recovery codes of a two-step enrolment carry. Placed in a dialog, Done
 * closes it, back on the list the new key now heads.
 */

import { useState, type ReactElement } from 'react'
import {
  computeButtonDefaultClasses,
  buttonSlotAttributes,
} from '@/presentation/design/button-default-classes'
import { computeFormLayoutClasses } from '@/presentation/design/form-layout-classes'

const BUTTON_CLASSES = `${computeButtonDefaultClasses()} w-full`

/** The key, the copied confirmation, and Done once it is ticked. */
export function KeyReveal({
  secret,
  onDone,
  words,
}: {
  readonly secret: string
  readonly onDone: () => void
  /** Its words in the page language, where they differ from English. */
  readonly words?: Readonly<Record<string, string>>
}): ReactElement {
  const [copied, setCopied] = useState(false)
  return (
    <div className={computeFormLayoutClasses()}>
      <p>{words?.['apiKeys.copyOnce'] ?? 'Copy this key now — it will not be shown again.'}</p>
      <code
        data-testid="api-key-secret"
        className="font-mono break-all"
      >
        {secret}
      </code>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={copied}
          onChange={(event) => setCopied(event.target.checked)}
        />
        {words?.['apiKeys.copiedConfirm'] ?? 'I have copied this key'}
      </label>
      {/* `data-dialog-cancel`: in a dialog, Done also closes it. */}
      <button
        {...buttonSlotAttributes()}
        type="button"
        data-component-type="button"
        data-dialog-cancel=""
        disabled={!copied}
        className={BUTTON_CLASSES}
        onClick={onDone}
      >
        {words?.['apiKeys.done'] ?? 'Done'}
      </button>
    </div>
  )
}
