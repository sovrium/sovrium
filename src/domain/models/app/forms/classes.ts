/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import {
  COMPONENT_STATE_DESCRIPTIONS,
  COMPONENT_STATE_VARIANTS,
  COMPONENT_STATES,
  type ComponentState,
} from '../component-style'
import { validateClassCharacters, validateClassFunctions } from '../tailwind-class-list'

/**
 * The parts of a hosted form a class list reaches by name, in the order a
 * respondent meets them. The names the page `form` component's parts already
 * use (`title`, `description`, `body`, `label`, `input`, `submit`, `error`,
 * `summary`) keep their meaning; the others name what only a hosted form
 * draws.
 */
export const FORM_PARTS = [
  'root',
  'cover',
  'logo',
  'welcome',
  'title',
  'description',
  'progress',
  'body',
  'step',
  'section',
  'field',
  'label',
  'help',
  'input',
  'option',
  'error',
  'summary',
  'navigation',
  'submit',
  'ending',
] as const

/** One part of a hosted form. */
export type FormPart = (typeof FORM_PARTS)[number]

/** What each part is, as the published schema says it. */
const FORM_PART_DESCRIPTIONS: Readonly<Record<FormPart, string>> = {
  root: "The form's outermost element: its own page's main area, or the box a page places it in.",
  cover: 'The cover image drawn across the top of the form.',
  logo: 'The logo drawn above the title.',
  welcome: 'The welcome screen shown before the first question.',
  title: "The form's title.",
  description: 'The introduction under the title.',
  progress: 'The progress line and its bar on a multi-step or one-question form.',
  body: 'The `<form>` element holding the questions.',
  step: 'Each step of a multi-step form.',
  section: 'Each section heading and its description.',
  field: 'Each question: its label, its control, its help text and its reason when refused.',
  label: "Each question's label.",
  help: "Each question's help text.",
  input: 'Each text box, number box, list and date control.',
  option: 'Each choice of a radio, checkbox or picture question.',
  error: 'The reason written under a refused question.',
  summary: 'The banner listing what was refused, above the questions.',
  navigation: 'The row holding the Back and Next buttons of a step.',
  submit: 'The submit button.',
  ending: 'The page or message shown once the form is sent.',
}

/** A path on this site: one `/`, not followed by a second `/` or `\`, no space, quote or bracket. */
const SITE_PATH = /^\/(?![/\\])[^\s'"()\\]*$/

/** One `url(…)` call and its argument, closed by the first `)`. */
const URL_CALL = /url\(([^)]*)\)/gi

const unquoted = (argument: string): string => argument.trim().replace(/^(['"])(.*)\1$/, '$2')

/** True when every `url(` of the token is closed and names a path on this site. */
const loadsOnlyFromThisSite = (token: string): boolean =>
  !token.replace(URL_CALL, '').toLowerCase().includes('url(') &&
  [...token.matchAll(URL_CALL)].every(([, argument]) => SITE_PATH.test(unquoted(argument ?? '')))

/**
 * Validate a class list written on a form, returning the refusal or `true`.
 *
 * The rules of every class list hold, in their order: the character rule first
 * (`validateClassCharacters`), so a backslash is always reported as a
 * backslash, then the function rule (`validateClassFunctions`), with one
 * widening between them: an arbitrary value may load an image with `url()`
 * when the image is a path on this site, such as a file of the app's public
 * folder, since the browser then asks this server and no other. A `url()`
 * naming another host, a protocol-relative address, a `data:` address or a
 * relative path is refused, quoting the class. Every other function stays
 * refused, even around an admitted `url()`, and its refusal quotes the class
 * as written.
 *
 * The widest rule any class list has: the stylesheet compiler offers the
 * engine only the tokens it accepts, whatever key they came from.
 */
export const validateFormClassList = (value: string): string | true => {
  const characters = validateClassCharacters(value)
  if (characters !== true) return characters
  const outside = value.split(/\s+/).find((token) => !loadsOnlyFromThisSite(token))
  if (outside !== undefined) {
    return `A class on a form may use url() only with a path on this site, starting with a single /; got ${JSON.stringify(outside)}`
  }
  return validateClassFunctions(value, (segment) => segment.replace(URL_CALL, ''))
}

const formClassListCheck = Schema.makeFilter((value: string) => validateFormClassList(value))

/** A form class list, described for the part or the place it lands on. */
const formClassList = (description: string) =>
  Schema.String.pipe(Schema.annotate({ description }), Schema.check(formClassListCheck))

/** A class list under `states`: written without its state prefix, which the engine adds. */
const formStateClassList = (part: FormPart) =>
  Schema.String.pipe(
    Schema.annotate({ description: FORM_PART_DESCRIPTIONS[part] }),
    Schema.check(
      formClassListCheck,
      Schema.makeFilter((value: string) => {
        const prefixes = Object.values(COMPONENT_STATE_VARIANTS) as readonly string[]
        const doubled = value
          .split(/\s+/)
          .find((token) => token.includes(':') && prefixes.includes(token.split(':')[0] ?? ''))
        return (
          doubled === undefined ||
          `A class list under \`states\` is written without its state prefix, which the engine adds; drop it from ${JSON.stringify(doubled)}`
        )
      })
    )
  )

type FormPartClassList = ReturnType<typeof formClassList>

const formPartsStruct = (list: (part: FormPart) => FormPartClassList) =>
  Schema.Struct(
    Object.fromEntries(FORM_PARTS.map((part) => [part, Schema.optional(list(part))])) as Record<
      FormPart,
      Schema.optional<FormPartClassList>
    >
  )

/**
 * Classes on the parts of one form, and per interaction state. A part the
 * form does not draw (no cover, no steps) takes nothing; a part name the list
 * does not hold is refused when the config is read.
 */
export const FormClassesSchema = Schema.Struct({
  parts: Schema.optional(
    formPartsStruct((part) => formClassList(FORM_PART_DESCRIPTIONS[part])).annotate({
      description:
        'Classes added to each named part of the form, over the classes Sovrium draws it with. Tailwind utilities, arbitrary values included.',
    })
  ),
  states: Schema.optional(
    Schema.Struct(
      Object.fromEntries(
        COMPONENT_STATES.map((state) => [
          state,
          Schema.optional(
            formPartsStruct(formStateClassList).annotate({
              description: COMPONENT_STATE_DESCRIPTIONS[state],
            })
          ),
        ])
      ) as Record<ComponentState, Schema.optional<ReturnType<typeof formPartsStruct>>>
    ).annotate({
      description:
        'Classes added to a part only in one state (`hover`, `focusVisible`, `invalid`, `checked`, …), written without the state prefix: the engine adds it.',
    })
  ),
}).annotate({
  identifier: 'FormClasses',
  title: 'Form Classes',
  description:
    "Classes on the parts of this form, by part and by state. Layered over the app's `design.components.form` and under the classes of a page node placing the form; the accessibility floor (the focus ring, the target sizes) still applies after them. An arbitrary value may load an image with `url()` only from a path on this site.",
  examples: [
    {
      parts: { submit: 'rounded-full', label: 'tracking-tight' },
      states: { hover: { submit: 'underline' } },
    },
  ],
})

/** @public */
export type FormClasses = Schema.Schema.Type<typeof FormClassesSchema>

/** Classes on the form's outermost element, after `classes.parts.root`. */
export const FormClassNameSchema = formClassList(
  "Classes added to the form's outermost element, after `classes.parts.root`. Tailwind utilities, arbitrary values included; an arbitrary value may load an image with `url()` only from a path on this site."
)

/** Classes on one question's wrapper. */
export const formQuestionClassName = Schema.optional(
  formClassList(
    "Classes added to this question's wrapper (its label, its control, its help text and its reason when refused), after the form's `classes.parts.field`. Tailwind utilities, arbitrary values included."
  )
)
