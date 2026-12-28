/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `$user.id` / `$user.email` conditions and the `when: authenticated` of a
 * page that renders WITHOUT a session — a mounted operator console — judged
 * against the viewer's identity.
 *
 * A mounted page is session-less on purpose (role, groups and the session stay
 * out, so nothing can be read as a role or reach a row filter), which left a
 * `$user.*` comparison resolving to nothing: `$user.email neq $param.email`
 * held on the reader's OWN account page, and the gestures it gated stayed.
 * The route hands the renderer the viewer's id, email and two-step state
 * instead, and this pass answers exactly the conditions that compare one of
 * those fields:
 *
 *   - a condition that does NOT hold removes the node and its subtree, as the
 *     session gate would (exclusion, never `display: none`);
 *   - a condition that holds is answered, and taken off the node, so the
 *     session gate that runs next does not judge it again without a session;
 *   - any other condition — `$user.role`, `$user.language` — is left
 *     untouched for the session gate, which resolves it to nothing, as before;
 *   - `when: authenticated` is answered the same way: a person signed in reads
 *     the node, a key asking in her place does not. `when: unauthenticated` is
 *     left untouched.
 *
 * It runs BEFORE the session gates, and only on a session-less render: with a
 * session, the session gate answers every `$user.*` field itself. A `command`'s
 * authored rows are not judged here: the console declares no identity gate on
 * one, and the session gate keeps judging them as before.
 */

import {
  viewerConditionVerdict,
  viewerPresenceVerdict,
  visibilityOf,
  type ViewerIdentity,
} from '@/domain/models/app/pages/component-session-visibility-service'
import { pruneNodes } from '@/presentation/render/resolve/visibility-filter'
import type { Page } from '@/domain/models/app/pages'

/** The gates of a node's `visibility` an identity answers, each with its verdict. */
const verdictsOf = (node: unknown, identity: ViewerIdentity) =>
  ({
    condition: viewerConditionVerdict(node, identity),
    when: viewerPresenceVerdict(node, identity),
  }) as const

/**
 * The node with each answered gate removed from its `visibility`, at the
 * position {@link visibilityOf} read it at: `props.visibility` first, then the root.
 */
const withoutAnswered = (node: object, identity: ViewerIdentity): object => {
  const answered = Object.entries(verdictsOf(node, identity))
    .filter(([, verdict]) => verdict !== undefined)
    .map(([gate]) => gate)
  if (answered.length === 0) return node
  const left = (visibility: object) =>
    Object.fromEntries(Object.entries(visibility).filter(([gate]) => !answered.includes(gate)))
  const { props } = node as { readonly props?: Readonly<Record<string, unknown>> }
  const fromProps = props?.['visibility']
  return typeof fromProps === 'object' && fromProps !== null
    ? { ...node, props: { ...props, visibility: left(fromProps) } }
    : { ...node, visibility: left(visibilityOf(node) ?? {}) }
}

/**
 * Resolve every `$user.id` / `$user.email` condition and every `when:
 * authenticated` of `components` against `identity`, at any depth. `undefined`
 * identity — a standalone app, or a render that has a session — returns the
 * tree unchanged.
 */
export function applyViewerIdentityConditions(
  components: Page['components'],
  identity: ViewerIdentity | undefined
): Page['components'] {
  if (!components || identity === undefined) return components
  return pruneNodes(components, {
    keep: (node) => !Object.values(verdictsOf(node, identity)).includes(false),
    reshape: (node) => withoutAnswered(node, identity),
  }) as Page['components']
}
