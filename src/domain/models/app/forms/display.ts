/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * An image a hosted form draws: a path on this site (`/brand/cover.avif`, as
 * served from the app's public files) or an `https://` address. Anything else
 * (`javascript:`, `data:`, `http://`, an address opening with `//`, a relative
 * path) is refused when the config is read, since the browser would fetch it on
 * every visitor's behalf.
 */
const FORM_IMAGE_SOURCE_PATTERN =
  // eslint-disable-next-line no-control-regex -- the control range is the point: a source carrying one is refused
  /^(?![\s\S]*[\s\u0000-\u001f\u007f])(?:https:\/\/[^/\s][^\s]*|\/(?![/\\])[^\s]+)$/

const formImageSourceMessage = (source: string): string =>
  `A form image must be a path on this site (starting with /) or an https:// address; got ${JSON.stringify(source)}`

export const formImageSourceCheck = Schema.makeFilter<string>(
  (source) => FORM_IMAGE_SOURCE_PATTERN.test(source) || formImageSourceMessage(source),
  { toJsonSchema: () => ({ pattern: FORM_IMAGE_SOURCE_PATTERN.source }) }
)

/** The icon formats every browser draws in a tab. */
const FORM_FAVICON_PATTERN = /\.(?:ico|png|svg)$/i

const formFaviconCheck = Schema.makeFilter<string>(
  (source) =>
    (FORM_IMAGE_SOURCE_PATTERN.test(source) && FORM_FAVICON_PATTERN.test(source)) ||
    `A form favicon must be a path on this site (starting with /) or an https:// address ending in .ico, .png or .svg; got ${JSON.stringify(source)}`,
  { toJsonSchema: () => ({ pattern: FORM_IMAGE_SOURCE_PATTERN.source }) }
)

/** An image drawn on the hosted form's page, with the text that replaces it. */
const formDisplayImage = (what: string) =>
  Schema.Struct({
    src: Schema.String.annotate({
      description: `Where the ${what} is read from: a path on this site, such as a file of the app's public folder (\`/brand/${what === 'logo' ? 'logo.svg' : 'cover.avif'}\`), or an \`https://\` address. Any other address is refused when the config is read.`,
    }).pipe(Schema.check(formImageSourceCheck)),
    alt: Schema.String.annotate({
      description: `Text read out in place of the ${what} by a screen reader, and shown when it cannot load. An empty string marks the image as decorative. Accepts a \`$t:\` key.`,
    }),
  })

/**
 * Shuffled presentation: the order a respondent meets the questions, and the
 * order a choice question lists its options, drawn anew for each visit. The
 * submission is unaffected: answers are stored by field name and by value.
 */
export const FormShuffleSchema = Schema.Struct({
  questions: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Shows the questions in a new random order at each visit. Questions move only among themselves, inside their own step and under their own section heading: a section heading, a hidden field, a calculation and every field named in `keepInPlace` keep their place.',
      defaultNote: 'false',
    })
  ),
  keepInPlace: Schema.optional(
    Schema.Array(Schema.String).annotate({
      description:
        'Names of the fields that keep their written position while the other questions are shuffled, such as a name asked first or a consent asked last. Each must be a field of the form.',
    })
  ),
  options: Schema.optional(
    Schema.Array(Schema.String).annotate({
      description:
        "Names of the choice fields whose options are listed in a new random order at each visit. Each must be a field of the form offering choices (a select, multi-select, radio or ranking question, or a table field bound to a select column). The value stored is the chosen option's, whatever its place.",
    })
  ),
}).annotate({
  identifier: 'FormShuffle',
  title: 'Form Shuffle',
  description:
    'Random order, drawn anew at each visit, for the questions of a form and for the options of the choice fields named.',
})

/** @public */
export type FormShuffle = Schema.Schema.Type<typeof FormShuffleSchema>

/**
 * A welcome screen the hosted form opens on: a heading, a short text and a
 * start button, before the first question. Shown on a first visit only: an
 * edit link, a resumed draft and a page drawn again after a refused post open
 * on the questions.
 */
export const FormWelcomeSchema = Schema.Struct({
  title: Schema.optional(
    Schema.String.annotate({
      description:
        'Heading of the welcome screen, printed as text. Accepts a `$t:` key. Cannot recall an answer: nothing has been answered yet.',
      defaultNote: "the form's title",
    })
  ),
  description: Schema.optional(
    Schema.String.annotate({
      description:
        'Text under the heading, with the inline markdown of a form description: links (always opened in a new tab), bold, italic, code and line breaks. Accepts a `$t:` key.',
      defaultNote: "the form's description",
    })
  ),
  startLabel: Schema.optional(
    Schema.String.annotate({
      description:
        'Text of the button that starts the form and shows its first question. Accepts a `$t:` key.',
      defaultNote: 'Start, in the page language',
    })
  ),
}).annotate({
  identifier: 'FormWelcome',
  title: 'Form Welcome',
  description:
    "A welcome screen before the first question: the form's cover and logo, a heading, a short text and a start button. Shown on a first visit only, never on an edit link, a resumed draft or a page drawn again after a refused post, and not when the form is placed in a page with `formRef`. Nothing about having started is stored, so a reload shows it again.",
})

/** @public */
export type FormWelcome = Schema.Schema.Type<typeof FormWelcomeSchema>

/**
 * How a multi-step or one-question form shows a respondent's progress. That it
 * sits on one of those layouts is judged where the form is read, since it
 * spans the form's `layout`.
 */
export const FormProgressSchema = Schema.Struct({
  format: Schema.optional(
    Schema.Literals(['count', 'percent']).annotate({
      description:
        'How the progress line reads: `count` names the step or question and the total (Step 2 of 4), `percent` the share of the steps (or questions) of the path already passed, rounded down (25% done), 100% on the review page or the summary.',
      defaultNote: 'count',
    })
  ),
  bar: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "Draws a progress bar under the line on a multi-step form; its value is the percentage and its text the line's words. A one-question form always draws one.",
      defaultNote: 'false',
    })
  ),
}).annotate({
  identifier: 'FormProgress',
  title: 'Form Progress',
  description:
    'How a multi-step or one-question form shows progress: as a count or a percentage, with or without a bar. Refused on a single-page form, which has nothing to count.',
})

/** @public */
export type FormProgress = Schema.Schema.Type<typeof FormProgressSchema>

/** A whole number of minutes, from 1 to 120, written `3m`. */
const TIME_TO_COMPLETE_PATTERN = /^(?:[1-9]|[1-9]\d|1[01]\d|120)m$/

const timeToCompleteCheck = Schema.makeFilter<string>(
  (value) =>
    TIME_TO_COMPLETE_PATTERN.test(value) ||
    `A form's time to complete is a whole number of minutes from 1 to 120 followed by m, such as 3m; got ${JSON.stringify(value)}`,
  { toJsonSchema: () => ({ pattern: TIME_TO_COMPLETE_PATTERN.source }) }
)

/**
 * Form Display
 *
 * Cosmetic display options for the form renderer. None affect submission
 * semantics — only how the form looks to the submitter.
 */
export const FormDisplaySchema = Schema.Struct({
  /** Per-form theme overrides. */
  theme: Schema.optional(
    Schema.Struct({
      primaryColor: Schema.optional(
        Schema.String.annotate({
          description: 'Colour used for the submit button and other accents on this form only.',
        })
      ),
      backgroundColor: Schema.optional(
        Schema.String.annotate({ description: 'Background colour behind this form only.' })
      ),
      borderRadius: Schema.optional(
        Schema.String.annotate({
          description: "How rounded the corners of this form's inputs and buttons are.",
        })
      ),
    }).annotate({
      description:
        'Colour and corner overrides applied to this form only, on top of the app design.',
    })
  ),
  /** Submit button label (`Submit` by default; supports `$t:` keys). */
  submitLabel: Schema.optional(
    Schema.String.annotate({
      description: 'Text printed on the submit button. Accepts a `$t:` key.',
      defaultNote: 'Submit',
    })
  ),
  /**
   * Submit button text while the submission is in flight (`Sending…` by
   * default, in the page language; supports `$t:` keys). The button also
   * draws a spinner and is disabled for that time, so a second press or
   * Enter sends nothing. On a multi-step form it applies to the final submit;
   * Next always shows the built-in word, since its request only checks a step.
   */
  pendingLabel: Schema.optional(
    Schema.String.annotate({
      description:
        'Text printed on the submit button, beside a spinner, while the submission is in flight. The button is disabled for that time, so a second press sends nothing; when the success redirects to another page it stays so until the page has gone. Accepts a `$t:` key.',
      defaultNote: 'Sending…, in the page language',
    })
  ),
  /** An image drawn across the top of the hosted form's page, above its title. */
  coverImage: Schema.optional(
    formDisplayImage('cover image').annotate({
      description:
        "An image drawn across the top of the form's own page, above its title, on every step. A form placed in a page with `formRef` does not draw it: the host page has its own header.",
    })
  ),
  /** A logo drawn above the hosted form's title. */
  logo: Schema.optional(
    formDisplayImage('logo').annotate({
      description:
        "A logo drawn above the title of the form's own page, on every step. A form placed in a page with `formRef` does not draw it.",
    })
  ),
  /** The icon the browser tab shows for the hosted form's page. */
  favicon: Schema.optional(
    Schema.String.annotate({
      description:
        "The icon the browser tab shows for the form's own page, in place of the app's: a path on this site or an `https://` address, ending in `.ico`, `.png` or `.svg`. The app's other pages keep their own icon.",
    }).pipe(Schema.check(formFaviconCheck))
  ),
  /** Random order for the questions, and for the options of named choice fields. */
  shuffle: Schema.optional(FormShuffleSchema),
  /** A welcome screen with its own start button, before the first question. */
  welcome: Schema.optional(FormWelcomeSchema),
  /** How a multi-step or one-question form shows progress. */
  progress: Schema.optional(FormProgressSchema),
  /** The author's estimate of how long the form takes, printed under its title. */
  timeToComplete: Schema.optional(
    Schema.String.annotate({
      description:
        "The author's estimate of how long the form takes, a whole number of minutes from 1 to 120 written `3m`, printed as Takes about 3 minutes under the form's title and on its welcome screen. The engine does not measure it. Refused beside `availability.timeLimit`.",
    }).pipe(Schema.check(timeToCompleteCheck))
  ),
  /** Numbers before the questions' labels. */
  questionNumbers: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "Prints a number before each question's label (a table field, a standalone question, a signature), never before a section, a hidden field, a calculation or media. The numbers follow the order drawn and the questions shown, across steps, and renumber when a condition shows or hides a question. Messages and stored answers name a question by its label alone.",
      defaultNote: 'false',
    })
  ),
  /**
   * Which fields carry a mark: the required ones (`*`, explained by a legend)
   * or the optional ones (the word « Optional » after the label). Two answers,
   * because the right one depends on the form; no third that marks neither,
   * which would leave the reader guessing what they may skip.
   */
  requiredMark: Schema.optional(
    Schema.Literals(['asterisk', 'optional']).annotate({
      description:
        "Which fields the form marks. `asterisk` puts `*` after each required field's label and explains it in a line at the top. `optional` writes Optional (in the page language) after each optional field's label instead, and draws no `*` and no legend. A required field is announced as required to a screen reader either way.",
      defaultNote: 'asterisk',
    })
  ),
}).annotate({
  identifier: 'FormDisplay',
  title: 'Form Display',
  description: 'Cosmetic display options for the form renderer',
})

/** @public */
export type FormDisplay = Schema.Schema.Type<typeof FormDisplaySchema>

/**
 * A colour of a form's own design: exactly one colour, read by the same rule as
 * `design.colors` (`design/colors.ts`, `ColorValueSchema`), which this slug may
 * not import: a hex literal, or one complete `rgb()`, `hsl()` or `oklch()` call
 * whose arguments are numbers, units and separators only, so nothing after the
 * colour reaches the stylesheet.
 */
const FORM_COLOR =
  /^(?:#(?:[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})|(?:rgba?|hsla?|oklch)\([0-9A-Za-z.,%/+ -]*\))$/

/** A token name, kebab-case, as `design.colors` and `design.radius` name theirs. */
const FORM_TOKEN_NAME = /^[a-z]+[a-z0-9]*(-[a-z0-9]+)*$/

/** A corner radius: `0`, or a number with `px`, `rem`, `em` or `%`. */
const FORM_RADIUS = /^(?:0|\d+(?:\.\d+)?(?:px|rem|em|%))$/

/**
 * Tokens keyed by name. The key is a plain string, so no entry is ever dropped;
 * a name that is not kebab-case is refused by name instead.
 */
const formTokens = (
  what: string,
  value: Readonly<RegExp>,
  valueHint: string,
  description: string
) =>
  Schema.Record(
    Schema.String,
    Schema.String.pipe(
      Schema.annotate({ description: valueHint }),
      Schema.check(
        Schema.makeFilter(
          (token: string) => value.test(token) || `${valueHint}; got ${JSON.stringify(token)}`
        )
      )
    )
  ).pipe(
    Schema.annotate({ description }),
    Schema.check(
      Schema.makeFilter((tokens: Readonly<Record<string, string>>) => {
        const name = Object.keys(tokens).find((key) => !FORM_TOKEN_NAME.test(key))
        return (
          name === undefined ||
          `A ${what} name is kebab-case, starting with a letter (primary, text-muted); got ${JSON.stringify(name)}`
        )
      })
    )
  )

const FORM_COLOR_HINT =
  'Exactly one colour: a hex literal (6 or 8 digits), or one complete rgb(), hsl() or oklch() call with nothing after it'

/**
 * A design of this form's own: colours, dark colours and corner radii that
 * apply inside the form and nowhere else, over the app's `design`. Another
 * form, the page placing it and the rest of the app keep the app's values.
 */
export const FormDesignSchema = Schema.Struct({
  colors: Schema.optional(
    formTokens(
      'colour',
      FORM_COLOR,
      FORM_COLOR_HINT,
      "Colours of this form, keyed as `design.colors` (`primary`, `background`, …); a colour left out keeps the app's."
    )
  ),
  darkColors: Schema.optional(
    formTokens(
      'colour',
      FORM_COLOR,
      FORM_COLOR_HINT,
      "Dark-scheme colours of this form, keyed as `design.darkColors`; a colour left out keeps the app's."
    )
  ),
  radius: Schema.optional(
    formTokens(
      'radius',
      FORM_RADIUS,
      'A corner radius: 0, or a number followed by px, rem, em or %',
      "Corner radii of this form, keyed as `design.radius` (`base`, `full`, …); a radius left out keeps the app's."
    )
  ),
}).annotate({
  identifier: 'FormDesign',
  title: 'Form Design',
  description:
    "Colours and corner radii for this form alone, over the app's `design`: they apply inside the form, on its own page and where a page places it, and never to another form or to the page around it.",
  examples: [{ colors: { primary: '#0f766e', background: '#f8fafc' }, radius: { base: '0' } }],
})

/** @public */
export type FormDesign = Schema.Schema.Type<typeof FormDesignSchema>
