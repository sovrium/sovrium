/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The nodes a page draws, each with the values its placement gives it.
 *
 * `component-tree-has-type.ts` reads each template ONCE, as written, which is
 * enough to ask what KIND of thing a page draws. It is not enough to ask what a
 * drawn node SAYS: a template writes `$project`, and each placement fills it
 * through its `vars`, differently from page to page. This walk reads a template
 * once per placement, filled by the substitution the renderer uses
 * (`template-input-service`, `template-variable-service`), so a node read here
 * says what the same node says on the page, and nothing more:
 *
 *  - a name the placement does not fill stays as written, `$` and all;
 *  - the components a page passes into a template's slot are the page's own and
 *    never take the template's values;
 *  - a placement written inside a template passes on what the outer one gave it;
 *  - a template placing itself is read once along each path, as it is drawn.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  referencedTemplateName,
  renderedChildLists,
} from '@/domain/models/app/pages/component-places-service'
import {
  findTemplate,
  type ComponentMatcher,
  type Templates,
  type TreeNode,
} from '@/domain/models/app/pages/component-tree-has-type'
import {
  expandTemplateInputs,
  fillTemplateText,
  substitutableInputsOf,
} from '@/domain/models/app/pages/template-input-service'
import { interpolateTemplateVariables } from '@/domain/models/app/pages/template-variable-service'

/** The values a placement passes: `variables` when it writes them, else `vars`, as the renderer reads. */
export const placementValuesOf = (placement: TreeNode): TreeNode | undefined => {
  const values = placement['variables'] ?? placement['vars']
  return isRecord(values) ? values : undefined
}

/** `template` with the values one placement gives it. */
export const filledTemplate = (template: TreeNode, values: TreeNode | undefined): TreeNode => {
  const inputs = substitutableInputsOf(template)
  if (inputs !== undefined) {
    const undeclared = Object.fromEntries(
      Object.entries(values ?? {}).filter(([name]) => !inputs.has(name))
    )
    return expandTemplateInputs(template, inputs, values, (text) =>
      interpolateTemplateVariables(text, undeclared)
    ).node
  }
  if (values === undefined) return template
  return fillTemplateText(template, (text) =>
    interpolateTemplateVariables(text, values)
  ) as TreeNode
}

/**
 * Every node drawn from `items` that satisfies `keeps`, filled by its
 * placement: a node inside a template comes back once per placement of it.
 *
 * @param items - A page's components, or any list of them
 * @param templates - `app.components`, the templates a placement names
 * @param keeps - Asked of each FILLED node; a placement itself is never asked
 * @param path - The templates being read on the way here, never entered again
 */
export const placedNodesWhere = (
  items: readonly unknown[],
  templates: Templates,
  keeps: ComponentMatcher,
  path: ReadonlySet<string> = new Set()
): readonly TreeNode[] =>
  items.flatMap((node) => {
    if (!isRecord(node)) return []
    const nested = renderedChildLists(node).flatMap((list) =>
      placedNodesWhere(list, templates, keeps, path)
    )
    const name = referencedTemplateName(node)
    if (name === undefined) return keeps(node) ? [node, ...nested] : nested
    const template = path.has(name) ? undefined : findTemplate(templates, name)
    if (!isRecord(template)) return nested
    const body = filledTemplate(template, placementValuesOf(node))
    return [...nested, ...placedNodesWhere([body], templates, keeps, new Set([...path, name]))]
  })
