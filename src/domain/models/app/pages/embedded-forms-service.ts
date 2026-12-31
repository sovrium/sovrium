/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether the forms a page embeds let its reader in — on every component kind
 * whose schema declares `formRef` (`form`, `dialog`), at any depth.
 *
 * The page-level `access` gate (`page-access-check.ts`) has already run by the
 * time this is asked; a page embedding an admin-only `formRef` is answered to a
 * `member` as a page that does not exist, so the restricted form cannot be
 * inferred from the page being there. The router asks it of a visit
 * (`render-page.tsx`), and a press of one of the page's buttons asks it too.
 */

import { pageChildLists, referencedTemplateName } from './component-places-service'
import { sessionGatesAdmit, visibilityOf } from './component-session-visibility-service'
import { readEmbeddedFormRef } from './embedded-form-ref'
import { embeddedFormsAdmit } from './page-access-check'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

type Node = Readonly<Record<string, unknown>>

/**
 * Whether the `condition` / `when` / `roles` of a node leave it on the page: a
 * subtree they hide is not part of the page for that session, so its forms must
 * not keep the page from her.
 */
const isShown = (node: Node, session: SessionInfo | undefined, app: App): boolean => {
  if (referencedTemplateName(node) !== undefined) return true
  const visibility = visibilityOf(node)
  return visibility === undefined || sessionGatesAdmit(visibility, session, app)
}

const formRefsShownIn = (
  nodes: readonly unknown[],
  session: SessionInfo | undefined,
  app: App
): readonly string[] =>
  nodes.flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) return []
    const node = entry as Node
    if (!isShown(node, session, app)) return []
    const own = readEmbeddedFormRef(node)
    return [
      ...(own === undefined ? [] : [own]),
      ...pageChildLists(node).flatMap((list) => formRefsShownIn(list, session, app)),
    ]
  })

/**
 * True when every form `components` embeds and shows to `session` lets her in,
 * or when they embed none. A form that needs a signed-in reader keeps the whole
 * page from a visitor. An email domain does not: the page draws, and the form is
 * left out of it for an account outside the domain (`form-placement-service.ts`).
 */
export const embeddedFormsServe = (
  components: readonly unknown[] | undefined,
  app: App,
  session: SessionInfo | undefined
): boolean => embeddedFormsAdmit(formRefsShownIn(components ?? [], session, app), app, session)
