/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One form's own look: its `classes` on its parts, its `className` on its root
 * and on each question, and its `design` (colours, dark colours, corner radii)
 * written as custom properties on its root, so they reach nothing outside it.
 *
 * Layers, first to last: Sovrium's classes, the app's `design.components.form`,
 * the form's `classes`, the form's and the question's `className`, then, for a
 * form a page places, the placing node's `classes`; the floor (the focus ring)
 * lands after all of them.
 *
 * The design is a `<style>` keyed on the form's root (`data-form-design`): the
 * colours write both the role variable and its `--color-*` registration, since
 * a registration resolves at `:root` and is inherited as a literal
 * (`infrastructure/css/theme/scoped-theme-layer.ts`), and the dark colours ride
 * the document's own scheme class.
 */

import { escapeCssValue } from '@/domain/kernel/sanitize/css-value-escaping'
import { escapeHtmlDoubleQuotedAttribute } from '@/domain/kernel/sanitize/html-escaping'
import {
  COLOR_TO_SV_TOKEN,
  DESIGN_COLOR_VARS,
} from '@/domain/models/app/design/default-design.generated'
import { cn } from '@/presentation/design/class-merge'
import {
  resolveComponentStyle,
  type ComponentDesignResolution,
} from '@/presentation/design/resolve-component-classes'
import {
  applyFormPartClasses,
  partsOf,
  withClasses,
  type FormQuestionClasses,
} from './form-part-classes'
import type { ComponentStyle, Design } from '@/domain/models/app/design'
import type { Form } from '@/domain/models/app/forms'

type Tokens = Readonly<Record<string, string>> | undefined

/** The declarations one colour writes: its registration, its role variable, its Sovrium token. */
const colourLines = (colors: Tokens): readonly string[] =>
  Object.entries(colors ?? {}).flatMap(([name, value]) => {
    const css = escapeCssValue(value)
    const role = DESIGN_COLOR_VARS[name]
    const sv = COLOR_TO_SV_TOKEN[name]
    return [
      `--color-${name}:${css}`,
      ...(role === undefined ? [] : [`--${role}:${css}`]),
      ...(sv === undefined ? [] : [`--sv-${sv}:${css}`]),
    ]
  })

/** The declarations the form's corner radii write. */
const radiusLines = (radius: Tokens): readonly string[] =>
  Object.entries(radius ?? {}).map(([name, value]) => `--radius-${name}:${escapeCssValue(value)}`)

/** The attribute selector of a form's root. */
const rootSelector = (name: string): string =>
  `[data-form-design="${name.replace(/["\\]/g, (c) => `\\${c}`)}"]`

/** The rule of one scheme, or nothing when it declares nothing. */
const rule = (selector: string, lines: readonly string[]): string =>
  lines.length === 0 ? '' : `${selector}{${lines.join(';')}}`

/** The `<style>` carrying a form's own design, or `''` when it declares none. */
export const formDesignStyle = (form: Readonly<Form>): string => {
  const { design } = form
  if (design === undefined) return ''
  const selector = rootSelector(form.name)
  const css =
    rule(selector, [...colourLines(design.colors), ...radiusLines(design.radius)]) +
    rule(`html:is(.dark, [data-theme='dark']) ${selector}`, colourLines(design.darkColors))
  return css === '' ? '' : `<style data-form-design-style="">${css}</style>`
}

/** Each question's own `className`, by the name it is posted under, at any depth. */
const questionClassNames = (fields: readonly unknown[]): Readonly<Record<string, string>> =>
  Object.fromEntries(
    fields.flatMap((field) => {
      const f = field as {
        readonly className?: string
        readonly name?: string
        readonly column?: string
        readonly fields?: readonly unknown[]
      }
      const key = f.column ?? f.name
      const own =
        f.className !== undefined && key !== undefined ? [[key, f.className] as const] : []
      return [...own, ...Object.entries(questionClassNames(f.fields ?? []))]
    })
  )

/** The form's own layer, over the app's `design.components.form`. */
const ownStyles = (design: Design | undefined, form: Readonly<Form>): ComponentDesignResolution =>
  resolveComponentStyle(design, 'form', undefined, form.classes as ComponentStyle | undefined)

/** The form's own parts, a placing node's appended after them on every part, the floors last. */
const layered = (
  own: ComponentDesignResolution,
  node: ComponentDesignResolution | undefined
): ComponentDesignResolution => {
  if (node === undefined) return own
  const [mine, theirs] = [partsOf(own), partsOf(node)]
  const names = new Set([...Object.keys(mine), ...Object.keys(theirs)])
  const parts = Object.fromEntries(
    [...names].flatMap((part) => {
      // A placing node's `field` classes are drawn after each question's own `className`.
      if (part === 'field') return mine[part] === undefined ? [] : [[part, mine[part]]]
      const classes = [mine[part], theirs[part]].filter((c) => c !== undefined).join(' ')
      return [[part, classes]]
    })
  )
  return { ...own, parts, partFloors: { ...own.partFloors, ...node.partFloors } }
}

/** True when the form says anything about its root: classes, a `className`, or a design. */
const stylesRoot = (form: Readonly<Form>, own: ComponentDesignResolution): boolean =>
  own.root !== '' || form.className !== undefined || form.design !== undefined

/** The root's opening tag with the form's root classes and its design key. */
const styledRoot = (tag: string, form: Readonly<Form>, own: ComponentDesignResolution): string => {
  const classes = cn(own.root, form.className)
  const keyed =
    form.design === undefined
      ? tag
      : tag.replace(
          /\s*\/?>$/,
          (end) =>
            ` data-form-design="${escapeHtmlDoubleQuotedAttribute(form.name)}"${end.trimStart()}`
        )
  return classes === '' ? keyed : withClasses(keyed, classes)
}

/** The parts of the form's markup, its questions' own `className`s and a placing node's layer. */
const styledParts = (
  html: string,
  form: Readonly<Form>,
  own: ComponentDesignResolution,
  node?: ComponentDesignResolution
): string => {
  const questions: FormQuestionClasses = {
    classNames: questionClassNames(form.fields),
    ...(node === undefined || partsOf(node)['field'] === undefined
      ? {}
      : { after: partsOf(node)['field'] }),
  }
  const styles = layered(own, node)
  return applyFormPartClasses(
    html,
    Object.keys(styles.parts).length === 0 ? undefined : styles,
    questions
  )
}

/**
 * A hosted form's whole page with the form's own look: its parts inside the
 * page's `<main>`, its root classes and design on that `<main>`, the design's
 * `<style>` just before it. A form that says nothing comes back byte for byte.
 */
export const applyHostedFormStyle = (
  page: string,
  design: Design | undefined,
  form: Readonly<Form>
): string => {
  const start = page.indexOf('<main')
  const end = page.lastIndexOf('</main>')
  if (start === -1 || end === -1) return page
  const own = ownStyles(design, form)
  const main = styledParts(page.slice(start, end), form, own)
  const rooted = stylesRoot(form, own)
    ? main.replace(/^<main(?=[\s>])[^>]*>/, (tag) => styledRoot(tag, form, own))
    : main
  return `${page.slice(0, start)}${formDesignStyle(form)}${rooted}${page.slice(end)}`
}

/**
 * A placed form's markup with its own look and the placing node's `classes`
 * after it. Its root is a box around the markup, drawn only when the form
 * styles its own root or carries a design; it carries the form's own root
 * classes only, since the box the page draws around it carries the app's.
 *
 * @param html - The form body the form renderer drew.
 * @param design - The app's `design` key, if any.
 * @param form - The placed form.
 * @param node - The `form` node carrying `formRef`, whose `classes` are read.
 */
export const applyPlacedFormStyle = (
  html: string,
  design: Design | undefined,
  form: Readonly<Form>,
  node: unknown
): string => {
  const nodeClasses = (node as { readonly classes?: ComponentStyle } | undefined)?.classes
  const own = ownStyles(design, form)
  const parts = styledParts(
    html,
    form,
    own,
    resolveComponentStyle(undefined, 'form', undefined, nodeClasses)
  )
  // The box the page draws already carries the app's `design.components.form`
  // root classes: the inner box takes the form's own root classes alone, so
  // the app's are drawn once.
  const formOnly = { ...own, root: ownStyles(undefined, form).root }
  if (!stylesRoot(form, formOnly)) return parts
  return `${formDesignStyle(form)}${styledRoot('<div data-form-root="">', form, formOnly)}${parts}</div>`
}
