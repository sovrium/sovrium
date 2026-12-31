/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { toSafeAssetUrl } from '@/domain/kernel/url/asset-url-safety'
import { interpolateTemplateVariables } from '@/domain/models/app/pages/template-variable-service'
import {
  expandedReferenceOf,
  isComponentReferenceNode,
} from '@/presentation/render/resolve/component-reference'
import type { ComponentMeta } from './structured-data-from-component'
import type { Components } from '@/domain/models/app/components'
import type {
  ComponentReference,
  SimpleComponentReference,
} from '@/domain/models/app/components/reference'
import type { Component } from '@/domain/models/app/pages/components'
import type { OpenGraph } from '@/domain/models/app/pages/meta'

/**
 * A template's Open Graph value with its placement variables filled, by the
 * same token rule as the template's body ({@link interpolateTemplateVariables}):
 * whole names only (`$image` never fills the start of `$imageAlt`), and each
 * value inserted exactly as written.
 */
function substituteMetaVariables(
  value: string | undefined,
  vars: Record<string, string | number | boolean> | undefined
): string | undefined {
  if (!value || !vars) return value
  return interpolateTemplateVariables(value, vars)
}

/**
 * A record value the page never filled: the reader may not read it, or no
 * record is bound where the template was placed. Its placeholder is not a value
 * to share.
 */
const UNFILLED_RECORD_VALUE = /\$record\.[A-Za-z_]/

/**
 * One Open Graph value of a template, its variables filled, or `undefined` when
 * a record value in it was never filled.
 */
function filledMetaValue(
  value: string | undefined,
  vars: Record<string, string | number | boolean> | undefined
): string | undefined {
  const filled = substituteMetaVariables(value, vars)
  return filled === undefined || UNFILLED_RECORD_VALUE.test(filled) ? undefined : filled
}

/**
 * A template's sharing image, filled from the placement's values. An address a
 * value filled (from a record, a route, or the author's own values) is held to
 * the address check ({@link toSafeAssetUrl}): a web address or a path on this
 * site is kept, anything else leaves the tag out. An address the author wrote
 * whole is kept as written.
 */
function filledMetaImage(
  value: string | undefined,
  vars: Record<string, string | number | boolean> | undefined
): string | undefined {
  const filled = filledMetaValue(value, vars)
  return filled === undefined || filled === value ? filled : toSafeAssetUrl(filled)
}

/**
 * Extracts Open Graph meta from a component's meta configuration. A value left
 * out (see {@link filledMetaValue}, {@link filledMetaImage}) leaves the page's
 * own value, if any, in place.
 *
 * @param meta - Component meta configuration
 * @param vars - Variables for substitution
 * @returns Partial Open Graph configuration
 */
function extractOpenGraphFromComponentMeta(
  meta: ComponentMeta | undefined,
  vars: Record<string, string | number | boolean> | undefined
): Partial<OpenGraph> | undefined {
  if (!meta) return undefined

  const image = meta.image ? filledMetaImage(meta.image, vars) : undefined
  const title = meta.title ? filledMetaValue(meta.title, vars) : undefined
  const description = meta.description ? filledMetaValue(meta.description, vars) : undefined

  const openGraph = {
    ...(image !== undefined && { image }),
    ...(title !== undefined && { title }),
    ...(description !== undefined && { description }),
  }

  return Object.keys(openGraph).length > 0 ? openGraph : undefined
}

/**
 * The template a section was placed from, and the vars it was placed with.
 *
 * The VALUE, not the key — see `isComponentReferenceNode`. A `specimen` matched
 * the key test and then looked up a template named `[object Object]`, which
 * found nothing; correct output, wrong reason. An EXPANDED reference (inlined
 * by the page pipeline) still names its template and remembers its vars.
 */
function templateReferenceOf(
  section: Component | SimpleComponentReference | ComponentReference
): { readonly name: string; readonly vars: unknown } | undefined {
  const expanded = expandedReferenceOf(section)
  if (expanded !== undefined) return expanded
  if (!isComponentReferenceNode(section)) return undefined
  const reference = section as SimpleComponentReference | ComponentReference
  return 'component' in reference
    ? { name: reference.component, vars: 'vars' in reference ? reference.vars : undefined }
    : { name: reference.$ref, vars: reference.vars }
}

/**
 * Extracts component meta from page sections
 *
 * Processes all sections to find component references, resolves them, and extracts
 * meta information that should be included in the page's Open Graph meta tags.
 *
 * @param sections - Page sections
 * @param components - Available component templates
 * @returns Merged Open Graph configuration from all components
 */
export function extractComponentMetaFromSections(
  sections: ReadonlyArray<Component | SimpleComponentReference | ComponentReference>,
  components?: Components
): Partial<OpenGraph> | undefined {
  if (!sections || !components) return undefined

  // Use functional map/filter instead of loop with mutation
  const openGraphParts = sections
    .map((section) => {
      const reference = templateReferenceOf(section)
      if (reference === undefined) return undefined

      // Find the component template definition
      const template = components.find((b) => b.name === reference.name)
      if (!template?.props?.meta) return undefined

      // Extract Open Graph meta from component meta
      const meta = template.props.meta as ComponentMeta | undefined
      return extractOpenGraphFromComponentMeta(
        meta,
        reference.vars as Record<string, string | number | boolean> | undefined
      )
    })
    .filter((og): og is Partial<OpenGraph> => og !== undefined)

  if (openGraphParts.length === 0) return undefined

  // Merge all Open Graph parts (last one wins for duplicate keys)
  return openGraphParts.reduce((acc, part) => ({ ...acc, ...part }), {})
}
