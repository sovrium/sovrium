/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the editor's views draw: the builder's frames as the panel receives
 * them, and the transcript they make.
 *
 * The frames are the frozen contract's (`builder-channel.ts`), minus the key
 * the native side removes before it emits `builder:event`. The views draw them
 * as they come: they never re-derive a plan, a count or a diff (the server
 * computes, the client stays thin). Type-only imports: nothing of the engine's
 * schema module is bundled.
 */

import type {
  BuilderChangeFrameSchema,
  BuilderConfirmFrameSchema,
  BuilderContentFrameSchema,
  BuilderContextFrameSchema,
  BuilderConversationFrameSchema,
  BuilderErrorFrameSchema,
  BuilderHistoryFrameSchema,
  BuilderLogoSchema,
  BuilderProgressFrameSchema,
  BuilderQuestionFrameSchema,
  BuilderReadyFrameSchema,
  BuilderStoppedFrameSchema,
} from '@/domain/models/api/config/builder-channel'
import type { SupportedAiProvider } from '@/domain/models/process-env/ai/ai-providers'

/** A frame as the panel receives it: the native side has removed `k`. */
type PanelFrame<S extends { readonly Type: unknown }> = Omit<S['Type'], 'k'>

export type ReadyFrame = PanelFrame<typeof BuilderReadyFrameSchema>
export type ContentFrame = PanelFrame<typeof BuilderContentFrameSchema>
export type QuestionFrame = PanelFrame<typeof BuilderQuestionFrameSchema>
export type ConfirmFrame = PanelFrame<typeof BuilderConfirmFrameSchema>
export type ProgressFrame = PanelFrame<typeof BuilderProgressFrameSchema>
export type ChangeFrame = PanelFrame<typeof BuilderChangeFrameSchema>
export type StoppedFrame = PanelFrame<typeof BuilderStoppedFrameSchema>
export type ErrorFrame = PanelFrame<typeof BuilderErrorFrameSchema>
export type HistoryFrame = PanelFrame<typeof BuilderHistoryFrameSchema>
export type ContextFrame = PanelFrame<typeof BuilderContextFrameSchema>
export type ConversationFrame = PanelFrame<typeof BuilderConversationFrameSchema>
export type AppLogo = (typeof BuilderLogoSchema)['Type']

export type HistoryEntry = HistoryFrame['entries'][number]
export type ContextTerm = ContextFrame['terms'][number]
export type ContextRule = ContextFrame['rules'][number]

/** What the person sent, as the transcript shows it. */
export interface PersonMessage {
  readonly type: 'person'
  readonly id: string
  readonly text: string
}

/**
 * An answer of the builder from the app's previous conversation, shown again
 * when the window opens: its words only, drawn as plain text, never as markup.
 */
export interface EarlierAnswer {
  readonly type: 'earlier-answer'
  readonly id: string
  readonly text: string
}

/**
 * How the person answered a card, so it is drawn settled: a question whose
 * choice was sent, a confirmation agreed to or declined, a change undone.
 */
export type CardAnswer = 'answered' | 'agreed' | 'declined' | 'undone' | 'expired'

/**
 * A change card: live, or shown again from the app's previous conversation
 * (`earlier`), where it goes back to the checkpoint made before its request
 * while that checkpoint is kept, through History's own going back.
 */
export type ChangeItem = ChangeFrame & {
  readonly answer?: CardAnswer
  readonly earlier?: { readonly checkpointId?: string | undefined }
}

/**
 * A stopped request as the chat keeps it: `requestBack` when the message box
 * took the request's words back, so the message may say where they are.
 */
export type StoppedItem = StoppedFrame & { readonly requestBack?: boolean }

/** One entry of the transcript, in arrival order. */
export type TranscriptItem =
  | PersonMessage
  | EarlierAnswer
  | ContentFrame
  | (QuestionFrame & { readonly answer?: CardAnswer })
  | (ConfirmFrame & { readonly answer?: CardAnswer })
  | ProgressFrame
  | ChangeItem
  | StoppedItem
  | ErrorFrame

/** The app this window shows, as `ready` names it. */
export interface WindowApp {
  readonly name: string
  readonly logo: AppLogo | null
}

/** One app of "Your apps", as the native side lists it (`apps_list`). */
export interface ListedApp {
  readonly id: string
  readonly name: string
  readonly logo: AppLogo | null
  /** This window shows it. */
  readonly here: boolean
  /** Another window shows it. */
  readonly openElsewhere: boolean
}

/** A read the panel asked for, and what came back. */
export type ReadState<T> =
  | { readonly kind: 'idle' }
  | { readonly kind: 'reading' }
  | { readonly kind: 'read'; readonly value: T }

export type PanelTab = 'chat' | 'context' | 'history'

/** What the native side says about this computer (`machine_facts`). */
export interface MachineFacts {
  readonly memoryGb: number
  readonly diskFreeGb: number
  readonly ollamaInstalled: boolean
  /**
   * An AI on this computer (Ollama or Sovrium's own runtime) is offered here:
   * false on Windows, where who answers on its port cannot be named yet.
   */
  readonly localAi: boolean
  /** The local models' measured scores, from the shipped catalogue: a model with no row has none. */
  readonly measuredScores: readonly MeasuredScore[]
}

/** One measured score of a local model, in one context, as the native side ships it. */
export interface MeasuredScore {
  /** The model's tag, as a proposal names it. */
  readonly model: string
  /** Where it was measured: only `builder` (the desktop builder) is shown here. */
  readonly context: string
  readonly tasksPassed: number
  readonly tasksTotal: number
  readonly safetyPassed: number
  readonly safetyTotal: number
  readonly harnessVersion: number
  readonly measuredOn: string
}

/**
 * Who answers a kept AI: one of the engine's providers, or Sovrium's own model
 * runtime (`sovrium-local`, [internal ref]), which only the native side keeps (it
 * hands the builder its loopback address as `openai-compatible`).
 */
export type AiKind = SupportedAiProvider | 'sovrium-local'

/** An AI the person can keep for every app: a provider, its model, and an address only when it needs one. */
export interface AiChoice {
  readonly kind: AiKind
  readonly model: string
  readonly baseUrl?: string
}

/** The AI the native side keeps (`ai_choice_read`): never the key, only whether one is kept. */
export interface AiChoiceView {
  readonly choice: AiChoice | null
  readonly hasKey: boolean
  /** Whether the kept choice runs on this computer, as the shell says it; the window never reads an address. */
  readonly onThisComputer?: boolean
}

/**
 * One `ai-choice:changed` event ([internal ref] D7): the choice the native side keeps,
 * sent to every window each time it is written or removed; never an address or a key.
 */
export interface AiChoiceChange {
  readonly choice: Pick<AiChoice, 'kind' | 'model'> | null
  /** Whether the kept choice runs on this computer, as the shell says it. */
  readonly onThisComputer?: boolean
}

/** Where a download of a local model stands, as the native side reports it. */
export type LocalModelPhase =
  'waiting-for-ollama' | 'downloading' | 'verifying' | 'ready' | 'failed'

/** One `local-model:progress` event. */
export interface LocalModelProgress {
  readonly model: string
  readonly phase: LocalModelPhase
  readonly completedBytes: number
  readonly totalBytes: number
  readonly code?: string
}

/** One model of Sovrium's own runtime's catalogue, as `own_runtime_status` lists it. */
export interface OwnRuntimeModel {
  /** The catalogue's id, the same tag a local model has: what is installed, never shown. */
  readonly id: string
  readonly name: string
  readonly sizeBytes: number
  readonly installed: boolean
}

/**
 * What Sovrium's own model runtime offers on this computer (`own_runtime_status`,
 * [internal ref]): offered only once a signed runtime exists for it.
 */
export interface OwnRuntimeStatus {
  readonly offered: boolean
  readonly runtimeSizeBytes: number
  readonly runtimeInstalled: boolean
  readonly models: readonly OwnRuntimeModel[]
}

/** One `own-runtime:state` event: the own runtime starting, running, or not started. */
export interface OwnRuntimeStartState {
  readonly model: string
  readonly state: 'starting' | 'running' | 'failed'
  readonly code?: 'not-started' | 'not-offered' | 'cancelled' | 'exited'
}

/** One tool whose data Sovrium brings over (`start_tools_list`), in the interface's language. */
export interface StartTool {
  readonly id: string
  readonly name: string
  /** What comes across, in plain words. */
  readonly bringsOver: string
  /** The tool can export a file Sovrium reads. */
  readonly exportFile: boolean
  /** Sovrium can connect to the tool with an access token and fetch what to bring over. */
  readonly connect: boolean
  /** Where the person finds the ID of what to bring over, when the tool connects. */
  readonly sourceHint?: string
}

/** One ready-made app (`start_ready_list`): named for what it does. */
export interface ReadyApp {
  readonly id: string
  readonly name: string
  readonly does: string
}

/** The ready-made apps of one need, in the order Welcome shows them. */
export interface ReadyGroup {
  readonly need: string
  readonly apps: readonly ReadyApp[]
}

/** How the app is made, as `app_create` takes it: the door, and what the door chose. */
export type StartDoor =
  | { readonly door: 'description' }
  | { readonly door: 'template'; readonly template: string }
  | { readonly door: 'tool'; readonly tool: string; readonly source: 'file' }
  | {
      readonly door: 'tool'
      readonly tool: string
      readonly source: 'token'
      readonly token: string
      /** The ID of what to bring over (a base, a form, a spreadsheet…), never a secret. */
      readonly sourceId: string
    }
  | {
      readonly door: 'link'
      /** The sha256 of the inspection the window showed: another one answers that the link expired. */
      readonly sha256: string
    }

/** What a start through the tool door brought over, and what it left, with why. */
export interface StartReport {
  readonly cameAcross: readonly { readonly what: string; readonly count: number }[]
  readonly left: readonly { readonly what: string; readonly why: string }[]
}

/** One step of a start (`start:progress`), with the counts known so far. */
export interface StartProgress {
  readonly phase: string
  readonly tables?: number
  readonly records?: number
  readonly forms?: number
}

/** One password or key the open app asks for (`app_secrets_list`): never its value. */
export interface DeclaredSecret {
  readonly name: string
  /** The service it is for, in plain words; empty when the app does not say. */
  readonly service: string
  readonly isSet: boolean
}
