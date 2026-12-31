/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Chat tab: the transcript of the turn's cards, and the engine's composer.
 *
 * The composer is the engine's composer anatomy (`composer.tsx`), with no
 * microphone and no attachment (DEC-1921 point 12). A paste that looks like a
 * key never reaches the box, and a key typed by hand is held when it is sent
 * and taken out of the box: a key goes in "Passwords and keys" (or, for an own
 * AI account, in Settings under AI), never in the chat. The guard opens that
 * sheet; what it held is sent nowhere and kept nowhere.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  computeMarkerClasses,
  computeMarkerContentClasses,
} from '@/presentation/design/marker-default-classes'
import { computeMessageScrollerClasses } from '@/presentation/design/message-scroller-default-classes'
import { renderSpinnerMark } from '@/presentation/design/spinner-mark'
import { buttonClasses, EmptyState } from '../ui'
import { Composer } from './composer'
import { ChangeCard, ConfirmCard, ErrorCard, StoppedCard } from './outcome-cards'
import {
  ContentBubble,
  EarlierAnswerBubble,
  PersonBubble,
  ProgressList,
  QuestionCard,
} from './turn-cards'
import type { EditorCopy } from '../copy'
import type { ChangeFrame, ConfirmFrame, QuestionFrame, TranscriptItem } from '../model'
import type { GoingBack } from '../panel-state'
import type { ClipboardEvent, DragEvent, ReactElement, ReactNode } from 'react'

/** What the person can do from the Chat tab; each becomes one `builder_*` command. */
export interface ChatActions {
  readonly onSend: (text: string) => void
  readonly onStop: () => void
  readonly onChoose: (frame: QuestionFrame, choice: string) => void
  readonly onConfirm: (frame: ConfirmFrame) => void
  readonly onDecline: (frame: ConfirmFrame) => void
  readonly onShow: (frame: ChangeFrame) => void
}

export interface ChatTabProps {
  readonly items: readonly TranscriptItem[]
  /** A request is running: Stop shows in Send's place. */
  readonly busy: boolean
  /** A going back under way, said until its card, its end or its refusal. */
  readonly goingBack?: GoingBack | undefined
  /** What is in the box: the caller's, so a failed request can be put back. */
  readonly draft: string
  readonly onDraft: (text: string) => void
  readonly copy: EditorCopy
  readonly actions: ChatActions
  /** Whether pasted text looks like a key or a password (the engine's credential shapes). */
  readonly looksSecret: (text: string) => boolean
  /** Nothing can be sent yet: the AI is not ready (a local model still on its way). */
  readonly waiting?: boolean
  /** A quiet line above the message box (the local model on its way). */
  readonly notice?: ReactNode
  /** One plain line at the top of the chat, while it holds (the app window's sign-in). */
  readonly status?: ReactNode
  /** Open "Passwords and keys", from the paste guard. */
  readonly onOpenSecrets?: () => void
}

/** One transcript entry, as its card. */
function Item({
  item,
  copy,
  actions,
}: {
  readonly item: TranscriptItem
  readonly copy: EditorCopy['chat']
  readonly actions: ChatActions
}): ReactElement | null {
  switch (item.type) {
    case 'person':
      return <PersonBubble message={item} />
    case 'earlier-answer':
      return <EarlierAnswerBubble answer={item} />
    case 'content':
      return <ContentBubble frame={item} />
    case 'question':
      return (
        <QuestionCard
          frame={item}
          answer={item.answer}
          copy={copy}
          onChoose={actions.onChoose}
        />
      )
    case 'confirm':
      return (
        <ConfirmCard
          frame={item}
          answer={item.answer}
          copy={copy}
          onConfirm={actions.onConfirm}
          onDecline={actions.onDecline}
        />
      )
    case 'progress':
      return (
        <ProgressList
          frame={item}
          copy={copy}
        />
      )
    case 'change':
      return (
        <ChangeCard
          frame={item}
          copy={copy}
          onShow={actions.onShow}
        />
      )
    case 'stopped':
      return (
        <StoppedCard
          frame={item}
          copy={copy}
        />
      )
    case 'error':
      return (
        <ErrorCard
          frame={item}
          copy={copy}
        />
      )
  }
}

/** The line that says the AI is at work, while nothing new has arrived. */
function Working({ label }: { readonly label: string }): ReactElement {
  return (
    <div
      data-slot="marker"
      role="status"
      className={computeMarkerClasses('default')}
    >
      <span
        data-slot="marker-content"
        className={`${computeMarkerContentClasses()} flex items-center gap-2`}
      >
        {renderSpinnerMark('size-3.5')}
        {label}
      </span>
    </div>
  )
}

/** The question the person answers in their own words: the last item, open, with no choices. */
const openQuestionOf = (item: TranscriptItem | undefined) =>
  item?.type === 'question' && item.answer === undefined && item.choices.length === 0
    ? item
    : undefined

const awaitsPerson = (item: TranscriptItem | undefined): boolean =>
  item !== undefined &&
  (item.type === 'question' || item.type === 'confirm') &&
  item.answer === undefined

export function ChatTab(props: ChatTabProps): ReactElement {
  const {
    items,
    busy,
    goingBack,
    draft,
    onDraft,
    copy,
    actions,
    looksSecret,
    waiting = false,
    notice,
    status,
    onOpenSecrets,
  } = props
  const scroller = useRef<HTMLDivElement>(null)
  const [guarded, setGuarded] = useState(false)

  // Keep the latest card in view, as the engine's transcript does. An empty
  // chat has none: in a small window it starts at its title, not at its end.
  useEffect(() => {
    if (items.length === 0) return
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight })
  }, [items, busy, goingBack])

  const onPasteCapture = useCallback(
    (event: ClipboardEvent<HTMLDivElement>) => {
      const pasted = event.clipboardData.getData('text')
      if (!looksSecret(pasted)) return
      event.preventDefault()
      event.stopPropagation()
      setGuarded(true)
    },
    [looksSecret]
  )

  // Text dropped into the box is held to the same rule as a paste.
  const onDropCapture = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      const dropped = event.dataTransfer.getData('text')
      if (!looksSecret(dropped)) return
      event.preventDefault()
      event.stopPropagation()
      setGuarded(true)
    },
    [looksSecret]
  )

  const question = openQuestionOf(items.at(-1))

  // A key typed by hand is held when it is sent, with the same words as a paste. Words sent
  // while a question with no choices is open are the reply to it.
  const onSend = useCallback(
    (text: string) => {
      if (looksSecret(text)) {
        setGuarded(true)
        onDraft('')
        return
      }
      setGuarded(false)
      if (question === undefined) {
        actions.onSend(text)
        return
      }
      actions.onChoose(question, text)
      onDraft('')
    },
    [actions, looksSecret, question, onDraft]
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      {status}
      <div
        ref={scroller}
        role="log"
        aria-label={copy.panel.tabs.chat}
        aria-live="polite"
        aria-relevant="additions"
        className={`${computeMessageScrollerClasses()} min-h-0 flex-1 gap-4 overflow-y-auto p-3`}
      >
        {items.length === 0 && goingBack === undefined ? (
          <EmptyState
            title={copy.chat.emptyTitle}
            body={copy.chat.emptyBody}
          />
        ) : (
          items.map((item, index) => (
            <Item
              key={`${index}:${item.type}`}
              item={item}
              copy={copy.chat}
              actions={actions}
            />
          ))
        )}
        {goingBack !== undefined ? (
          <Working label={copy.chat.goingBack[goingBack]} />
        ) : (
          busy && !awaitsPerson(items.at(-1)) && <Working label={copy.chat.working} />
        )}
      </div>
      <div
        className="border-border flex flex-col gap-2 border-t p-3"
        onPasteCapture={onPasteCapture}
        onDropCapture={onDropCapture}
      >
        {notice}
        {guarded && (
          <div
            role="alert"
            data-testid="chat-paste-guard"
            className="text-muted-foreground bg-muted flex flex-col gap-2 rounded-md px-3 py-2 text-xs"
          >
            <p>{copy.chat.pasteGuard}</p>
            {onOpenSecrets !== undefined && (
              <button
                type="button"
                data-testid="paste-guard-open-secrets"
                onClick={onOpenSecrets}
                className={`${buttonClasses({ variant: 'outline', size: 'sm' })} w-fit`}
              >
                {copy.chat.openSecrets}
              </button>
            )}
          </div>
        )}
        <Composer
          draft={draft}
          onDraft={onDraft}
          onSend={onSend}
          stop={
            busy && question === undefined
              ? { label: copy.chat.stop, onStop: actions.onStop }
              : undefined
          }
          waiting={waiting}
          labels={{
            message: copy.chat.message,
            placeholder: copy.chat.placeholder,
            send: copy.chat.send,
          }}
        />
      </div>
    </div>
  )
}
