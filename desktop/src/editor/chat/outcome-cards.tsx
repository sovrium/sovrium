/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The outcome cards of a chat turn, in the order `edit-live.md` gives them: a
 * confirmation that counts what is at stake, the change with Show me and Undo,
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
import { Card, Row, type ChatCopy } from './turn-row'
import type {
  CardAnswer,
  ChangeFrame,
  ChangeItem,
  ConfirmFrame,
  ErrorFrame,
  StoppedFrame,
  StoppedItem,
} from '../model'
import type { ReactElement } from 'react'

/**
 * A plan only the person may allow, counted from the plan itself ([internal ref] point 6).
 * Going back with nothing to lose counts no loss: the card is one sentence and
 * its two buttons, with no list of what is at stake ([internal ref] A4).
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
  const nothingLost = frame.losses.length === 0
  const sendsOutside = frame.kind === 'send-outside'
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
          {nothingLost ? (
            <p className={computeCardTitleClasses()}>{copy.confirm.nothingLost.text}</p>
          ) : (
            <>
              <h3 className={computeCardTitleClasses()}>{copy.confirm.title[frame.kind]}</h3>
              <p className={`${computeCardDescriptionClasses()} whitespace-pre-wrap`}>
                {frame.text}
              </p>
            </>
          )}
        </div>
        {nothingLost ? undefined : (
          <div className={computeCardContentClasses()}>
            <p className="text-muted-foreground mb-1 text-xs font-medium">{copy.confirm.atStake}</p>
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
                  ? copy.confirm.expired
                  : sendsOutside
                    ? copy.confirm.sendOutside.declined
                    : copy.confirm.declined}
            </p>
          ) : (
            <>
              <button
                type="button"
                data-testid="confirm-no"
                onClick={() => onDecline(frame)}
                className={buttonClasses({ variant: 'outline' })}
              >
                {nothingLost
                  ? copy.confirm.nothingLost.no
                  : sendsOutside
                    ? copy.confirm.sendOutside.no
                    : copy.confirm.no}
              </button>
              <button
                type="button"
                data-testid="confirm-yes"
                onClick={() => onConfirm(frame)}
                className={buttonClasses({ variant: nothingLost ? 'default' : 'destructive' })}
              >
                {copy.confirm.yes[frame.kind]}
              </button>
            </>
          )}
        </div>
      </Card>
    </Row>
  )
}

/**
 * One change made: what changed, Show me when a page shows it, Undo when it can
 * be undone. Once undone, its label says so in words and its buttons go. Shown
 * again from an earlier conversation, it goes back to before its request while
 * that is kept, and otherwise says to go back from History.
 */
export function ChangeCard({
  frame,
  answer,
  copy,
  onShow,
  onUndo,
}: {
  readonly frame: ChangeItem
  readonly answer: CardAnswer | undefined
  readonly copy: ChatCopy
  readonly onShow: (frame: ChangeFrame) => void
  readonly onUndo: (frame: ChangeItem) => void
}): ReactElement {
  const goesBack = frame.undoable || frame.earlier?.checkpointId !== undefined
  return (
    <Row
      align="start"
      wide
    >
      <Card testId="change-card">
        <div className={computeCardHeaderClasses()}>
          <p className="text-muted-foreground text-xs font-medium">
            {answer === 'undone' ? copy.change.undone : copy.change.label}
          </p>
          <p
            className={`text-sm leading-relaxed whitespace-pre-wrap ${answer === 'undone' ? 'text-muted-foreground line-through' : ''}`}
          >
            {frame.text}
          </p>
          {frame.touchedData && (
            <p className={computeCardDescriptionClasses()}>{copy.change.touchedData}</p>
          )}
        </div>
        {frame.earlier !== undefined && frame.earlier.checkpointId === undefined && (
          <p
            data-testid="change-from-history"
            className={computeCardDescriptionClasses()}
          >
            {copy.change.fromHistory}
          </p>
        )}
        {(frame.show !== undefined || goesBack) && answer !== 'undone' && (
          <div className={`${computeCardContentClasses()} flex flex-wrap gap-2`}>
            {frame.show !== undefined && (
              <button
                type="button"
                data-testid="change-show"
                onClick={() => onShow(frame)}
                className={buttonClasses({ variant: 'secondary', size: 'sm' })}
              >
                {copy.change.show}
              </button>
            )}
            {goesBack && (
              <button
                type="button"
                data-testid="change-undo"
                onClick={() => onUndo(frame)}
                className={buttonClasses({ variant: 'ghost', size: 'sm' })}
              >
                {frame.earlier === undefined ? copy.change.undo : copy.change.goBackBefore}
              </button>
            )}
          </div>
        )}
      </Card>
    </Row>
  )
}

/**
 * A request stopped, in one message: what was done, or that nothing was
 * changed, and where the request's words are when the box took them back.
 * Nothing is named as not done, and nothing offers to finish ([internal ref] A1).
 */
export function StoppedCard({
  frame,
  copy,
  onGoBack,
}: {
  readonly frame: StoppedItem
  readonly copy: ChatCopy
  readonly onGoBack: (frame: StoppedFrame) => void
}): ReactElement {
  const message = [
    copy.stopped.said,
    ...(frame.done.length === 0 ? [copy.stopped.nothingChanged] : frame.done),
    ...(frame.requestBack === true ? [copy.stopped.requestBack] : []),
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
        {frame.done.length > 0 && (
          <div
            data-slot="card-footer"
            className={computeCardFooterClasses()}
          >
            <button
              type="button"
              data-testid="stopped-go-back"
              onClick={() => onGoBack(frame)}
              className={buttonClasses({ variant: 'ghost' })}
            >
              {frame.checkpointId === undefined ? copy.stopped.goBack : copy.stopped.goBackBefore}
            </button>
          </div>
        )}
      </Card>
    </Row>
  )
}

/** Something the person must know, in their words: what happened and what to do. */
export function ErrorCard({
  frame,
  copy,
}: {
  readonly frame: ErrorFrame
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
        <p className="text-destructive text-sm font-medium">{copy.errorTitle}</p>
        <p className="text-sm leading-relaxed whitespace-pre-wrap">{frame.text}</p>
      </div>
    </Row>
  )
}
