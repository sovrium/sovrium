/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Component-level visibility filtering for the page renderer.
 *
 * EVERY gate excludes — none of them hides with CSS:
 *   - `capability` — fully exclude the component AND its subtree from the SSR
 *     output, based on what the CALLER may do (`applyCallerCapabilityGate`,
 *     in `caller-capability-gate.ts`). The same pass gates a data-table
 *     ACTION COLUMN, which carries its capability at its own root rather than
 *     under `visibility`.
 *   - `condition` / `when` / `roles` — fully exclude the component AND its
 *     subtree from the SSR output, at any depth (see
 *     {@link applyVisibilityToComponents}).
 *   - every gate above also judges a `command`'s authored groups and items.
 *
 * Visibility config is read off `component.visibility` OR
 * `component.props.visibility`. The SESSION half — `when`, `roles`, the
 * `$user.*` `condition`, a session-derived `capability` — is the domain's
 * (`component-session-visibility-service.ts`), so the page a caller is shown
 * and the page buttons that caller may press are judged by one rule. The
 * request-context halves (`query`, `runtime`, `declares`, granted powers on a
 * mount) are judged here.
 */

import { pruneNodes } from '@/domain/models/app/pages/component-prune-service'
import {
  sessionGatesAdmit,
  visibilityOf,
  type SessionVisibility,
} from '@/domain/models/app/pages/component-session-visibility-service'
import { gateCommandRows } from '@/domain/models/app/pages/row-gates-service'
import { isComponentReferenceNode } from '@/presentation/render/resolve/component-reference'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'
import type {
  CallerCapability,
  RuntimeCapability,
} from '@/domain/models/app/pages/components/visibility'
import type { PageCapability } from '@/domain/models/app/pages/requires'

/**
 * Visibility config shape as stored on a component: the session half the
 * domain judges, plus the request-context halves this module judges.
 */
export interface VisibilityConfig extends SessionVisibility {
  /** Rendered only when the HOST app declares this capability. */
  readonly declares?: PageCapability
  /** Rendered only when the HOST app does NOT declare this capability. */
  readonly unlessDeclares?: PageCapability
  readonly unlessCapability?: CallerCapability
  /**
   * Rendered only when the capability can actually RUN here — the host app
   * declares it AND the environment can serve it. Resolved once per request by
   * the caller; see `runtimeGateMet` in `caller-capability-gate.ts`.
   */
  readonly runtime?: RuntimeCapability
  /** Rendered only when the capability CANNOT run here. */
  readonly unlessRuntime?: RuntimeCapability
  /**
   * Rendered only when a declared `page.query` property resolves to a value
   * satisfying the operators — the URL-STATE gate. `name` addresses a
   * `page.query` property rather than a record field, which is why it is not a
   * `$user.*` condition.
   */
  readonly query?: { readonly name: string } & Readonly<Record<string, unknown>>
}

/** The node's `visibility` block — see {@link visibilityOf} for the two positions read. */
export const extractVisibility = (node: unknown): VisibilityConfig | undefined =>
  visibilityOf<VisibilityConfig>(node)

/**
 * True when a node's `condition` / `when` / `roles` gates admit the session.
 *
 * THE one rule both {@link applyVisibilityToComponents} and
 * {@link isComponentHiddenForSession} answer with — a node is on the page for
 * this session exactly when this returns true.
 */
function isNodeVisibleForSession(
  node: unknown,
  session: SessionInfo | undefined,
  app: App
): boolean {
  if (typeof node !== 'object' || node === null) return true
  if (isComponentReferenceNode(node as Page['components'][number])) return true
  const visibility = extractVisibility(node)
  return visibility === undefined || sessionGatesAdmit(visibility, session, app)
}

/**
 * True when a component node carries a `condition` / `when` / `roles`
 * visibility config that EXCLUDES the given session.
 *
 * Consumed by the embedded-formRef passes that run BEFORE the page is pruned
 * (the page-access check and the option-set read): a formRef excluded for this
 * session is not part of the page for that session, so its form-access gate
 * must not 404 the page (the submit endpoint still enforces form access
 * independently). It is the negation of the very predicate
 * {@link applyVisibilityToComponents} prunes with, so the two can never
 * disagree about whether a gated form is on the page.
 */
export function isComponentHiddenForSession(
  node: unknown,
  session: SessionInfo | undefined,
  app: App
): boolean {
  return !isNodeVisibleForSession(node, session, app)
}

/**
 * Removes every component whose `condition` / `when` / `roles` gate excludes
 * the current session, with its whole subtree, at any depth.
 *
 * ─── WHY EXCLUSION, NOT `display: none` ────────────────────────────────────
 *
 * These gates are access controls. A node styled `display: none` still ships
 * its text in the response, where find-in-page, view-source, a copy of the page
 * and every reader that ignores the stylesheet find it, so a gated node is left
 * out of the response. Nothing on the client re-shows such a node, so there is
 * nothing a hidden copy could be kept for.
 *
 * ─── WHY IT RECURSES ───────────────────────────────────────────────────────
 *
 * A gated block is usually inside the layout container that frames it; a gate
 * that stops applying at depth 2 validates and does nothing, which is the
 * worst failure an access control has. Nodes carrying no gate are returned by
 * reference, so an ungated page pays one walk and no copy.
 */
export function applyVisibilityToComponents(
  components: Page['components'],
  session: SessionInfo | undefined,
  app: App
): Page['components'] {
  if (!components) return components
  const keep = (node: unknown) => isNodeVisibleForSession(node, session, app)
  return pruneNodes(components, {
    keep,
    reshape: (node) => gateCommandRows(node, keep),
  }) as Page['components']
}
