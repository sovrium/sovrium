/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The outcome cards of a chat turn, in the order `edit-live.md` gives them: a
 * confirmation that counts what is at stake, the change with Show me,
 * a stop that says what was done, and an error in plain words.
 *
 * Each card draws ONE builder frame as it arrived, as text React escapes: no
 * frame is ever rendered as markup. The card's own words are the editor's copy.
 */

import {
  computeCardContentClasses,
  computeCardDescriptionClasses,
  computeCardFooterClasses,
  computeCardHeaderClasses,
  computeCardTitleClasses,
} from '@/presentation/design/card-default-classes'
import { buttonClasses } from '../ui'
import { asksToGoBack } from '../model'
import { Card, Row, type ChatCopy } from './turn-row'
import type {
  CardAnswer,
  ChangeFrame,
  ChangeItem,
  ConfirmFrame,
  ErrorItem,
  StoppedItem,
} from '../model'
import type { ReactElement } from 'react'

/** The card's own words: those of a request's plan, or of a going back asked from History. */
const confirmWords = (frame: ConfirmFrame, { confirm }: ChatCopy) => {
  const { kind } = frame
  const { goingBack, sendOutside } = confirm
  if (kind === 'restore')
    return {
      title: goingBack.title,
      list: goingBack.stays,
      no: confirm.nothingLost.no,
      yes: goingBack.yes.restore,
      declined: confirm.declined,
      expired: goingBack.expired,
    }
  if (asksToGoBack(frame) && kind !== 'remove-sample-data')
    return {
      title: kind === 'data-loss' ? goingBack.title : confirm.title[kind],
      list: confirm.atStake,
      no: confirm.no,
      yes: goingBack.yes[kind],
      declined: confirm.declined,
      expired: goingBack.expired,
    }
  const sends = kind === 'send-outside'
  return {
    title: confirm.title[kind],
    list: confirm.atStake,
    no: sends ? sendOutside.no : confirm.no,
    yes: confirm.yes[kind],
    declined: sends ? sendOutside.declined : confirm.declined,
    expired: confirm.expired,
  }
}

/**
 * A plan only the person may allow, counted from the plan itself (DEC-1921 point 6).
 * Going back with no record recorded since is one sentence and its two buttons,
 * with no list (DEC-1957 A4). A `restore` card loses nothing: what it lists are the
 * records that stay, so it is never drawn as a danger.
 */
export function ConfirmCard({
  frame,
  answer,
  copy,
  onConfirm,
  onDecline,
}: {
  readonly frame: ConfirmFrame
  readonly answer: CardAnswer | undefined
  readonly copy: ChatCopy
  readonly onConfirm: (frame: ConfirmFrame) => void
  readonly onDecline: (frame: ConfirmFrame) => void
}): ReactElement {
  const settled = answer !== undefined
  const oneSentence = frame.losses.length === 0
  const nothingLost = frame.kind === 'restore'
  const words = confirmWords(frame, copy)
  return (
    <Row
      align="start"
      wide
    >
      <Card
        testId="confirm-card"
        tone={nothingLost ? 'default' : 'destructive'}
      >
        <div className={computeCardHeaderClasses()}>
          {oneSentence ? (
            <p className={computeCardTitleClasses()}>{frame.text}</p>
          ) : (
            <>
              <h3 className={computeCardTitleClasses()}>{words.title}</h3>
              <p className={`${computeCardDescriptionClasses()} whitespace-pre-wrap`}>
                {frame.text}
              </p>
            </>
          )}
        </div>
        {oneSentence ? undefined : (
          <div className={computeCardContentClasses()}>
            <p className="text-muted-foreground mb-1 text-xs font-medium">{words.list}</p>
            <ul className="flex flex-col gap-1">
              {frame.losses.map((loss) => (
                <li
                  key={loss.what}
                  data-testid="confirm-loss"
                  className="flex items-baseline gap-2 text-sm"
                >
                  <span className="font-semibold tabular-nums">
                    {copy.confirm.count(loss.count)}
                  </span>
                  <span>{loss.what}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div
          data-slot="card-footer"
          className={`${computeCardFooterClasses()} flex-wrap`}
        >
          {settled ? (
            <p
              role="status"
              className="text-muted-foreground text-sm"
            >
              {answer === 'agreed'
                ? copy.confirm.agreed
                : answer === 'expired'
                  ? words.expired
                  : words.declined}
            </p>
          ) : (
            <>
              <button
                type="button"
                data-testid="confirm-no"
                onClick={() => onDecline(frame)}
                className={buttonClasses({ variant: 'outline' })}
              >
                {words.no}
              </button>
              <button
                type="button"
                data-testid="confirm-yes"
                onClick={() => onConfirm(frame)}
                className={buttonClasses({ variant: nothingLost ? 'default' : 'destructive' })}
              >
                {words.yes}
              </button>
            </>
          )}
        </div>
      </Card>
    </Row>
  )
}

/**
 * One change made: what changed, and Show me when a page shows it. A change
 * that is not right is corrected by asking for another one; going back is
 * History's alone (DEC-2174).
 */
export function ChangeCard({
  frame,
  copy,
  onShow,
}: {
  readonly frame: ChangeItem
  readonly copy: ChatCopy
  readonly onShow: (frame: ChangeFrame) => void
}): ReactElement {
  return (
    <Row
      align="start"
      wide
    >
      <Card testId="change-card">
        <div className={computeCardHeaderClasses()}>
          <p className="text-muted-foreground text-xs font-medium">{copy.change.label}</p>
          <p className="text-sm leading-relaxed whitespace-pre-wrap">{frame.text}</p>
          {frame.touchedData && (
            <p className={computeCardDescriptionClasses()}>{copy.change.touchedData}</p>
          )}
        </div>
        {frame.show !== undefined && (
          <div className={computeCardContentClasses()}>
            <button
              type="button"
              data-testid="change-show"
              onClick={() => onShow(frame)}
              className={buttonClasses({ variant: 'secondary', size: 'sm' })}
            >
              {copy.change.show}
            </button>
          </div>
        )}
      </Card>
    </Row>
  )
}

/**
 * A request stopped, in one message: what was done, then to ask only for what is
 * missing (DEC-2126 A4) and to say what to change when it is not what the person
 * wanted; or that nothing was changed, and where
 * the request's words are when the box took them back. Nothing is named as not
 * done, and nothing offers to finish (DEC-1957 A1) or to go back (DEC-2174).
 */
export function StoppedCard({
  frame,
  copy,
}: {
  readonly frame: StoppedItem
  readonly copy: ChatCopy
}): ReactElement {
  const message = [
    copy.stopped.said,
    ...(frame.done.length > 0
      ? [...frame.done, copy.stopped.askForMissing, copy.stopped.sayWhatToChange]
      : [
          copy.stopped.nothingChanged,
          ...(frame.requestBack === true ? [copy.stopped.requestBack] : []),
        ]),
  ].join(' ')
  return (
    <Row
      align="start"
      wide
    >
      <Card testId="stopped-card">
        <div className={computeCardContentClasses()}>
          <p className="text-sm leading-relaxed">{message}</p>
        </div>
      </Card>
    </Row>
  )
}

/** Something the person must know, in their words: what happened and what to do. */
export function ErrorCard({
  frame,
  copy,
}: {
  readonly frame: ErrorItem
  readonly copy: ChatCopy
}): ReactElement {
  return (
    <Row
      align="start"
      wide
    >
      <div
        role="alert"
        data-testid="error-card"
        data-code={frame.code}
        className="border-destructive/40 bg-destructive/5 flex w-full flex-col gap-1 rounded-lg border px-3 py-2"
      >
        <p className="text-destructive text-sm font-medium">
          {frame.goingBack === true ? copy.notGoneBack : copy.errorTitle}
        </p>
        <p className="text-sm leading-relaxed whitespace-pre-wrap">{frame.text}</p>
      </div>
    </Row>
  )
}
