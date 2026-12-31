/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The function catalogue of a table formula, signatures only: every entry of the ten families, with every spelling the five
 * database tools write, plus every function a formula accepts today. A
 * spelling is read in any letter case. Two entries may share a spelling (an
 * overload) when their arities or the type of their first argument tell them
 * apart: `REPLACE` with three or four arguments, `find` over a text or a list.
 *
 * Parameter notation: `text, number?` is one required and one optional
 * argument; `...number` repeats; `[min]` after the list overrides the least
 * number of arguments a variadic entry takes.
 */

import type { CatalogueFamily, CatalogueSignature, ValueType } from './catalogue-signature'

type Extra = Omit<
  Partial<CatalogueSignature>,
  'name' | 'aliases' | 'family' | 'arity' | 'params' | 'result'
> & { readonly min?: number }

/** One entry from its compact notation. */
const entry = (definition: {
  readonly family: CatalogueFamily
  readonly spellings: string
  readonly params: string
  readonly result: ValueType
  readonly extra?: Extra | undefined
}): CatalogueSignature => {
  const { family, spellings, params, result, extra = {} } = definition
  const [name = '', ...aliases] = spellings.split(/\s*,\s*/)
  const parts = params === '' ? [] : params.split(/\s*,\s*/)
  const variadic = parts.at(-1)?.startsWith('...') === true
  const required = parts.filter((part) => !part.endsWith('?') && !part.startsWith('...')).length
  const { min, ...rest } = extra
  return {
    name,
    aliases,
    family,
    arity: {
      min: min ?? (variadic ? required + 1 : required),
      max: variadic ? Number.POSITIVE_INFINITY : parts.length,
    },
    params: parts.map((part) => part.replace(/^\.\.\.|\?$/g, '') as ValueType),
    result,
    ...rest,
  }
}

/** The entries of one family, written `(spellings, params, result, extra)`. */
const familyOf =
  (family: CatalogueFamily, defaults: Extra = {}) =>
  (spellings: string, params: string, result: ValueType, extra?: Extra): CatalogueSignature =>
    entry({ family, spellings, params, result, extra: { ...defaults, ...extra } })

const logical = familyOf('logical')
const checks = (spellings: string, params: string) =>
  familyOf('type-checks')(spellings, params, 'boolean')
const text = familyOf('text')
const number = familyOf('number')
const date = familyOf('date-and-time')
const list = familyOf('lists')
const regex = familyOf('regular-expressions', { patternArguments: [1] })
const record = familyOf('record-and-people')
const files = familyOf('attachments')
const random = (spellings: string, params: string) =>
  familyOf('random')(spellings, params, 'number')

const TODAY = { today: true } as const
const POSTGRES_ONLY = { today: true, postgresOnly: true } as const
const LIST_FUNCTION = { listFunction: true } as const

export const CATALOGUE_SIGNATURES: readonly CatalogueSignature[] = [
  // Logical
  logical('IF', 'boolean, any, any?', 'any', TODAY),
  logical('IFS', '...any', 'any', { min: 2 }),
  logical('SWITCH', 'any, ...any', 'any', { min: 3 }),
  logical('AND, ALL', '...boolean', 'boolean'),
  logical('OR, ANY', '...boolean', 'boolean'),
  logical('NOT', 'boolean', 'boolean'),
  logical('XOR', '...boolean', 'boolean'),
  logical('TRUE', '', 'boolean'),
  logical('FALSE', '', 'boolean'),
  logical('BLANK, NULL', '', 'any'),
  logical('ERROR', '', 'any'),
  logical('ISERROR', 'any', 'boolean'),
  logical('ERROR_TO_NULL', 'any', 'any'),
  logical('IFERROR', 'any, any', 'any'),
  logical('ISBLANK, ISNULL, IS_NULL, EMPTY', 'any', 'boolean'),
  logical('WHEN_EMPTY', 'any, any', 'any'),
  logical('COALESCE', '...any', 'any', TODAY),
  logical('NULLIF', 'any, any', 'any', TODAY),
  logical('EQUAL, EQ', 'any, any', 'boolean'),
  logical('NOT_EQUAL, NE, UNEQUAL', 'any, any', 'boolean'),
  logical('LESS_THAN, LT', 'any, any', 'boolean'),
  logical('LESS_THAN_OR_EQUAL, LE', 'any, any', 'boolean'),
  logical('GREATER_THAN, GT', 'any, any', 'boolean'),
  logical('GREATER_THAN_OR_EQUAL, GE', 'any, any', 'boolean'),
  logical('let', 'any, any, any', 'any'),
  logical('lets', 'any, any, ...any', 'any', { min: 3 }),

  // Type checks
  checks('ISTEXT', 'any'),
  checks('ISNUMBER', 'any'),
  checks('ISBOOL', 'any'),
  checks('ISDATE', 'any'),
  checks('ISEMAIL', 'any'),
  checks('ISEVEN', 'number'),
  checks('ISODD', 'number'),

  // Text
  text('CONCAT, CONCATENATE', '...any', 'text', TODAY),
  text('LEN, LENGTH', 'any', 'number', TODAY),
  text('LEFT', 'text, number?', 'text', TODAY),
  text('RIGHT', 'text, number?', 'text', TODAY),
  text('MID', 'text, number, number', 'text'),
  text('SUBSTRING, SUBSTR', 'text, number, number?', 'text', TODAY),
  text('FIND', 'text, text, number?', 'number'),
  text('SEARCH', 'text, text, number?', 'number'),
  text('REPLACE', 'text, text, text', 'text', TODAY),
  text('REPLACE', 'text, number, number, text', 'text'),
  text('SUBSTITUTE', 'text, text, text, number?', 'text'),
  text('REPT, REPEAT', 'text, number', 'text', TODAY),
  text('TRIM', 'text', 'text', TODAY),
  text('UPPER', 'any', 'text', TODAY),
  text('LOWER', 'any', 'text', TODAY),
  text('T', 'any', 'text'),
  text('TOTEXT, FORMAT', 'any', 'text'),
  text('TEXT', 'any, text', 'text'),
  text('TEXTJOIN', 'text, boolean, ...any', 'text'),
  text('ENCODE_URL_COMPONENT, ENCODE_URI_COMPONENT', 'text', 'text'),
  text('ENCODE_URI', 'text', 'text'),
  text('CONTAINS, includes', 'text, text', 'boolean'),
  text('ICONTAINS', 'text, text', 'boolean'),
  text('REVERSE', 'text', 'text'),
  text('SPLIT_PART', 'text, text, number', 'text'),
  text('SPLIT', 'text, text?', 'list'),
  text('PADSTART', 'text, number, text', 'text'),
  text('PADEND, RPAD', 'text, number, text', 'text'),
  text('LPAD', 'text, number, text?', 'text', TODAY),
  text('STRPOS', 'text, text', 'number', TODAY),
  text('CHR', 'number', 'text', TODAY),
  text('ASCII', 'text', 'number', TODAY),
  text('OVERLAY', 'text, text, number, number?', 'text', TODAY),
  text('ENCODE', 'any, text', 'text', TODAY),
  text('DECODE', 'text, text', 'any', TODAY),
  text('CONVERT_FROM', 'any, text', 'text', TODAY),
  text('INITCAP', 'text', 'text', POSTGRES_ONLY),
  text('STRING_TO_ARRAY', 'text, text', 'list', POSTGRES_ONLY),
  text('ARRAY_TO_STRING', 'list, text', 'text', POSTGRES_ONLY),

  // Number
  number('SUM', '...any', 'number', TODAY),
  number('AVERAGE, AVG, MEAN', '...any', 'number', TODAY),
  number('MEDIAN', '...any', 'number'),
  number('MIN', '...any', 'number', TODAY),
  number('MAX', '...any', 'number', TODAY),
  number('GREATEST', '...any', 'any', TODAY),
  number('LEAST', '...any', 'any', TODAY),
  number('COUNT', '...any', 'number', TODAY),
  number('COUNTA', '...any', 'number'),
  number('COUNTALL', '...any', 'number'),
  number('COUNTBLANK', '...any', 'number'),
  number('ROUND', 'number, number?', 'number', TODAY),
  number('ROUNDUP', 'number, number?', 'number'),
  number('ROUNDDOWN', 'number, number?', 'number'),
  number('CEILING, CEIL', 'number, number?', 'number', TODAY),
  number('FLOOR', 'number, number?', 'number', TODAY),
  number('INT', 'number', 'number'),
  number('TRUNC', 'number, number?', 'number', TODAY),
  number('EVEN', 'number', 'number'),
  number('ODD', 'number', 'number'),
  number('ABS', 'number', 'number', TODAY),
  number('SIGN', 'number', 'number', TODAY),
  number('MOD', 'number, number', 'number', TODAY),
  number('POWER, POW', 'number, number', 'number', TODAY),
  number('SQRT', 'number', 'number', TODAY),
  number('CBRT', 'number', 'number'),
  number('EXP', 'number', 'number', TODAY),
  number('LN', 'number', 'number', TODAY),
  number('LOG', 'number, number?', 'number', TODAY),
  number('LOG10', 'number', 'number'),
  number('LOG2', 'number', 'number'),
  number('PI', '', 'number'),
  number('E', '', 'number'),
  number('VALUE, TONUMBER', 'any', 'number'),
  number('ADD', 'number, number', 'number'),
  number('SUB, MINUS, subtract', 'number, number', 'number'),
  number('MUL, MULTIPLY', 'number, number', 'number'),
  number('DIV, DIVIDE', 'number, number', 'number'),
  number('SUMIF', 'boolean, ...any', 'number'),
  number('BASE', 'number, number, number?', 'text'),
  number('STDDEV_POP', '...number', 'number'),
  number('STDDEV_SAMPLE', '...number', 'number'),
  number('VARIANCE_POP', '...number', 'number'),
  number('VARIANCE_SAMPLE', '...number', 'number'),

  // Date and time
  date('TODAY', '', 'date'),
  date('NOW', '', 'datetime', TODAY),
  date('UTCNOW', 'number?', 'datetime'),
  date('YEAR', 'any', 'number', TODAY),
  date('MONTH', 'any', 'number', TODAY),
  date('DAY', 'any', 'number', TODAY),
  date('HOUR', 'any', 'number', TODAY),
  date('MINUTE', 'any', 'number', TODAY),
  date('SECOND', 'any', 'number', TODAY),
  date('WEEKDAY', 'any, text?', 'number'),
  date('WEEKNUM', 'any, text?', 'number'),
  date('week', 'any', 'number'),
  date('DATEADD, dateAdd', 'any, number, text', 'any'),
  date('dateSubtract', 'any, number, text', 'any'),
  date('DATETIME_DIFF, DATEDIFF, dateBetween', 'any, any, text?', 'number'),
  date('DATE_DIFF', 'text, any, any', 'number'),
  date('IS_BEFORE', 'any, any', 'boolean'),
  date('IS_AFTER', 'any, any', 'boolean'),
  date('IS_SAME', 'any, any, text?', 'boolean'),
  date('WORKDAY', 'any, number, ...any', 'date', { min: 2 }),
  date('WORKDAY_DIFF', 'any, any, ...any', 'number', { min: 2 }),
  date('DATESTR', 'any', 'text'),
  date('TIMESTR', 'any', 'text'),
  date('DATETIME_FORMAT, formatDate', 'any, text, text?', 'text', { localeArgument: 2 }),
  date('DATETIME_FORMAT_TZ', 'any, text, text', 'text', { zoneArgument: 2 }),
  date('DATETIME_PARSE, parseDate', 'text, text?, text?', 'datetime', { localeArgument: 2 }),
  date('TODATE', 'text, text', 'date'),
  date('TODATE_TZ', 'text, text, text', 'datetime', { zoneArgument: 2 }),
  date('TODATETIME', 'any', 'datetime'),
  date('SET_TIMEZONE', 'any, text', 'datetime', { zoneArgument: 1 }),
  date('SET_LOCALE', 'any, text', 'datetime', { localeArgument: 1 }),
  date('TONOW', 'any', 'number'),
  date('FROMNOW', 'any', 'number'),
  date('DATE_INTERVAL', 'text', 'number'),
  date('timestamp', 'any', 'number'),
  date('fromTimestamp', 'number', 'datetime'),
  date('dateStart', 'any', 'any'),
  date('dateEnd', 'any', 'any'),
  date('CREATED_TIME', '', 'datetime'),
  date('LAST_MODIFIED_TIME', '...any', 'datetime', { min: 0 }),
  date('ONUPDATE', 'any, ...any', 'any', { min: 2 }),
  date('DAYS_BETWEEN', 'any, any', 'number', TODAY),
  date('ADD_DAYS', 'any, number', 'any', TODAY),
  date('DATE_PART_UTC', 'text, any', 'number', TODAY),
  date('TO_CHAR', 'any, text', 'text', POSTGRES_ONLY),
  date('DATE_TRUNC', 'text, any', 'any', POSTGRES_ONLY),
  date('DATE_ADD', 'any, any', 'any', POSTGRES_ONLY),
  date('TO_DATE', 'text, text', 'date', TODAY),
  date('TO_TIMESTAMP', 'any, text?', 'datetime', TODAY),
  date('AGE', 'any, any?', 'any', TODAY),
  date('EXTRACT', 'text, any', 'number', POSTGRES_ONLY),

  // Lists
  list('ARRAYJOIN, JOIN', 'list, text?', 'text'),
  list('ARRAYUNIQUE, UNIQUE', 'list', 'list', TODAY),
  list('ARRAYCOMPACT', 'list', 'list'),
  list('ARRAYFLATTEN, flat', 'list', 'list'),
  list('ARRAYSLICE', 'list, number, number?', 'list'),
  list('slice', 'list, number, number?', 'list'),
  list('at', 'list, number', 'any'),
  list('INDEX', 'list, number, number?', 'any'),
  list('first', 'list', 'any'),
  list('last', 'list', 'any'),
  list('sort', 'list', 'list'),
  list('reverse', 'list', 'list'),
  list('includes, HAS_OPTION, MULTI_DROPDOWN_CONTAINS', 'list, any', 'boolean'),
  list('MULTI_DROPDOWN_ICONTAINS', 'list, text', 'boolean'),
  list('COUNTCHOICE', 'list', 'number'),
  list('map', 'list, any', 'list', LIST_FUNCTION),
  list('filter, FILTER', 'list, boolean', 'list', LIST_FUNCTION),
  list('some', 'list, boolean', 'boolean', LIST_FUNCTION),
  list('every, EVERY', 'list, boolean', 'boolean', LIST_FUNCTION),
  list('find', 'list, boolean', 'any', LIST_FUNCTION),
  list('findIndex', 'list, boolean', 'number', LIST_FUNCTION),
  list('LOOKUP', 'any, text', 'list'),
  list('ARRAY_LENGTH', 'list, number', 'number', POSTGRES_ONLY),
  list('ARRAY_REMOVE', 'list, any', 'list', TODAY),
  list('CARDINALITY', 'list', 'number', TODAY),
  list('UNNEST', 'list', 'any', TODAY),
  list('ARRAY', 'any', 'list', TODAY),

  // Regular expressions
  regex('REGEX_MATCH, test, REGEXMATCH', 'text, text', 'boolean'),
  regex('REGEX_EXTRACT, match', 'text, text', 'text'),
  regex('REGEX_REPLACE, replaceAll, regex_replace', 'text, text, text', 'text'),
  regex('REGEX_REPLACE_FIRST', 'text, text, text', 'text'),
  regex('REGEXP_REPLACE', 'text, text, text, text?', 'text', {
    patternArguments: [],
    ...POSTGRES_ONLY,
  }),
  regex('REGEXP_MATCH', 'text, text, text?', 'list', { patternArguments: [], ...TODAY }),

  // Record and people
  record('RECORD_ID, ROW_ID, id', '', 'any'),
  record('NAME', 'any', 'text'),

  // Attachments
  files('FILE_COUNT', 'list', 'number'),
  files('GET_FILE_VISIBLE_NAME', 'any', 'text'),
  files('GET_FILE_MIME_TYPE', 'any', 'text'),
  files('GET_FILE_SIZE', 'any', 'number'),
  files('IS_IMAGE', 'any', 'boolean'),
  files('GET_IMAGE_WIDTH', 'any', 'number'),
  files('GET_IMAGE_HEIGHT', 'any', 'number'),

  // Random
  random('RAND', ''),
  random('RANDBETWEEN', 'number, number'),
]
