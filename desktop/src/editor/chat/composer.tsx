/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The chat's composer: the engine's composer anatomy (shadcn's input-group,
 * Enter to send, Shift+Enter for a new line, Stop in Send's place while a
 * request runs), drawn from the engine's own recipes.
 *
 * Why not the engine's `ChatInputRow` itself: its module closure holds the
 * voice button and the attachment upload, which open requests to the engine
 * over HTTP, and the shell's fence refuses both ([internal ref] D1). The desktop chat
 * has neither in wave 3 ([internal ref] point 12), so the composer is composed here
 * from the same recipes until the chat island's transport seam lets the shell
 * take `ChatInputRow` whole (see the editor's lane report).
 *
 * The box is the person's own: a request sent stays out of it only once the
 * builder took it, and a failed request is put back (`draft` is owned by the
 * caller).
 */

import { useCallback } from 'react'
import {
  computeAiChatComposerButtonClasses,
  computeAiChatTextareaClasses,
} from '@/presentation/design/ai-chat-composition-classes'
import {
  computeInputGroupAddonClasses,
  computeInputGroupClasses,
} from '@/presentation/design/input-group-default-classes'
import type { ChangeEvent, FormEvent, KeyboardEvent, ReactElement } from 'react'

export interface ComposerProps {
  readonly draft: string
  readonly onDraft: (text: string) => void
  readonly onSend: (text: string) => void
  /** Present while a request runs: Stop takes Send's place. */
  readonly stop: { readonly label: string; readonly onStop: () => void } | undefined
  /** Nothing can be sent yet: the AI is not ready. */
  readonly waiting?: boolean
  readonly labels: { readonly message: string; readonly placeholder: string; readonly send: string }
}

const BUTTON = `${computeAiChatComposerButtonClasses('default')} ms-auto`

export function Composer({
  draft,
  onDraft,
  onSend,
  stop,
  waiting = false,
  labels,
}: ComposerProps): ReactElement {
  const submit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      if (draft.trim().length === 0 || stop !== undefined || waiting) return
      onSend(draft)
    },
    [draft, stop, waiting, onSend]
  )
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.currentTarget.form?.requestSubmit()
  }, [])
  const onChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => onDraft(event.target.value),
    [onDraft]
  )
  return (
    <form onSubmit={submit}>
      <label
        htmlFor="editor-chat-input"
        className="sr-only"
      >
        {labels.message}
      </label>
      <div
        data-slot="input-group"
        role="group"
        className={computeInputGroupClasses()}
      >
        <textarea
          id="editor-chat-input"
          rows={2}
          data-slot="input-group-control"
          data-testid="chat-input"
          name="message"
          value={draft}
          onChange={onChange}
          onKeyDown={onKeyDown}
          placeholder={labels.placeholder}
          className={computeAiChatTextareaClasses()}
        />
        <div
          role="group"
          data-slot="input-group-addon"
          data-align="block-end"
          className={computeInputGroupAddonClasses({ align: 'block-end' })}
        >
          {stop === undefined ? (
            <button
              key="send"
              type="submit"
              data-slot="input-group-button"
              data-testid="chat-send"
              disabled={draft.trim().length === 0 || waiting}
              className={BUTTON}
            >
              {labels.send}
            </button>
          ) : (
            <button
              key="stop"
              type="button"
              data-slot="input-group-button"
              data-testid="chat-stop"
              onClick={stop.onStop}
              className={BUTTON}
            >
              {stop.label}
            </button>
          )}
        </div>
      </div>
    </form>
  )
}
