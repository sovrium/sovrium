/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  placedTemplatesOf,
  renderedNodesWhere,
} from '@/domain/models/app/pages/component-tree-has-type'
import type { App } from '@/domain/models/app'

/**
 * A form with a country rule (`access.countries`) is never placed in a page:
 * a page is cached for everyone, so it cannot be drawn per visitor. A `formRef`
 * placing one, anywhere the page draws (its components, a container's
 * children, a breakpoint, a placed template), is refused when the config is
 * read, naming the page and the form. The author links to the form's own
 * address instead.
 */
export const validateGatedFormPlacements = (app: App): readonly string[] => {
  const gated = new Set(
    (app.forms ?? [])
      .filter((form) => form.access?.countries !== undefined)
      .map((form) => form.name)
  )
  if (gated.size === 0) return []
  const templates = (app.components ?? []) as readonly unknown[]
  return (app.pages ?? []).flatMap((page) => {
    const items = (page.components ?? []) as readonly unknown[]
    const placed = renderedNodesWhere(items, placedTemplatesOf(items, templates), (node) =>
      gated.has(String(node['formRef']))
    ).map((node) => String(node['formRef']))
    return [...new Set(placed)].map(
      (form) =>
        `Page "${page.name}": places the form "${form}" with formRef, but that form has a country rule (access.countries), and a page is cached for everyone; link to the form's own address instead`
    )
  })
}
