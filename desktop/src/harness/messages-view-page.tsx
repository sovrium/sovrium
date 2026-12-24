/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The engine's chat transcript, `MessagesView`, on a fixture conversation.
 *
 * The component is imported from the engine's source (`@/presentation/...`),
 * compiled into the shell by its own Vite build, and styled by the shell's
 * Tailwind entry: the harness's proof that the shell can reuse the engine's
 * components rather than rebuild them ([internal ref] A2). It is a fixture page, not a
 * view of the editor: the editor's panel, its state and its transport are the
 * surface owner's lanes.
 */

import { MessagesView } from '@/presentation/islands/ai-chat-island/messages-view'
import type { ChatLabels, ChatMessage } from '@/presentation/islands/ai-chat-island/types'
import type { ReactElement } from 'react'

/** Every engine-written word the transcript can show, in English. */
export const LABELS: ChatLabels = {
  failure: 'Something went wrong.',
  retry: 'Try again',
  history: 'Earlier in this conversation',
  notSent: 'Not sent to the assistant',
  stop: 'Stop',
  stopped: 'Stopped',
  reasoning: 'Reasoning',
  input: 'Input',
  output: 'Output',
  truncated: 'Shortened',
  approve: 'Approve',
  deny: 'Deny',
  awaitingApproval: 'Waiting for your approval',
  denied: 'Denied',
  failed: 'Failed',
  running: 'Running',
  closed: 'Closed',
  question: {
    send: 'Send',
    decline: 'Decline',
    next: 'Next',
    previous: 'Previous',
    skip: 'Skip',
    yes: 'Yes',
    no: 'No',
    answered: 'Answered',
    declined: 'Declined',
    askedBy: 'Asked by',
    closed: 'This question is closed',
  },
  sources: 'Sources',
  branch: {
    conversations: 'Conversations',
    newConversation: 'New conversation',
    edit: 'Edit',
    editMessage: 'Edit message',
    saveAndSend: 'Save and send',
    cancel: 'Cancel',
    regenerate: 'Regenerate',
    previousAnswer: 'Previous answer',
    nextAnswer: 'Next answer',
    previousVersion: 'Previous version',
    nextVersion: 'Next version',
    loading: 'Loading',
    empty: 'No conversations yet',
    failed: 'Could not load',
    retry: 'Try again',
    untitled: 'Untitled',
  },
  composer: {
    send: 'Send',
    attach: 'Attach',
    attachFile: 'Attach a file',
    attachedFiles: 'Attached files',
    message: 'Message',
    talk: 'Talk',
    listening: 'Listening',
    voiceError: 'Voice input failed',
    holdToTalk: 'Hold to talk',
    micUnsupported: 'No microphone here',
    micRefused: 'Microphone access refused',
  },
  log: 'Conversation',
  responding: 'The assistant is responding',
  suggestions: 'Suggestions',
  usageTotal: 'Tokens',
  usageInput: 'In',
  usageOutput: 'Out',
}

/** A short exchange: a request, an answer with the edit it made, and a follow-up. */
export const TRANSCRIPT: readonly ChatMessage[] = [
  {
    id: 'turn-1',
    role: 'user',
    content: 'Add a table for my customers, with a name and an email.',
  },
  {
    id: 'turn-2',
    role: 'assistant',
    content: 'Done: the customers table has a name and an email field.',
    tools: [{ id: 'tool-1', name: 'add_table', state: 'done' }],
  },
  { id: 'turn-3', role: 'user', content: 'Make the email required.' },
]

const decide = (): void => undefined
const answer = (): void => undefined
const showBranch = (): void => undefined

/** The transcript at rest: every turn arrived, nothing in flight. */
export const MessagesViewPage = (): ReactElement => (
  <div className="bg-background text-foreground flex h-screen flex-col p-4">
    <MessagesView
      messages={TRANSCRIPT}
      status="idle"
      labels={LABELS}
      onDecide={decide}
      onAnswer={answer}
      sessionId="harness"
      showBranch={showBranch}
      showUsage={false}
      speakers={undefined}
    />
  </div>
)
