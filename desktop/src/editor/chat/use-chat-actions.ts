/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What each control of the Chat tab sends: one `builder_*` command per
 * action, and the panel event that draws its answer.
 *
 * A card is drawn settled only once the native side took the answer; a
 * command that failed leaves the card as it was. A new request that the
 * builder did not take ends and goes back in the box; an answer it did not
 * take opens its question again (`send-failed`).
 */

import { useMemo } from 'react'
import {
  appPaneShow,
  builderConsent,
  builderDecline,
  builderSend,
  builderStop,
  quietly,
} from '../ipc'
import { asksToGoBack } from '../model'
import type { ChatActions } from './chat-tab'
import type { CardAnswer } from '../model'
import type { PanelStore } from '../panel-store'

export const useChatActions = (store: PanelStore): ChatActions =>
  useMemo<ChatActions>(() => {
    const { dispatch } = store
    // The cards whose answer is on its way: a second press on one sends nothing.
    const answering = new Set<string>()
    /** Draw the card settled once the native side took the answer. */
    const settleOnceTaken = (
      planId: string,
      answer: CardAnswer,
      command: () => Promise<unknown>,
      onRefused: () => void = () => undefined
    ): void => {
      if (answering.has(planId)) return
      answering.add(planId)
      void command().then(
        () => dispatch({ kind: 'answered', card: { planId }, answer }),
        () => {
          answering.delete(planId)
          onRefused()
        }
      )
    }
    return {
      onSend: (text) => {
        if (store.getState().busy) return
        dispatch({ kind: 'sent', text })
        void builderSend(text).catch(() => dispatch({ kind: 'send-failed' }))
      },
      onStop: () => {
        const { turnId } = store.getState()
        if (turnId !== undefined) quietly(builderStop(turnId))
      },
      // The answer goes on with the request that asked, never as a new one. A question
      // left open by a request already over names none.
      onChoose: ({ questionId, turnId }, choice) => {
        const running = store.getState().turnId === turnId
        dispatch({ kind: 'answered', card: { questionId }, answer: 'answered' })
        dispatch({ kind: 'sent', text: choice, inReplyTo: questionId })
        void builderSend(choice, {
          inReplyTo: questionId,
          ...(running ? { id: turnId } : {}),
        }).catch(() => dispatch({ kind: 'send-failed', answer: { questionId, text: choice } }))
      },
      onConfirm: (frame) => {
        if (Date.parse(frame.expiresAt) <= Date.now()) {
          dispatch({ kind: 'answered', card: { planId: frame.planId }, answer: 'expired' })
          return
        }
        const back = asksToGoBack(frame)
        settleOnceTaken(
          frame.planId,
          'agreed',
          () => {
            // The builder says nothing until the app is put back: the panel does.
            if (back) dispatch({ kind: 'going-back', step: 'agreed' })
            return builderConsent(frame.planId, frame.planHash)
          },
          () => {
            if (back) dispatch({ kind: 'going-back-not-sent' })
          }
        )
      },
      onDecline: (frame) =>
        settleOnceTaken(frame.planId, 'declined', () => builderDecline(frame.planId)),
      onShow: (frame) => {
        if (frame.show !== undefined) quietly(appPaneShow(frame.show.path))
      },
    }
  }, [store])
