/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A command's flags, declared once and read once.
 *
 * A verb declares the flags it reads with {@link defineFlags}, beside its
 * handler; the dispatcher reads them off the command line with
 * {@link parseFlags} before the verb runs, and the verb receives them typed.
 * No verb reads the command line for a flag itself: the declaration is the
 * one place that says which flags a verb has and how each is spelled.
 *
 * The readers below are the only code that reads a flag off the command line.
 * Whether a flag is ACCEPTED at all is `findUnknownFlag`'s question
 * (`unknown-flag.ts`), asked before any verb runs.
 */

import { optionalValueAt } from './positional-args'

/** A value flag: whether it was given, and its value if it had one. */
export interface ValueFlagReading {
  readonly given: boolean
  readonly value?: string
}

/** Everything the command line says about one flag, for a verb that judges its spelling. */
export interface FlagOccurrence {
  /** Given as `--flag` or `--flag=…`, anywhere. */
  readonly given: boolean
  /** Given as `--flag` exactly. */
  readonly bare: boolean
  /** Given as `--flag=…`. */
  readonly joined: boolean
  /** The first token that names it, in either spelling. */
  readonly first: string | undefined
  /** The token after its first bare `--flag`; absent at the end of the line or when not bare. */
  readonly next: string | undefined
}

/**
 * How one flag is read. Every kind that takes a value reads it in both
 * spellings, `--flag value` and `--flag=value`.
 */
export type FlagSpec =
  /** `true` when any of the names is on the command line, bare ({@link ANSWER_FLAGS} aside). */
  | { readonly kind: 'switch'; readonly names: readonly string[] }
  /** The flag's value; after a space, the next token whatever it is. */
  | { readonly kind: 'value'; readonly name: string }
  /**
   * The flag's value; after a space, the next token unless it is itself a flag:
   * `docs --export --full` names no directory, rather than one called `--full`.
   */
  | { readonly kind: 'path'; readonly name: string }
  /** Every value of a repeatable flag, in order. */
  | { readonly kind: 'values'; readonly name: string }
  /** The flag's value, read as a `path` is, and whether it was given at all. */
  | { readonly kind: 'named'; readonly name: string }
  /**
   * A flag that stands alone or takes a value (`--prototype[=app]`): whether it
   * was given, and its value. After a space, the next word is the value only
   * when it can be one: never a flag, never a config path.
   */
  | { readonly kind: 'optional'; readonly name: string }
  /** Whether a flag that takes a value is on the command line, in either spelling. */
  | { readonly kind: 'given'; readonly name: string }
  /** The flag's spelling on the command line. */
  | { readonly kind: 'occurrence'; readonly name: string }

/** A verb's flags: the key it reads each one as, and how it is read. */
export type FlagSchema = Readonly<Record<string, FlagSpec>>

/** What one spec reads as. */
export type FlagValue<S extends FlagSpec> = S extends { readonly kind: 'switch' | 'given' }
  ? boolean
  : S extends { readonly kind: 'value' | 'path' }
    ? string | undefined
    : S extends { readonly kind: 'values' }
      ? readonly string[]
      : S extends { readonly kind: 'named' | 'optional' }
        ? ValueFlagReading
        : FlagOccurrence

/** A schema's flags, read: one typed value per key. */
export type FlagsOf<S extends FlagSchema> = { readonly [K in keyof S]: FlagValue<S[K]> }

/** The constructors of a {@link FlagSpec}, one per kind. */
export const flag = {
  switch: (...names: readonly string[]) => ({ kind: 'switch', names }) as const,
  value: (name: string) => ({ kind: 'value', name }) as const,
  path: (name: string) => ({ kind: 'path', name }) as const,
  values: (name: string) => ({ kind: 'values', name }) as const,
  named: (name: string) => ({ kind: 'named', name }) as const,
  optional: (name: string) => ({ kind: 'optional', name }) as const,
  given: (name: string) => ({ kind: 'given', name }) as const,
  occurrence: (name: string) => ({ kind: 'occurrence', name }) as const,
}

/** Declare a verb's flags. The identity, typed: the keys and kinds survive into {@link FlagsOf}. */
export const defineFlags = <const S extends FlagSchema>(schema: S): S => schema

const namesFlag = (arg: string, name: string): boolean => arg === name || arg.startsWith(`${name}=`)

/** What may follow a flag as its value: any token, or any token that is not itself a flag. */
type FollowingValue = 'any' | 'not-a-flag'

/**
 * The value the token at `index`, which names the flag, gives it: what follows
 * the first `=` in `--flag=value`, whatever it starts with, else the next token.
 * `--flag=` is the flag given no value, as `--flag` at the end of the line is.
 *
 * Every kind that takes a value reads it here, so no flag can be accepted in a
 * spelling its reader then loses.
 */
const valueAt = (
  argv: readonly string[],
  name: string,
  index: number,
  following: FollowingValue
): string | undefined => {
  const token = argv[index]
  if (token !== name) return token?.slice(name.length + 1) || undefined
  const next = argv[index + 1]
  return following === 'not-a-flag' && next?.startsWith('-') ? undefined : next
}

/** A single-value flag's value: the first time the line names it wins, in either spelling. */
const readValue = (
  argv: readonly string[],
  name: string,
  following: FollowingValue
): string | undefined => {
  const index = argv.findIndex((arg) => namesFlag(arg, name))
  return index === -1 ? undefined : valueAt(argv, name, index, following)
}

/** Every value of a repeatable flag, in argv order; one given no value contributes nothing. */
const readValues = (argv: readonly string[], name: string): readonly string[] =>
  argv.flatMap((arg, index) => {
    const value = namesFlag(arg, name) ? valueAt(argv, name, index, 'not-a-flag') : undefined
    return value === undefined ? [] : [value]
  })

const isGiven = (argv: readonly string[], name: string): boolean =>
  argv.some((arg) => namesFlag(arg, name))

/**
 * A value flag and whether it was given at all.
 *
 * `value` is absent when the flag was given none — at the end of the line,
 * before another flag, or as `--flag=`. A command that addresses something
 * remote refuses that case rather than falling back to a default: `--app` with
 * no slug deploying to the linked app is the wrong guess in the most expensive
 * direction.
 */
const readNamed = (argv: readonly string[], name: string): ValueFlagReading => {
  const value = readValue(argv, name, 'not-a-flag')
  return value === undefined ? { given: isGiven(argv, name) } : { given: true, value }
}

/** A flag whose value may be left out, the first time the line names it. */
const readOptional = (argv: readonly string[], name: string): ValueFlagReading => {
  const index = argv.findIndex((arg) => namesFlag(arg, name))
  if (index === -1) return { given: false }
  const value =
    argv[index] === name ? optionalValueAt(argv, index) : valueAt(argv, name, index, 'not-a-flag')
  return value === undefined ? { given: true } : { given: true, value }
}

/**
 * The flags that ask a command to answer instead of acting. Each counts however
 * it is spelled, its value not read: `--dry-run=false` is a dry run.
 *
 * A closed list, never the rule for every switch. A flag that lets a command do
 * MORE counts only bare, or `--force=false` would force.
 */
const ANSWER_FLAGS: ReadonlySet<string> = new Set([
  '--check',
  '--dry-run',
  '--help',
  '-h',
  '--version',
  '-v',
])

const readSwitch = (argv: readonly string[], name: string): boolean =>
  ANSWER_FLAGS.has(name) ? isGiven(argv, name) : argv.includes(name)

const occurrenceOf = (argv: readonly string[], name: string): FlagOccurrence => {
  const bareAt = argv.indexOf(name)
  return {
    given: isGiven(argv, name),
    bare: bareAt !== -1,
    joined: argv.some((arg) => arg.startsWith(`${name}=`)),
    first: argv.find((arg) => namesFlag(arg, name)),
    next: bareAt === -1 ? undefined : argv[bareAt + 1],
  }
}

const readSpec = (argv: readonly string[], spec: FlagSpec): FlagValue<FlagSpec> => {
  switch (spec.kind) {
    case 'switch':
      return spec.names.some((name) => readSwitch(argv, name))
    case 'value':
      return readValue(argv, spec.name, 'any')
    case 'path':
      return readValue(argv, spec.name, 'not-a-flag')
    case 'values':
      return readValues(argv, spec.name)
    case 'named':
      return readNamed(argv, spec.name)
    case 'optional':
      return readOptional(argv, spec.name)
    case 'given':
      return isGiven(argv, spec.name)
    case 'occurrence':
      return occurrenceOf(argv, spec.name)
  }
}

/** Read a schema's flags off the command line. */
export const parseFlags = <S extends FlagSchema>(schema: S, argv: readonly string[]): FlagsOf<S> =>
  Object.fromEntries(
    Object.entries(schema).map(([key, spec]) => [key, readSpec(argv, spec)])
  ) as FlagsOf<S>

/** Every flag name a schema reads, for checking it against the accepted vocabulary. */
export const flagNamesOf = (schema: FlagSchema): readonly string[] =>
  Object.values(schema).flatMap((spec) => (spec.kind === 'switch' ? spec.names : [spec.name]))

/** Something on a command line that a schema does not read. */
export type UnreadArgument =
  /** A flag the schema has not, by its name alone: the value it carries may be a secret. */
  | { readonly kind: 'flag'; readonly name: string }
  /** A value on a switch, which is taken bare. */
  | { readonly kind: 'value'; readonly name: string }
  /** A word that is neither the command's own nor a flag's value. */
  | { readonly kind: 'word'; readonly word: string }

/** The kinds whose value may be the token after the flag. */
const TAKES_NEXT: ReadonlySet<FlagSpec['kind']> = new Set(['value', 'path', 'values', 'named'])

/**
 * The first thing on the command line, `argv` with the command's own word, that
 * a schema does not read; undefined when it reads all of it. For a command of
 * one word that must understand its whole request before it acts.
 */
export const firstUnreadArgument = (
  schema: FlagSchema,
  argv: readonly string[]
): UnreadArgument | undefined => {
  const specs = Object.values(schema)
  const names = flagNamesOf(schema)
  const switches = new Set(specs.flatMap((spec) => (spec.kind === 'switch' ? spec.names : [])))
  const valued = new Set(
    specs.flatMap((spec) =>
      spec.kind !== 'switch' && TAKES_NEXT.has(spec.kind) ? [spec.name] : []
    )
  )
  const isWord = (arg: string, index: number): boolean =>
    !arg.startsWith('-') && !valued.has(argv[index - 1] ?? '')
  const commandAt = argv.findIndex(isWord)

  return argv
    .map((arg, index): UnreadArgument | undefined => {
      if (isWord(arg, index)) return index === commandAt ? undefined : { kind: 'word', word: arg }
      if (!arg.startsWith('-')) return undefined
      const name = arg.replace(/=.*$/s, '')
      if (!names.includes(name)) return { kind: 'flag', name }
      return switches.has(name) && arg !== name ? { kind: 'value', name } : undefined
    })
    .find((unread) => unread !== undefined)
}
