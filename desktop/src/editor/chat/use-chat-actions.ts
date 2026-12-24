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
 * command that failed leaves the card as it was. Words that the builder did
 * not take end the request and go back in the box (`send-failed`).
 */

import { useMemo } from 'react'
import {
  appPaneShow,
  builderConsent,
  builderDecline,
  builderSend,
  builderStop,
  builderRestore,
  builderUndo,
  quietly,
} from '../ipc'
import type { ChatActions } from './chat-tab'
import type { CardAnswer, PanelTab } from '../model'
import type { CardKey } from '../panel-state'
import type { PanelStore } from '../panel-store'

export const useChatActions = (store: PanelStore, openTab: (tab: PanelTab) => void): ChatActions =>
  useMemo<ChatActions>(() => {
    const { dispatch } = store
    /** The person's words to the builder: a new request, or the reply to a question. */
    const sendWords = (text: string, inReplyTo?: string): void => {
      dispatch(inReplyTo === undefined ? { kind: 'sent', text } : { kind: 'sent', text, inReplyTo })
      void builderSend(text, inReplyTo).catch(() => dispatch({ kind: 'send-failed' }))
    }
    /** Draw the card settled once the native side took the answer. */
    const settleOnceTaken = (
      command: Promise<unknown>,
      card: CardKey,
      answer: CardAnswer
    ): void => {
      void command.then(
        () => dispatch({ kind: 'answered', card, answer }),
        () => undefined
      )
    }
    return {
      onSend: (text) => {
        if (store.getState().busy) return
        sendWords(text)
      },
      onStop: () => {
        const { turnId } = store.getState()
        if (turnId !== undefined) quietly(builderStop(turnId))
      },
      onChoose: (frame, choice) => {
        dispatch({ kind: 'answered', card: { questionId: frame.questionId }, answer: 'answered' })
        sendWords(choice, frame.questionId)
      },
      onConfirm: (frame) => {
        if (Date.parse(frame.expiresAt) <= Date.now()) {
          dispatch({ kind: 'answered', card: { planId: frame.planId }, answer: 'expired' })
          return
        }
        settleOnceTaken(
          builderConsent(frame.planId, frame.planHash),
          { planId: frame.planId },
          'agreed'
        )
      },
      onDecline: (frame) =>
        settleOnceTaken(builderDecline(frame.planId), { planId: frame.planId }, 'declined'),
      onShow: (frame) => {
        if (frame.show !== undefined) quietly(appPaneShow(frame.show.path))
      },
      // A change shown again goes back to its checkpoint as History does: the
      // builder answers with the card that counts what changes.
      onUndo: (frame) => {
        if (frame.earlier?.checkpointId !== undefined)
          quietly(builderRestore(frame.earlier.checkpointId))
        else settleOnceTaken(builderUndo(frame.changeId), { changeId: frame.changeId }, 'undone')
      },
      // Back to the checkpoint made before the request, when the stop names it
      // (its answer is the card that counts what changes); else from History.
      onGoBack: (frame) => {
        if (frame.checkpointId === undefined) openTab('history')
        else quietly(builderRestore(frame.checkpointId))
      },
    }
  }, [store, openTab])
