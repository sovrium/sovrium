/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement, Fragment, useId } from 'react'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import { resolveComponentStyle } from '@/presentation/design/resolve-component-classes'
import {
  StructuredDataFromComponent,
  type ComponentMeta,
} from '@/presentation/render/page/structured-data-from-component'
import {
  namingReferenceOf,
  isComponentReferenceNode,
} from '@/presentation/render/resolve/component-reference'
import { useComponentInLanguage } from '../i18n/component-in-language'
import { resolveI18nContent } from '../i18n/i18n-content-resolver'
import {
  resolveChildTranslation,
  resolveComponentTranslationTokens,
} from '../i18n/translation-handler'
import {
  substituteVariableValues,
  substitutePropsVariables,
  substituteChildrenVariables,
} from '../i18n/variable-substitution'
import { buildComponentProps, pickAuthoredShapeFields } from '../props/component-builder'
import { tablesDrawnFrom } from '../props/component-for-served-fields'
import { nodeMarkupAttributes } from '../props/node-markup-attributes'
import { resolveTypeSpecificInputs } from '../props/resolve-type-specific-inputs'
import { buildResponsiveChildrenVariants } from '../props/responsive-children-builder'
import { buildResponsiveContentVariants } from '../props/responsive-content-builder'
import { mergeResponsiveProps } from '../props/responsive-props-merger'
import { buildTypeSpecificElementProps } from '../props/type-specific-props-builder'
import {
  extractComponentReference,
  renderComponentReferenceError,
} from '../registry/component-reference-handler'
import { resolveUnexpandedReference } from '../registry/component-resolution'
import { dispatchComponentType } from '../registry/component-type-dispatcher'
import {
  componentField,
  entryAsComponent,
  rewriteComponent,
  type ComponentEntry,
  type ComponentResponsive as Responsive,
} from '../resolve/component-rewrite'
import { buildInteractionProps } from '../styling/interaction-props-builder'
import { substituteThemeTokens } from '../styling/theme-tokens'
import { placeIdOf, withFieldControlId } from './field-control-id'
import { drawnElementOf } from './html-element-renderer'
import { renderedVariantOf } from './rendered-variant'
import { childrenToRender } from './slot-children'
import type { RouteParams } from '@/domain/kernel/matching/route-matcher'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Buckets } from '@/domain/models/app/buckets'
import type { Components } from '@/domain/models/app/components'
import type {
  ComponentReference,
  SimpleComponentReference,
} from '@/domain/models/app/components/reference'
import type { ComponentStyle, Design } from '@/domain/models/app/design'
import type { Languages } from '@/domain/models/app/languages'
import type { Component, ComponentType } from '@/domain/models/app/pages/components'
import type { VariantOverrides } from '@/domain/models/app/pages/components/responsive'
import type { Tables } from '@/domain/models/app/tables'

/** Component renderer props */
type ComponentRendererProps = {
  readonly component: Component | SimpleComponentReference | ComponentReference
  readonly pageVars?: Record<string, string | number | boolean>
  readonly componentName?: string
  readonly componentInstanceIndex?: number
  readonly components?: Components
  /**
   * App-level `design` key. Threaded on the same
   * channel as `design` — it is app-wide render context, not per-component data
   * — so `design.components[<type>]` can be resolved once per component
   * instance and folded into its class list at the right precedence layer.
   */
  readonly design?: Design
  readonly languages?: Languages
  readonly currentLang?: string
  readonly childIndex?: number
  /** Where the component sits in the page (`0.1.2`), the same in every render root. */
  readonly placePath?: string
  readonly tables?: Tables
  readonly buckets?: Buckets
  /**
   * App-level `auth.landingPath`. Forwarded
   * to the dispatcher so the embedded auth form resolves an
   * `onSuccess.type=role-landing` redirect target.
   */
  readonly landingPath?: string
  readonly routeParams?: RouteParams
  readonly session?: SessionInfo
}

/** Resolve a component reference and draw its template, its error box, or nothing for a gated one. */
function renderComponentReference(
  component: SimpleComponentReference | ComponentReference,
  props: ComponentRendererProps
): ReactElement | null {
  const { refName, vars } = extractComponentReference(component)
  const resolved = resolveUnexpandedReference(refName, props.components, vars)
  if (resolved.kind === 'withheld') return null
  if (resolved.kind === 'missing') {
    return renderComponentReferenceError({ refName, components: props.components })
  }

  return (
    <ComponentRenderer
      component={resolved.component}
      pageVars={props.pageVars}
      componentName={resolved.name}
      componentInstanceIndex={props.componentInstanceIndex}
      components={props.components}
      design={props.design}
      languages={props.languages}
      currentLang={props.currentLang}
      placePath={props.placePath}
      tables={props.tables}
      buckets={props.buckets}
      landingPath={props.landingPath}
      routeParams={props.routeParams}
      session={props.session}
    />
  )
}

/** Draw the children, each one place deeper in the page (`placePath`). */
function renderChildren(
  children: ReadonlyArray<ComponentEntry> | undefined,
  props: ComponentRendererProps
): readonly ReactElement[] {
  if (!Array.isArray(children)) return [] // an unfilled `$children` slot draws nothing

  return children.map((child: ComponentEntry, index: number) =>
    typeof child === 'string' ? (
      resolveChildTranslation(child, props.currentLang, props.languages)
    ) : (
      <ComponentRenderer
        key={index}
        component={child}
        pageVars={props.pageVars}
        components={props.components}
        design={props.design}
        languages={props.languages}
        currentLang={props.currentLang}
        childIndex={index}
        placePath={`${props.placePath ?? ''}.${index}`}
        tables={props.tables}
        buckets={props.buckets}
        landingPath={props.landingPath}
        routeParams={props.routeParams}
        session={props.session}
      />
    )
  ) as ReactElement[]
}

/**
 * Apply page-level variable substitution to component
 */
function applyVariableSubstitution(
  component: Component,
  pageVars: ComponentRendererProps['pageVars']
): Component {
  if (!pageVars) return component
  const content = componentField(component, 'content')
  return rewriteComponent(component, {
    props: substitutePropsVariables(component.props, pageVars),
    children: substituteChildrenVariables(component.children, pageVars),
    content:
      typeof content === 'string'
        ? (substituteVariableValues(content, pageVars) as string)
        : content,
  })
}

/** Add `data-component-type`, and the node's own marks (`nodeMarkupAttributes`). */
function addComponentTypeAttribute(
  elementProps: Record<string, unknown>,
  type: string,
  nodeMarks: Readonly<Record<string, string>>
): Record<string, unknown> {
  return {
    ...elementProps,
    'data-component-type': type,
    ...nodeMarks,
  }
}

/** Check if component has responsive content overrides */
function hasResponsiveContentOverrides(responsive: Responsive): boolean {
  return (
    !!responsive &&
    Object.values(responsive).some(
      (override) => (override as VariantOverrides).content !== undefined
    )
  )
}

/** Check if component has responsive children overrides */
function hasResponsiveChildrenOverrides(responsive: Responsive): boolean {
  return (
    !!responsive &&
    Object.values(responsive).some(
      (override) => (override as VariantOverrides).children !== undefined
    )
  )
}

/**
 * Render component with responsive content variants
 */
function renderWithResponsiveContent(config: {
  responsive: Responsive
  type: ComponentType
  finalElementPropsWithType: Record<string, unknown>
  finalElementPropsWithSpacingAndType: Record<string, unknown>
  hoverData?: { styleContent: string }
  component?: Component
}): ReactElement | null {
  const responsiveVariants = buildResponsiveContentVariants({
    responsive: config.responsive!,
    type: config.type,
    elementProps: config.finalElementPropsWithType,
    elementPropsWithSpacing: config.finalElementPropsWithSpacingAndType,
    component: config.component,
  })

  if (config.hoverData) {
    return (
      <Fragment>
        <style>{config.hoverData.styleContent}</style>
        {responsiveVariants}
      </Fragment>
    )
  }

  return responsiveVariants
}

/**
 * Build responsive children with variant rendering
 */
function buildResponsiveChildren(
  responsive: Responsive,
  baseChildren: readonly ReactElement[],
  props: ComponentRendererProps
): readonly ReactElement[] {
  return buildResponsiveChildrenVariants({
    responsive: responsive!,
    baseChildren,
    renderChild: (child, index, breakpoint, additionalClassName) => {
      if (typeof child === 'string') {
        const resolvedText = resolveChildTranslation(child, props.currentLang, props.languages)
        return (
          <span
            key={`${breakpoint}-${index}`}
            className={additionalClassName}
            data-responsive-breakpoint={breakpoint}
          >
            {resolvedText}
          </span>
        )
      }

      const node = entryAsComponent(child)
      const childWithVisibility = additionalClassName
        ? rewriteComponent(node, {
            props: {
              ...(node.props || {}),
              // The responsive visibility class is a FLOOR, not a default: it
              // is what makes this breakpoint variant appear at the right
              // width, so an author `className` must not be able to drop it.
              className: resolveClasses(
                '',
                undefined,
                (node.props as { className?: string } | undefined)?.className,
                additionalClassName
              ),
            },
          })
        : child

      return (
        <ComponentRenderer
          key={`${breakpoint}-${index}`}
          component={childWithVisibility}
          pageVars={props.pageVars}
          components={props.components}
          design={props.design}
          languages={props.languages}
          currentLang={props.currentLang}
          childIndex={index}
          placePath={`${props.placePath ?? ''}.${breakpoint}${index}`}
          tables={props.tables}
          buckets={props.buckets}
          routeParams={props.routeParams}
          session={props.session}
        />
      )
    },
  })
}

/**
 * Renders a direct component (non-reference): a React component rather than a
 * helper because it calls hooks (`useId`, and its language's entry).
 */
function RenderDirectComponent({
  component,
  props,
}: {
  component: Component
  props: ComponentRendererProps
}): ReactElement | null {
  // Its language's entry (`component-in-language.ts`: hidden, or props replaced), page variables,
  // the `$t:` tokens of its own fields, then a field's control id (`field-control-id.ts`).
  const uniqueId = placeIdOf(props.placePath, useId())
  const localized = useComponentInLanguage(component, props.currentLang, props.languages)
  if (localized === undefined) return null
  const substitutedComponent = withFieldControlId(
    resolveComponentTranslationTokens(
      applyVariableSubstitution(localized, props.pageVars),
      props.currentLang,
      props.languages
    ),
    uniqueId
  )

  const { type, props: componentProps, children } = substitutedComponent
  const content = substituteThemeTokens(
    componentField(substitutedComponent, 'content'),
    props.design
  )
  const topLevelInteractions = componentField(substitutedComponent, 'interactions')
  const i18n = componentField(substitutedComponent, 'i18n')
  const responsive = componentField(substitutedComponent, 'responsive')
  // Support interactions from both top-level field and inside props
  const interactions =
    topLevelInteractions ?? (componentProps?.interactions as typeof topLevelInteractions)
  // The server cannot see the viewport: prop overrides resolve at the `mobile`
  // base, and wider breakpoints arrive as CSS media-query classes and variants.
  const {
    mergedProps: mergedPropsWithVisibility,
    mergedChildren,
    mergedContent,
  } = mergeResponsiveProps(responsive, componentProps, children, content, 'mobile')

  // `design.components[<AUTHORED type>]` in its rendered variant, under `classes`, resolved ONCE
  const designStyles = resolveComponentStyle(
    props.design,
    (substitutedComponent as { authoredType?: string }).authoredType ?? type,
    renderedVariantOf(type, substitutedComponent, mergedPropsWithVisibility),
    (substitutedComponent as { classes?: ComponentStyle }).classes,
    drawnElementOf(type, substitutedComponent, mergedPropsWithVisibility)
  )

  const { elementProps, elementPropsWithSpacing } = buildComponentProps({
    type,
    props: mergedPropsWithVisibility,
    children: mergedChildren,
    content: typeof mergedContent === 'string' ? mergedContent : undefined,
    componentName: props.componentName,
    componentInstanceIndex: props.componentInstanceIndex,
    languages: props.languages,
    currentLang: props.currentLang,
    childIndex: props.childIndex,
    interactions,
    ...pickAuthoredShapeFields(substitutedComponent),
    designStyles,
    design: props.design,
  })

  // Build interaction props using extracted module
  const {
    finalElementProps: interactionElementProps,
    finalElementPropsWithSpacing: interactionElementPropsWithSpacing,
    hoverData,
  } = buildInteractionProps(interactions, uniqueId, elementProps, elementPropsWithSpacing)

  const baseRenderedChildren = renderChildren(
    childrenToRender(type, substitutedComponent, mergedChildren),
    props
  )

  // Resolve i18n content using extracted module
  const { resolvedContent, finalElementProps, finalElementPropsWithSpacing } = resolveI18nContent({
    content: mergedContent,
    i18n,
    currentLang: props.currentLang,
    languages: props.languages,
    elementProps: interactionElementProps,
    elementPropsWithSpacing: interactionElementPropsWithSpacing,
  })

  const nodeMarks = nodeMarkupAttributes(component) // its export id, and the medium it shows on
  const baseElementPropsWithType = addComponentTypeAttribute(finalElementProps, type, nodeMarks)
  const finalElementPropsWithSpacingAndType = addComponentTypeAttribute(
    finalElementPropsWithSpacing,
    type,
    nodeMarks
  )

  // Inject island-specific props for data-table / kanban sections. These
  // properties live on the Component object (not in component.props) and need
  // to be forwarded to the island placeholder renderer. The per-type inputs
  // (field names, field metadata, permissions, normalised views, kanban column
  // options) are resolved from `app.tables`, reduced to what a view serves its
  // reader (`tablesDrawnFrom`); see `resolveTypeSpecificInputs`.
  const tables = tablesDrawnFrom(substitutedComponent, props.tables)
  const { design } = props
  const resolvedTypeInputs = resolveTypeSpecificInputs(type, substitutedComponent, tables, design)

  // Build the type-specific element props forwarded to the island/component
  // renderer (keyed dispatch per component `type`; non-data types pass through
  // the base element props unchanged). See `buildTypeSpecificElementProps`.
  const finalElementPropsWithType = buildTypeSpecificElementProps(type, {
    baseElementPropsWithType,
    component: substitutedComponent,
    componentProps,
    resolved: resolvedTypeInputs,
    currentLang: props.currentLang,
    languages: props.languages,
  })

  // Check if component has meta property with structured data.
  // The `key` is load-bearing, not decoration: this element is spread into the
  // children ARRAY below, and React requires a key on every child of a list.
  // It must not collide with the keys the sibling children already carry —
  // `renderChildren` keys by numeric index and `buildResponsiveChildren` by
  // `<breakpoint>-<index>`, so a non-numeric literal is collision-free.
  const meta = componentProps?.meta as ComponentMeta | undefined
  const structuredDataScript = meta ? (
    <StructuredDataFromComponent
      key="structured-data"
      meta={meta}
    />
  ) : undefined

  // Check if component has responsive content overrides
  if (hasResponsiveContentOverrides(responsive)) {
    return renderWithResponsiveContent({
      responsive,
      type,
      finalElementPropsWithType,
      finalElementPropsWithSpacingAndType,
      hoverData,
      component: substitutedComponent,
    })
  }

  // Check if component has responsive children overrides
  const finalRenderedChildren = hasResponsiveChildrenOverrides(responsive)
    ? buildResponsiveChildren(responsive, baseRenderedChildren, props)
    : baseRenderedChildren

  // Inject structured data script as first child if it exists
  const finalChildren = structuredDataScript
    ? ([structuredDataScript, ...finalRenderedChildren] as readonly ReactElement[])
    : finalRenderedChildren

  // Default rendering without responsive content
  const renderedComponent = dispatchComponentType({
    type,
    elementProps: finalElementPropsWithType,
    elementPropsWithSpacing: finalElementPropsWithSpacingAndType,
    content:
      resolvedContent !== undefined
        ? resolvedContent
        : typeof mergedContent === 'string'
          ? mergedContent
          : undefined,
    renderedChildren: finalChildren,
    languages: props.languages,
    currentLang: props.currentLang,
    interactions,
    action: componentField(substitutedComponent, 'action'),
    component: substitutedComponent,
    rawProps: mergedPropsWithVisibility as Record<string, unknown> | undefined,
    tables,
    buckets: props.buckets,
    landingPath: props.landingPath,
    routeParams: props.routeParams,
    session: props.session,
    placePath: props.placePath,
    designStyles,
    nested: props.childIndex !== undefined, // drawn inside another component, not the page's own
    design: props.design, // unresolved, for the design-console components (`ComponentDispatchConfig`)
  })

  if (hoverData) {
    return (
      <Fragment>
        <style>{hoverData.styleContent}</style>
        {renderedComponent}
      </Fragment>
    )
  }

  return renderedComponent
}

/**
 * ComponentRenderer - Renders a dynamic component based on its type
 *
 * This component handles the recursive rendering of sections, converting
 * the declarative component configuration into React elements.
 * Supports component references for reusable components and design token substitution.
 *
 * @param props - Component props
 * @param props.component - Component configuration from sections schema (can be a direct component or component reference)
 * @param props.componentName - Optional component template name for data-component attribute
 * @param props.componentInstanceIndex - Optional instance index for components used multiple times (for unique data-testid)
 * @param props.components - Optional components array for resolving component references
 * @param props.design - Optional design configuration for token substitution
 * @param props.languages - Optional languages configuration for language-switcher components
 * @param props.currentLang - Current page language (defaults to languages.default)
 * @returns React element matching the component type
 */
export function ComponentRenderer(props: ComponentRendererProps): Readonly<ReactElement | null> {
  const { component } = props

  // Handle component references - supports both { component: 'name' } and { $ref: 'name' } syntaxes.
  //
  // Keyed on the VALUE being a string, not on the key being present. A
  // reference names a template (`SimpleComponentReference.component: string`),
  // and one page component declares a `component` field of its own holding a
  // whole COMPONENT: `specimen`, which draws it. Testing for the key alone
  // would route every specimen into the reference resolver, which would look up
  // a template named `[object Object]` and draw an error box where the drawing
  // should be.
  if (isComponentReferenceNode(component)) {
    return renderComponentReference(
      component as SimpleComponentReference | ComponentReference,
      props
    )
  }

  // Direct component rendering. A reference the page pipeline already inlined
  // (`component-reference-expansion.ts`) is still NAMED by its template, exactly
  // as `renderComponentReference` names the component it resolves — and, like
  // it, carries no `childIndex`.
  return (
    <RenderDirectComponent
      component={component as Component}
      props={namedByExpandedReference(props)}
    />
  )
}

/** The renderer props, named by the template an inlined reference came from. */
function namedByExpandedReference(props: ComponentRendererProps): ComponentRendererProps {
  const expanded = namingReferenceOf(props.component)
  if (expanded === undefined) return props
  return {
    ...props,
    componentName: props.componentName ?? expanded.name,
    childIndex: undefined,
  }
}
