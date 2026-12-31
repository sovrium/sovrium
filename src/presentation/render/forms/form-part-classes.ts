/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { escapeHtmlDoubleQuotedAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { cn } from '@/presentation/design/class-merge'
import { FIELD_LABEL_CLASS } from './form-field-chrome'
import type { FormPart } from '@/domain/models/app/forms/classes'
import type { ComponentDesignResolution } from '@/presentation/design/resolve-component-classes'

/**
 * The parts of a hosted form an author's `classes` reach by name, written onto
 * the form's rendered markup.
 *
 * A hosted form placed with `formRef` is drawn to an HTML string by the form
 * renderer, which serves the standalone `/forms/:name` page too and knows
 * nothing of the page node that placed it. So the parts are applied to that
 * string, the way the prose parts are applied to rendered markdown: the markup
 * is the engine's own output, its tag shapes are known, and these patterns
 * read that output, never author HTML.
 *
 *  - `title` — the form's heading (`.form-title`);
 *  - `description` — the paragraph under it (`.form-description`);
 *  - `body` — the `<form>` holding the fields;
 *  - `label` — each field's label;
 *  - `optional` — the word after an optional field's label, in a form that
 *    marks its optional fields (`display.requiredMark: optional`);
 *  - `input` — each text control and Select (not a box, a radio, a file or a slider);
 *  - `submit` — the submit button, with the button's focus floor after it;
 *  - `error` — the reason the form runtime writes under a field, carried to it
 *    on the `<form>` as `data-error-class` since the element does not exist yet;
 *  - `summary` — the banner an `onError: { type: message }` form shows above its
 *    fields, carried the same way as `data-summary-class`;
 *  - `cover`, `logo`, `welcome`, `progress`, `step`, `section`, `field`, `help`,
 *    `option` and `navigation` — the hosted form's own blocks, each found by the
 *    class or the data attribute the form renderer gives it;
 *  - `ending` — the success block, carried on the `<form>` as
 *    `data-ending-class` for the one the runtime draws, and written on the one
 *    a post without JavaScript comes back to.
 *
 * `root` is not found here: its element is the page's `<main>` or the box a
 * page places the form in, which the caller holds.
 */

/** Input types that are not a text control: a mark, a slider, a swatch, a file or a button. */
const NON_TEXT_INPUT =
  /\stype="(?:hidden|checkbox|radio|file|range|color|submit|button|image|reset)"/

/** An opening tag whose class list carries `token`. */
const tagWithClassToken = (tag: string, token: string): RegExp =>
  new RegExp(`<${tag}(?=\\s)[^>]*\\sclass="(?:[^"]*\\s)?${token}(?:\\s[^"]*)?"[^>]*>`, 'g')

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** An opening tag carrying the data attribute `name`. */
const tagWithAttribute = (tag: string, name: string): RegExp =>
  new RegExp(`<${tag}(?=\\s)[^>]*\\s${name}="[^"]*"[^>]*>`, 'g')

/** A form part found by an opening tag of the markup. */
type TaggedFormPart = Exclude<FormPart, 'root' | 'input' | 'error' | 'summary' | 'field' | 'ending'>

const PART_TAGS: Readonly<Record<TaggedFormPart, RegExp>> = {
  cover: tagWithAttribute('img', 'data-form-cover'),
  logo: tagWithAttribute('img', 'data-form-logo'),
  welcome: tagWithAttribute('section', 'data-form-welcome'),
  title: tagWithClassToken('h[1-6]', 'form-title'),
  description: tagWithClassToken('p', 'form-description'),
  progress: tagWithAttribute('div', 'data-form-progress'),
  body: /<form(?=[\s>])[^>]*>/g,
  step: tagWithClassToken('div', 'form-step'),
  section: tagWithClassToken('div', 'form-section'),
  label: new RegExp(`<label(?=\\s)[^>]*\\sclass="${escapeRegExp(FIELD_LABEL_CLASS)}"[^>]*>`, 'g'),
  help: tagWithClassToken('small', 'help-text'),
  option: tagWithClassToken('div', 'form-(?:radio|checkbox)-option'),
  navigation: tagWithClassToken('div', 'form-step-nav'),
  submit: /<button(?=\s)[^>]*\stype="submit"[^>]*>/g,
}

/** A question's wrapper: the class token every question's outermost element carries. */
const FIELD_TAG = tagWithClassToken('(?:div|fieldset)', 'form-field')

/** The word after an optional field's label; its classes travel with it when the runtime moves it. */
const OPTIONAL_MARK_TAG = tagWithAttribute('span', 'data-form-optional-mark')

/** The success block a post without JavaScript comes back to. */
const ENDING_TAG = tagWithAttribute('section', 'data-form-success')

/** A text control or a select, but never the hidden honeypot. */
const CONTROL_TAG = /<(?:input|select|textarea)(?=[\s/>])[^>]*>/g
const isTextControl = (tag: string): boolean =>
  !NON_TEXT_INPUT.test(tag) && !tag.includes(' name="_hp"')

const CLASS_ATTRIBUTE = /\sclass="([^"]*)"/

/**
 * A choice field's Select, drawn by the `form-field` island over a skeleton
 * trigger: the `input` part reaches the trigger in the served bytes (sized by
 * the author's classes rather than the default size), and the island's props,
 * so the loaded Select keeps that size.
 */
const SELECT_TRIGGER_TAG = /<button(?=\s)[^>]*\sdata-slot="select-trigger"[^>]*>/g
const SELECT_ISLAND_PROPS =
  /(\sdata-island="form-field"\sdata-island-props=")\{(&quot;kind&quot;:&quot;select&quot;)/g

/** One opening tag, `classes` merged after its own class list (later wins). */
export const withClasses = (tag: string, classes: string): string => {
  const existing = CLASS_ATTRIBUTE.exec(tag)
  if (existing) {
    // The tag's own list is already escaped; only the author's classes are not.
    return tag.replace(
      CLASS_ATTRIBUTE,
      ` class="${cn(existing[1], escapeHtmlDoubleQuotedAttribute(classes))}"`
    )
  }
  const end = tag.endsWith('/>') ? tag.length - 2 : tag.length - 1
  return `${tag.slice(0, end).trimEnd()} class="${escapeHtmlDoubleQuotedAttribute(classes)}"${tag.slice(end)}`
}

/** One attribute added to the first `<form>` tag. */
const withFormAttribute = (html: string, name: string, value: string): string =>
  html.replace(/<form(?=[\s>])/, `<form ${name}="${escapeHtmlDoubleQuotedAttribute(value)}"`)

/** A resolution's part map, read by any part name (a form names parts the registry does not). */
export const partsOf = (
  styles: Pick<ComponentDesignResolution, 'parts'>
): Readonly<Record<string, string | undefined>> => styles.parts

/** The classes a part receives: the author's, then its floor. */
export const partClasses = (
  styles: ComponentDesignResolution,
  part: Exclude<FormPart, 'root'>
): string =>
  [partsOf(styles)[part], (styles.partFloors as Readonly<Record<string, string>>)[part]]
    .filter((c) => c !== undefined && c !== '')
    .join(' ')

/** The Selects of `html` sized by the `input` part — see {@link SELECT_TRIGGER_TAG}. */
const withSelectInputClasses = (html: string, input: string): string =>
  html
    .replace(SELECT_TRIGGER_TAG, (tag) =>
      withClasses(tag.replace(' data-size="default"', ''), input)
    )
    .replace(
      SELECT_ISLAND_PROPS,
      (_match, opening: string, kind: string) =>
        `${opening}{&quot;triggerClassName&quot;:${escapeHtmlDoubleQuotedAttribute(JSON.stringify(input))},${kind}`
    )

/** The question a wrapper holds: the first control name posted inside it, its parts' `[…]` dropped. */
const POSTED_NAME = /\sname="([^"[]+)/

/**
 * Each question wrapper with the `field` classes, then its question's own
 * `className`, then `after` (a placing node's `field` classes). A wrapper is
 * read as the question whose first posted control it holds, before the next
 * wrapper opens.
 */
const withFieldClasses = (html: string, field: string, questions: FormQuestionClasses): string => {
  const { classNames = {}, after = '' } = questions
  if (field === '' && after === '' && Object.keys(classNames).length === 0) return html
  const starts = [...html.matchAll(FIELD_TAG)].map((match) => match.index)
  return html.replace(FIELD_TAG, (tag, offset: number) => {
    const next = starts.find((start) => start > offset) ?? html.length
    const name = POSTED_NAME.exec(html.slice(offset + tag.length, next))?.[1]
    const own = name === undefined ? undefined : classNames[name]
    const classes = [field, own, after].filter((c) => c !== undefined && c !== '').join(' ')
    return classes === '' ? tag : withClasses(tag, classes)
  })
}

/** A question's own `className` by its posted name, and classes drawn after it on every wrapper. */
export interface FormQuestionClasses {
  readonly classNames?: Readonly<Record<string, string>>
  readonly after?: string
}

/**
 * The hosted form's markup with the author's part classes on the elements they
 * name. A form whose node names no part comes back unchanged, byte for byte.
 *
 * @param html - The form body the form renderer drew.
 * @param styles - The part classes, layered by the caller.
 * @param questions - The questions' own `className`s, drawn after the `field` part.
 */
export const applyFormPartClasses = (
  html: string,
  styles: ComponentDesignResolution | undefined,
  questions: FormQuestionClasses = {}
): string => {
  const parts = styles === undefined ? {} : partsOf(styles)
  const withFields = withFieldClasses(html, parts.field ?? '', questions)
  if (styles === undefined || Object.keys(parts).length === 0) return withFields
  const tagged = (
    Object.entries(PART_TAGS) as ReadonlyArray<readonly [TaggedFormPart, RegExp]>
  ).reduce((current, [part, pattern]) => {
    const classes = partClasses(styles, part)
    if (classes === '') return current
    return current.replace(pattern, (tag) => withClasses(tag, classes))
  }, withFields)
  const input = partClasses(styles, 'input')
  const withControls =
    input === ''
      ? tagged
      : withSelectInputClasses(
          tagged.replace(CONTROL_TAG, (tag) =>
            isTextControl(tag) ? withClasses(tag, input) : tag
          ),
          input
        )
  const { optional } = parts
  const withOptional =
    optional === undefined || optional === ''
      ? withControls
      : withControls.replace(OPTIONAL_MARK_TAG, (tag) => withClasses(tag, optional))
  return withEnding(withRuntimeParts(withOptional, styles), partClasses(styles, 'ending'))
}

/** The parts the runtime draws later, carried on the `<form>`: the reason under a question and the banner. */
const withRuntimeParts = (html: string, styles: ComponentDesignResolution): string => {
  const { error } = partsOf(styles)
  const summary = partClasses(styles, 'summary')
  const withError =
    error === undefined || error === '' ? html : withFormAttribute(html, 'data-error-class', error)
  return summary === '' ? withError : withFormAttribute(withError, 'data-summary-class', summary)
}

/** The success block: carried on the `<form>` for the runtime, and on a native post's block. */
const withEnding = (html: string, ending: string): string =>
  ending === ''
    ? html
    : withFormAttribute(html, 'data-ending-class', ending).replace(ENDING_TAG, (tag) =>
        withClasses(tag, ending)
      )
