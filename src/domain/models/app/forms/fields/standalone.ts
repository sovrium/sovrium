/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { SelectOptionSourceSchema } from '../../table-option-source'
import { formQuestionClassName } from '../classes'
import { formImageSourceCheck } from '../display'
import {
  commonFieldProps,
  FormFieldAutocompleteSchema,
  FormQuestionWidthSchema,
  FormRecordAudioSchema,
} from '../form-field-props'
import { VisibleWhenConditionSchema } from '../visible-when'
import { FormMediaSchema } from './media'

/**
 * Standalone field input types — used when a form is NOT bound to a table.
 * Mirrors the table field types where the rendering is similar but the value
 * is not persisted into a column directly.
 */
export const StandaloneInputTypeSchema = Schema.Literals([
  'short-text',
  'long-text',
  'email',
  'url',
  'phone',
  'number',
  'date',
  'datetime',
  'time',
  'duration',
  'date-range',
  'select',
  'multi-select',
  'checkbox',
  'radio',
  'rating',
  'attachment',
  'scale',
  'matrix',
  'ranking',
  'address',
  'location',
  'color',
  'password',
  'rich-text',
]).annotate({
  identifier: 'StandaloneInputType',
  title: 'Standalone Input Type',
  description:
    "Input control type for standalone (non-table-bound) fields. `time` asks a time of day and stores it as `HH:MM`; `duration` asks hours and minutes and stores the whole number of seconds; `date-range` asks a start and an end date and stores `{ start, end }`, each `YYYY-MM-DD`, the end on or after the start. `address` asks an address in its parts and stores `{ street, line2, city, region, postalCode, country }`; `location` asks a latitude and a longitude, read from the device on request, and stores `{ latitude, longitude, accuracy }`. `color` asks a colour with the browser's colour picker and stores it as `#rrggbb` in lower case. `password` asks a hidden answer that is never read back: it is stored only as a one-way hash, in a write-only column of the form's table. `rich-text` asks a formatted answer (bold, italic, links and lists) and stores it as cleaned HTML, at most 100,000 characters; on a form writing a table, the column of its name must be a `rich-text` column.",
})

/**
 * One choice a field offers: the value it stores, and the text it shows. Shared
 * by a standalone field's `options` and by a table field's `options`, which
 * names a subset of its select column's values.
 */
export const FormFieldChoiceSchema = Schema.Struct({
  value: Schema.String.annotate({
    description: 'Value stored when this choice is selected.',
  }),
  label: Schema.optional(
    Schema.String.annotate({
      description: 'Text shown for this choice; the value itself is shown when omitted.',
    })
  ),
}).annotate({
  description: 'One choice: the value it stores, and the text it shows.',
})

/**
 * One option a choice question offers: a choice, a condition that offers it
 * only while the other answers allow, and a picture drawn with it. Used for the
 * `options` of a standalone question and of a table field; a matrix's rows and
 * columns stay plain choices.
 */
export const FormFieldOptionSchema = Schema.Struct({
  ...FormFieldChoiceSchema.fields,
  visibleWhen: Schema.optional(
    VisibleWhenConditionSchema.annotate({
      description:
        'Offers this option only while the condition holds on the other answers, in the condition language of a field `visibleWhen`. A chosen option a later answer withdraws is unchosen, and a submitted answer naming it while its condition does not hold is refused like an option the field does not offer. Not available on the options of a ranking.',
    })
  ),
  image: Schema.optional(
    Schema.String.annotate({
      description:
        "A picture drawn above the option's label, which turns the question into a picture choice: a path on this site or an `https://` address. The label stays the option's accessible name. Every option of the question must carry one, on a `radio` or `multi-select` question or a table field's `options`; refused on a `select` list and on a ranking.",
    }).pipe(Schema.check(formImageSourceCheck))
  ),
  limit: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description:
          'How many accepted submissions may choose this option, from 1 to 100000. Each accepted submission choosing it takes one; once none is left the option is drawn as sold out and refused like an option the field does not offer. A deleted or erased submission gives its unit back.',
      }),
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(1),
        Schema.isLessThanOrEqualTo(100_000)
      )
    )
  ),
  showRemaining: Schema.optional(
    Schema.Boolean.annotate({
      description: 'Shows how many are left beside an option that has a `limit`.',
      defaultNote: 'false',
    })
  ),
}).annotate({
  description:
    'One option: the value it stores, the text it shows, an optional condition that offers it, an optional picture, and an optional number of times it may be chosen.',
})

/** @public */
export type FormFieldOption = Schema.Schema.Type<typeof FormFieldOptionSchema>

/**
 * An input mask: `#` a digit, `@` a letter, `*` a letter or a digit, `\` makes
 * the next character literal, and every other character is written for the
 * respondent. The answer is stored as shown.
 */
const MASK_PLACEHOLDER = /[#@*]/

const maskCheck = Schema.makeFilter<string>((mask) => {
  if (/(?:^|[^\\])(?:\\\\)*\\$/.test(mask))
    return `A mask cannot end with a lone \\; got ${JSON.stringify(mask)}`
  return (
    MASK_PLACEHOLDER.test(mask.replace(/\\./g, '')) ||
    `A mask must hold at least one #, @ or * for the respondent to fill; got ${JSON.stringify(mask)}`
  )
})

export const FormFieldMaskSchema = Schema.String.pipe(
  Schema.annotate({
    identifier: 'FormFieldMask',
    title: 'Form Field Mask',
    description:
      'A fixed format for a text or phone answer: `#` is a digit, `@` a letter, `*` a letter or a digit, `\\` makes the next character literal, and every other character is written for the respondent as they type. The answer is stored as shown, and one that does not fill the mask is refused. The format is printed under the field.',
    examples: ['## ## ## ## ##', '(###) ###-####', 'FR## #########'],
  }),
  Schema.check(Schema.isMaxLength(64), maskCheck)
)

/** @public */
export type FormFieldMask = Schema.Schema.Type<typeof FormFieldMaskSchema>

/** A field open only while a condition holds. */
export const formFieldEnabledWhen = Schema.optional(
  VisibleWhenConditionSchema.annotate({
    description:
      'Keeps the field open only while the condition holds on the other answers. While it does not, the field is drawn disabled with what it holds, nothing it holds is sent or stored, and its `required` does not apply. Same condition language as `visibleWhen`.',
  })
)

/** A picture, video, sound, PDF or YouTube or Vimeo video drawn on a question. */
export const formFieldMedia = Schema.optional(
  FormMediaSchema.annotate({
    description:
      "A picture, a video, a sound, a PDF or a YouTube or Vimeo video drawn between the question's label and its control. It moves with the question when the questions are shuffled.",
  })
)

/**
 * The camera an attachment field asks a phone to open instead of its file
 * chooser — the `capture` attribute of the HTML file input. Shared by the
 * standalone and table-bound kinds; refused on a field that takes no file and
 * on the page `file-upload` component (by the form and page validation rules).
 */
export const FormFileCaptureSchema = Schema.Literals(['user', 'environment']).annotate({
  description:
    'Asks a phone to open its camera instead of the file chooser: `user` for the front camera, `environment` for the rear one. A desktop browser ignores it and opens its file chooser. Only on a field that takes a file; the page `file-upload` component does not take it.',
})

/**
 * The text of an attachment field's picker button, in place of the engine's
 * "Choose file" / "Choose files" words. Shared by both field kinds.
 */
export const FormFilePickerLabelSchema = Schema.String.annotate({
  description:
    'Text of the button that opens the file chooser, in place of "Choose file" ("Choose files" when the field takes several). Accepts a `$t:` key, read in the language the form is shown in. Not used with `dropZone: true`, where the drop zone is the picker and keeps its own prompt.',
}).pipe(Schema.check(Schema.isMinLength(1)))

/**
 * A numbered scale: one button per whole number from `min` to `max`, with a
 * label under each end ("Very difficult" … "Very easy"). The `nps` preset is
 * the Net Promoter Score question: 0 to 10, its two ends worded in the page
 * language. The answer is stored as a number.
 */
export const FormScaleSchema = Schema.Struct({
  preset: Schema.optional(
    Schema.Literals(['nps']).annotate({
      description:
        'A ready-made scale. `nps` is the Net Promoter Score question: 0 to 10, its ends labelled "Not at all likely" and "Extremely likely" in the page language. `minLabel` and `maxLabel` may reword its ends; `min` and `max` may not be set beside it.',
    })
  ),
  min: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description: 'The first number of the scale: 0 or 1.',
        defaultNote: '1, or 0 with the nps preset',
      }),
      Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(1))
    )
  ),
  max: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description: 'The last number of the scale, from 2 to 10.',
        defaultNote: '5, or 10 with the nps preset',
      }),
      Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(2), Schema.isLessThanOrEqualTo(10))
    )
  ),
  minLabel: Schema.optional(
    Schema.String.annotate({
      description:
        'Words printed under the first number, saying what it means ("Very difficult"). Accepts a `$t:` key.',
    })
  ),
  maxLabel: Schema.optional(
    Schema.String.annotate({
      description:
        'Words printed under the last number, saying what it means ("Very easy"). Accepts a `$t:` key.',
    })
  ),
}).annotate({
  identifier: 'FormScale',
  title: 'Form Scale',
  description:
    'A row of numbered buttons from `min` to `max`, with words under its two ends. The chosen number is stored.',
})

/** @public */
export type FormScale = Schema.Schema.Type<typeof FormScaleSchema>

/**
 * A matrix (a Likert grid): statements in rows, one shared set of answers in
 * columns. Each row takes one answer, or several with `multiple`. The answer is
 * stored as one object keyed by row value: `{ speed: "4", staff: "5" }`, or
 * `{ speed: ["web", "phone"] }` with `multiple`.
 */
export const FormMatrixSchema = Schema.Struct({
  rows: Schema.Array(FormFieldChoiceSchema)
    .annotate({
      description:
        'The statements asked, one per row, each a `value` stored as a key of the answer and an optional `label` shown.',
    })
    .pipe(Schema.check(Schema.isMinLength(1))),
  columns: Schema.Array(FormFieldChoiceSchema)
    .annotate({
      description:
        'The answers every row offers, one per column, each a `value` stored for the row and an optional `label` shown.',
    })
    .pipe(Schema.check(Schema.isMinLength(2))),
  multiple: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Lets each row take several answers, drawn as checkboxes and stored as a list; by default each row takes one answer, drawn as radio buttons.',
      defaultNote: 'false',
    })
  ),
}).annotate({
  identifier: 'FormMatrix',
  title: 'Form Matrix',
  description:
    'A grid of statements (rows) answered on one shared set of choices (columns), stored as one object keyed by row.',
})

/** @public */
export type FormMatrix = Schema.Schema.Type<typeof FormMatrixSchema>

/**
 * The "Other" choice of a radio or multi-select question: one more choice,
 * drawn last, whose answer is the text the respondent types beside it. The
 * typed text is stored as the answer (as one more item of a multi-select's
 * list); a typed text equal to an offered choice is stored as that choice.
 */
export const FormOtherChoiceSchema = Schema.Struct({
  label: Schema.optional(
    Schema.String.annotate({
      description:
        'Text of the Other choice, in place of "Other" (« Autre » in French). Accepts a `$t:` key.',
    }).pipe(Schema.check(Schema.isMinLength(1)))
  ),
  maxLength: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description: 'Longest typed answer accepted, in characters, from 1 to 500.',
        defaultNote: '200',
      }),
      Schema.check(
        Schema.isInt(),
        Schema.isGreaterThanOrEqualTo(1),
        Schema.isLessThanOrEqualTo(500)
      )
    )
  ),
}).annotate({
  identifier: 'FormOtherChoice',
  title: 'Form Other Choice',
  description:
    'Adds an Other choice, drawn last, with a text box beside it: the typed text is the answer. Only on a `radio` or `multi-select` question with written `options`; refused with option pictures.',
})

/** @public */
export type FormOtherChoice = Schema.Schema.Type<typeof FormOtherChoiceSchema>

/**
 * A rating question's marks: how many, and the icon drawn for each. The answer
 * is the whole number of the mark chosen, from 1 to `max`.
 */
export const FormRatingSchema = Schema.Struct({
  max: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description: 'How many marks the rating draws, from 3 to 10.',
        defaultNote: '5',
      }),
      Schema.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(3), Schema.isLessThanOrEqualTo(10))
    )
  ),
  style: Schema.optional(
    Schema.Literals(['stars', 'hearts', 'thumbs']).annotate({
      description: 'The icon each mark is drawn with: a star, a heart or a thumbs-up.',
      defaultNote: 'stars',
    })
  ),
}).annotate({
  identifier: 'FormRating',
  title: 'Form Rating',
  description:
    'The marks of a `rating` question: how many, and drawn as stars, hearts or thumbs-up. The chosen mark is stored as a whole number from 1 to `max`.',
})

/** @public */
export type FormRating = Schema.Schema.Type<typeof FormRatingSchema>

/** The parts an address question asks, in the order it draws them. */
export const FORM_ADDRESS_PARTS = [
  'street',
  'line2',
  'city',
  'region',
  'postalCode',
  'country',
] as const

/**
 * An address question: which parts it asks, and whether it offers suggestions
 * from the operator's geocoder. The answer is one object holding the parts
 * filled in, and the coordinates of a suggestion when one was picked.
 */
export const FormAddressSchema = Schema.Struct({
  parts: Schema.optional(
    Schema.Array(Schema.Literals(FORM_ADDRESS_PARTS))
      .annotate({
        description:
          'The parts asked, from `street`, `line2` (a second address line), `city`, `region`, `postalCode` and `country`; they are drawn in that order whatever order they are listed in.',
        defaultNote: 'all six',
      })
      .pipe(Schema.check(Schema.isMinLength(1)))
  ),
  autocomplete: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "Draws a search box above the parts that suggests addresses as the respondent types, from the geocoder the operator names in `GEOCODER_URL`, asked by this server and never by the respondent's browser. Picking a suggestion fills the parts, which stay editable, and stores its coordinates. Without `GEOCODER_URL` the parts are drawn alone.",
      defaultNote: 'false',
    })
  ),
  countries: Schema.optional(
    Schema.Array(
      Schema.String.annotate({
        description: 'A country code of two lowercase letters (ISO 3166-1), such as `fr`.',
      }).pipe(Schema.check(Schema.isPattern(/^[a-z]{2}$/)))
    )
      .annotate({
        description:
          'The countries suggestions are drawn from, as two-letter codes (`fr`, `be`). Read only with `autocomplete`.',
      })
      .pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(20)))
  ),
}).annotate({
  identifier: 'FormAddress',
  title: 'Form Address',
  description:
    "The parts an `address` question asks, and whether it suggests addresses from the operator's geocoder.",
})

/** @public */
export type FormAddress = Schema.Schema.Type<typeof FormAddressSchema>

/**
 * Standalone field — typed inline, not persisted as a column. Useful for
 * forms that route only to automations or the submission ledger.
 */
export const StandaloneFieldSchema = Schema.Struct({
  kind: Schema.Literal('standalone').annotate({
    description: 'Which kind of field this is. It decides which of the other keys apply.',
  }),
  /** Field name unique within the form. */
  name: Schema.String.annotate({
    description:
      'Identifier for this field within the form; it is the key the answer is stored and reported under.',
  }).pipe(Schema.check(Schema.isPattern(/^[a-zA-Z][a-zA-Z0-9_-]*$/), Schema.isMaxLength(64))),
  /** Input control type. */
  inputType: StandaloneInputTypeSchema,
  /** Choices for select / multi-select / radio / ranking fields. */
  options: Schema.optional(
    Schema.Array(FormFieldOptionSchema).annotate({
      description:
        'Choices offered by a select, multi-select or radio field, or the items a ranking question puts in order. An option may be offered only while a condition holds (`visibleWhen`) and drawn with a picture (`image`).',
    })
  ),
  /** The numbers and end labels of a `scale` input. */
  scale: Schema.optional(FormScaleSchema),
  /** The marks of a `rating` input. */
  rating: Schema.optional(FormRatingSchema),
  /** An Other choice whose answer is typed. */
  other: Schema.optional(FormOtherChoiceSchema),
  /** The parts of an `address` input, and its suggestions. */
  address: Schema.optional(FormAddressSchema),
  /** The rows and columns of a `matrix` input. */
  matrix: Schema.optional(FormMatrixSchema),
  /**
   * Choices read from a table's rows each time the form is served — only for a
   * `select`, `multi-select` or `radio` input, and never with `options`
   * (`form-option-source-validation.ts`). The TABLE member of the page select
   * source only: a hosted form has no caller credentials to lend a `system` one.
   */
  optionsSource: Schema.optional(
    SelectOptionSourceSchema.annotate({
      description:
        "Reads this field's choices from a table's rows each time the form is served: `displayField` is shown, `valueField` (default `id`) is stored. Resolved on the server with the form's own authority, so a public form needs no read permission on the table; only those two columns reach the page. Mutually exclusive with `options`.",
    })
  ),
  /** Accepted MIME types for attachment fields. */
  accept: Schema.optional(
    Schema.String.annotate({
      description:
        "Comma-separated MIME types or file extensions the file picker accepts. Enforced again on submission, on the file's content as well as its declared type: a file outside the list is refused with 400, and `image/*` does not admit SVG unless `image/svg+xml` or `.svg` is named.",
    })
  ),
  /** Max files for attachment fields. */
  maxFiles: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({ description: 'Largest number of files the person may attach.' }),
      Schema.check(Schema.isInt(), Schema.isGreaterThan(0))
    )
  ),
  /** Maximum file size (bytes) for each uploaded file. */
  maxFileSize: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description:
          "Largest size, in bytes, accepted for each uploaded file. Enforced again on submission: a larger file is refused with 413. The bucket's own limit applies too.",
      }),
      Schema.check(Schema.isInt(), Schema.isGreaterThan(0))
    )
  ),
  /** Render a drag-and-drop zone alongside the file picker. */
  dropZone: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Draws the file picker as a drag-and-drop area: clicking it opens the file chooser, and files dropped on it are added. It replaces the picker button rather than sitting beside it.',
    })
  ),
  /** Text of the picker button of an attachment field. */
  pickerLabel: Schema.optional(FormFilePickerLabelSchema),
  /** Camera hint of an attachment field's file input. */
  capture: Schema.optional(FormFileCaptureSchema),
  /** In-browser microphone recorder for attachment fields. */
  recordAudio: Schema.optional(FormRecordAudioSchema),
  /** Browser autofill hint; derived from the field's type when omitted. */
  autocomplete: Schema.optional(FormFieldAutocompleteSchema),
  /** A fixed format for a short-text or phone answer. */
  mask: Schema.optional(FormFieldMaskSchema),
  /** Open only while a condition holds. */
  enabledWhen: formFieldEnabledWhen,
  /** Media drawn between the label and the control. */
  media: formFieldMedia,
  /** How much of a row the question takes; questions share a row while their widths fit. */
  width: Schema.optional(FormQuestionWidthSchema),
  /** Classes on this question's wrapper. */
  className: formQuestionClassName,
  ...commonFieldProps,
}).annotate({
  identifier: 'StandaloneField',
  title: 'Standalone Form Field',
  description: 'Form field typed inline (not bound to a table column)',
})

/** @public */
export type StandaloneInputType = Schema.Schema.Type<typeof StandaloneInputTypeSchema>
export type StandaloneField = Schema.Schema.Type<typeof StandaloneFieldSchema>
