/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { isShownToSession } from './component-session-visibility-service'
import {
  findTemplate,
  referencedTemplateName,
  renderedChildLists,
  type Templates,
  type TreeNode,
} from './component-tree-has-type'
import {
  chatAttachmentPolicyOf,
  type ChatAttachmentPolicy,
} from './components/component-types/ai/ai-chat-attachments-validation'
import { checkPageAccess } from './page-access-check'
import { placedNode, placementVars } from './template-placement-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * The chats an app draws that take files, one entry per DRAWING.
 *
 * The same chat id may be drawn twice, with another agent or on another page,
 * and a template is drawn once per placement, with that placement's values. A
 * file sent to a chat is judged on one drawing at a time: its page, what it is
 * drawn in, its agent and its upload rules are always those of the same one.
 */

type Page = NonNullable<App['pages']>[number]

/** One chat, on one page, that takes files. */
export interface ChatDrawing {
  readonly chatId: string
  readonly page: Page
  /** The agent it names; `undefined` when it names none. */
  readonly agent: string | undefined
  readonly policy: ChatAttachmentPolicy
  /** What it is drawn in, outermost first, itself last: each may be hidden from a reader. */
  readonly within: readonly unknown[]
}

/** The agent a chat is drawn with: written beside its type, else in its older `props`. */
const agentOf = (chat: TreeNode): string | undefined => {
  const { agent, props } = chat
  const named = agent === undefined && isRecord(props) ? props['agent'] : agent
  return named === undefined ? undefined : String(named)
}

/** Where the walk stands: the page, its ancestors, and the templates being expanded. */
interface Walk {
  readonly page: Page
  readonly templates: Templates
  readonly within: readonly unknown[]
  readonly expanding: readonly string[]
}

/** The template `node` places, drawn with the values it passes; never one inside itself. */
const placedTemplateOf = (node: TreeNode, walk: Walk, name: string): readonly unknown[] => {
  const template = walk.expanding.includes(name) ? undefined : findTemplate(walk.templates, name)
  return isRecord(template) ? [placedNode(template, placementVars(node))] : []
}

/** Every chat that takes files drawn from `items`, placed templates included. */
const drawingsIn = (items: readonly unknown[], walk: Walk): readonly ChatDrawing[] =>
  items.flatMap((item): readonly ChatDrawing[] => {
    if (!isRecord(item)) return []
    const inside = { ...walk, within: [...walk.within, item] }
    const nested = renderedChildLists(item).flatMap((list) => drawingsIn(list, inside))
    const name = referencedTemplateName(item)
    if (name !== undefined) {
      const body = placedTemplateOf(item, walk, name)
      return [...nested, ...drawingsIn(body, { ...inside, expanding: [...walk.expanding, name] })]
    }
    const { id } = item
    const policy = item['type'] === 'ai-chat' ? chatAttachmentPolicyOf(item) : undefined
    if (policy === undefined || typeof id !== 'string') return nested
    const { page } = walk
    return [{ chatId: id, page, agent: agentOf(item), policy, within: inside.within }, ...nested]
  })

/**
 * Per-`App` memo: what an app draws is fixed by its config, so it is read once,
 * the first time a file is sent; a config reload builds a new `App`.
 */
const drawingsByApp = new WeakMap<App, readonly ChatDrawing[]>()

const chatDrawingsOf = (app: App): readonly ChatDrawing[] => {
  const cached = drawingsByApp.get(app)
  if (cached !== undefined) return cached
  const templates = app.components ?? []
  const drawings = (app.pages ?? []).flatMap((page) =>
    drawingsIn(page.components ?? [], { page, templates, within: [], expanding: [] })
  )
  // eslint-disable-next-line functional/no-expression-statements -- memoization of a pure function over an immutable input is referentially transparent
  drawingsByApp.set(app, drawings)
  return drawings
}

/**
 * The drawings of the chat `chatId` that `session` is shown: on a page its
 * `access` opens to her, hidden from her neither on themselves nor on what holds
 * them ({@link isShownToSession}, as a press on a page's button is judged). The
 * password of a page is the caller's to check. Every drawing of the app is
 * judged, whatever `chatId` names, so the work done tells no known id from an
 * unknown one.
 */
export const chatDrawingsShownTo = (
  app: App,
  chatId: string,
  session: SessionInfo | undefined
): readonly ChatDrawing[] =>
  chatDrawingsOf(app)
    .filter(
      (drawing) =>
        checkPageAccess(drawing.page.access, app, session).allowed &&
        drawing.within.every((node) => isShownToSession(node, session, app))
    )
    .filter((drawing) => drawing.chatId === chatId)
