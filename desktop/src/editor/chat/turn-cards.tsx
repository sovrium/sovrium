/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The cards of a chat turn up to its outcome, in the order `edit-live.md`
 * gives them: what the person sent, the assistant's words, a
 * question with its likely answers, and the steps. The outcome cards (the
 * confirmation, the change, the stop and the error) are `outcome-cards.tsx`.
 *
 * Each card draws ONE builder frame as it arrived. Every word inside a card is
 * the builder's plain text, put in the page as text (React escapes it): no
 * frame is ever rendered as markup. The card's own words (titles, buttons) are
 * the editor's copy.
 */

import { AnswerBubble } from '@/presentation/islands/ai-chat-island/answer-parts'
import {
  computeAiChatAnswerContentClasses,
  computeAiChatBubbleClasses,
  computeAiChatBubbleContentClasses,
} from '@/presentation/design/ai-chat-composition-classes'
import { buttonClasses, Icon, Problem } from '../ui'
import { Row, type ChatCopy } from './turn-row'
import type {
  CardAnswer,
  ContentFrame,
  EarlierAnswer,
  PersonMessage,
  ProgressFrame,
  QuestionFrame,
  QuestionItem,
} from '../model'
import type { ReactElement } from 'react'

/** What the person sent, exactly as typed. */
export function PersonBubble({ message }: { readonly message: PersonMessage }): ReactElement {
  return (
    <Row align="end">
      <div
        data-slot="bubble"
        data-align="end"
        className={computeAiChatBubbleClasses()}
      >
        <div
          data-slot="bubble-content"
          className={`${computeAiChatBubbleContentClasses('user')} whitespace-pre-wrap`}
        >
          {message.text}
        </div>
      </div>
    </Row>
  )
}

/** The assistant's words, in the engine's answer bubble, as plain text. */
export function ContentBubble({ frame }: { readonly frame: ContentFrame }): ReactElement {
  return (
    <Row align="start">
      <AnswerBubble
        message={{ id: `${frame.turnId}-content`, role: 'assistant', content: frame.text }}
      />
    </Row>
  )
}

/**
 * An answer from the app's previous conversation, on the answer bubble's look,
 * as text only: a replayed answer never goes through a markup rendering.
 */
export function EarlierAnswerBubble({ answer }: { readonly answer: EarlierAnswer }): ReactElement {
  return (
    <Row align="start">
      <div
        data-slot="bubble"
        data-align="start"
        className={computeAiChatBubbleClasses()}
      >
        <div
          data-slot="bubble-content"
          className={computeAiChatAnswerContentClasses()}
        >
          <span className="whitespace-pre-wrap">{answer.text}</span>
        </div>
      </div>
    </Row>
  )
}

/**
 * A question with its likely answers: one tap replies at once (DEC-1921 point 11).
 * An answer that could not be handed over is said under it, until it is given again.
 */
export function QuestionCard({
  frame,
  answer,
  copy,
  onChoose,
}: {
  readonly frame: QuestionItem
  readonly answer: CardAnswer | undefined
  readonly copy: ChatCopy
  readonly onChoose: (frame: QuestionFrame, choice: string) => void
}): ReactElement {
  return (
    <Row
      align="start"
      wide
    >
      <div
        data-testid="chat-question"
        className="flex flex-col gap-2"
      >
        <p className="text-sm leading-relaxed whitespace-pre-wrap">{frame.text}</p>
        {frame.choices.length > 0 && (
          <div
            role="group"
            aria-label={copy.questionChoices}
            className="flex flex-wrap gap-2"
          >
            {frame.choices.map((choice) => (
              <button
                key={choice}
                type="button"
                data-testid="chat-question-choice"
                disabled={answer !== undefined}
                onClick={() => onChoose(frame, choice)}
                className={`${buttonClasses({ variant: 'outline', size: 'sm' })} h-auto min-h-7 py-1 whitespace-normal`}
              >
                {choice}
              </button>
            ))}
          </div>
        )}
        {frame.notSent === true && answer === undefined && (
          <Problem
            testId="answer-not-sent"
            text={copy.answerNotSent}
          />
        )}
      </div>
    </Row>
  )
}

const STEP_ICON: Readonly<Record<ProgressFrame['steps'][number]['state'], ReactElement>> = {
  done: (
    <span className="bg-primary text-primary-foreground flex size-4 items-center justify-center rounded-full">
      <Icon
        name="check"
        className="size-3"
      />
    </span>
  ),
  doing: (
    <span className="border-primary flex size-4 items-center justify-center rounded-full border-2">
      <span className="bg-primary size-1.5 animate-pulse rounded-full" />
    </span>
  ),
  todo: <span className="border-border block size-4 rounded-full border-2" />,
}

/** The steps of a request: done, in progress, still to do. */
export function ProgressList({
  frame,
  copy,
}: {
  readonly frame: ProgressFrame
  readonly copy: ChatCopy
}): ReactElement {
  return (
    <Row
      align="start"
      wide
    >
      <ol
        aria-label={copy.steps}
        className="flex flex-col gap-2"
      >
        {frame.steps.map((step, index) => (
          <li
            key={`${index}:${step.text}`}
            data-testid="progress-step"
            data-state={step.state}
            aria-label={`${copy.stepState[step.state]}: ${step.text}`}
            aria-current={step.state === 'doing' ? 'step' : undefined}
            className={`flex items-start gap-2 text-sm ${step.state === 'todo' ? 'text-muted-foreground' : ''} ${step.state === 'doing' ? 'font-medium' : ''}`}
          >
            <span className="mt-0.5 flex">{STEP_ICON[step.state]}</span>
            <span>{step.text}</span>
          </li>
        ))}
      </ol>
    </Row>
  )
}
