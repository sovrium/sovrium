/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a code step's script calls, read from its text before it runs: whether it
 * names the account action, and whether it calls an action, an automation or an
 * agent under a name it works out as it runs, which its text does not tell.
 *
 * A use of `context.actions` this reading does not recognise counts as a name
 * worked out: a run of it then hides more, never less.
 */

/** What a script calls that its text names, or does not. */
export interface ScriptCalls {
  /** It names the action that opens an account. */
  readonly namesCreateUser: boolean
  /** It calls an action under a name it works out. */
  readonly worksOutAction: boolean
  /** It calls an automation under a name it works out. */
  readonly worksOutAutomation: boolean
  /** It gives a task to an agent under a name it works out. */
  readonly worksOutAgent: boolean
}

const CREATE_USER = /\bcreateUser\b/

/** `actions['record']`, which is `actions.record`. */
const NAMED_KEY = /\[\s*(['"`])([\w$]+)\1\s*\]/g

/** A comment, or a text written whole; a template that places a value is neither. */
const PROSE =
  /\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\$]|\$(?!\{))*`/g

/** The script with each comment dropped and each text emptied: `''` is a name written whole. */
const structureOf = (code: string): string =>
  code
    .replaceAll(NAMED_KEY, '.$2')
    .replaceAll(PROSE, (prose) => (prose.startsWith('/') ? ' ' : "''"))

/** `const act = context.actions`, or `{ actions: act }`: another name of the actions. */
const ALIASES = [
  /\b(?:const|let|var)\s+([\w$]+)\s*=\s*[\w$]+\??\.actions(?=\s*(?:[;,\n]|$))/g,
  /\bactions\s*:\s*([\w$]+)(?=\s*[,}])/g,
]

const withAliasesNamed = (structure: string): string =>
  ALIASES.flatMap((alias) => [...structure.matchAll(alias)].map(([, name]) => String(name))).reduce(
    (text, name) =>
      text.replaceAll(new RegExp(`(?<![\\w$.])${escaped(name)}(?![\\w$])`, 'g'), 'actions'),
    structure
  )

const escaped = (name: string): string => name.replaceAll('$', String.raw`\$`)

/** The families a script takes out of the actions: `const { record } = context.actions`. */
const FAMILIES = /\{([^{}]*)\}\s*=\s*(?:[\w$]+\??\.)?actions(?=\s*(?:[;,\n]|$))/g
/** `const records = context.actions.record`. */
const FAMILY =
  /\b(?:const|let|var)\s+([\w$]+)\s*=\s*(?:[\w$]+\??\.)?actions\??\.[\w$]+(?=\s*(?:[;,\n]|$))/g

/** Every way a script may write `actions` that says which action it means. */
const FOLLOWED = [
  // `actions.ref('welcome', …)`: a shared action, by its name.
  /^\??\.\s*ref\s*\(\s*''\s*[,)]/,
  // `actions.record.create(…)`.
  /^\??\.\s*(?!ref\b)[\w$]+\s*\??\.\s*[\w$]+(?!\s*\[)/,
  // `const { actions, log } = context`, and `const actions = context.actions`.
  /^\s*[,}]/,
  /^\s*=\s*[\w$]+\??\.actions\b/,
]

const isFollowed = (structure: string, end: number): boolean => {
  const rest = structure.slice(end)
  return FOLLOWED.some((way) => way.test(rest))
}

/** Whether each family taken apart is then only called by the names of its actions. */
const callsByName = (structure: string, family: string): boolean => {
  const name = family.trim()
  if (name === '') return true
  if (!/^[\w$]+$/.test(name)) return false
  const uses = [...structure.matchAll(new RegExp(`(?<![\\w$.])${escaped(name)}(?![\\w$])`, 'g'))]
  return uses.every(({ index }) => {
    const rest = structure.slice(index + name.length)
    return name === 'ref' ? !/^\s*\((?!\s*''\s*[,)])/.test(rest) : !/^\s*\??\.?\s*\[/.test(rest)
  })
}

const worksOutAction = (structure: string): boolean => {
  const apart = [...structure.matchAll(FAMILIES)].flatMap(([, names]) => String(names).split(','))
  const single = [...structure.matchAll(FAMILY)].map(([, name]) => String(name))
  if (![...apart, ...single].every((family) => callsByName(structure, family))) return true
  const rest = structure
    .replaceAll(FAMILIES, ' ')
    .replaceAll(FAMILY, ' ')
    .replaceAll(ALIASES[0]!, ' ')
  return [...rest.matchAll(/(?<![\w$])actions(?![\w$])/g)].some(
    ({ index }) => !isFollowed(rest, index + 'actions'.length)
  )
}

/** Whether a call of `target` is given its `prop` otherwise than by a name written whole. */
const worksOut = (structure: string, target: Readonly<RegExp>, prop: string): boolean =>
  [...structure.matchAll(target)].some(({ index, 0: call }) => {
    const args = structure.slice(index + call.length)
    return !new RegExp(`^\\s*\\{[^{}]*?\\b${prop}\\s*:\\s*''\\s*(?:[,}]|$)`).test(args)
  })

/** What the script `code` calls. */
export const scriptCallsOf = (code: string): ScriptCalls => {
  const structure = withAliasesNamed(structureOf(code))
  const context = /\bexecute\s*\(\s*([\w$]+)/.exec(structure)?.[1] ?? 'context'
  return {
    namesCreateUser: CREATE_USER.test(code),
    worksOutAction:
      worksOutAction(structure) ||
      new RegExp(`(?<![\\w$.])${escaped(context)}\\s*\\[`).test(structure),
    worksOutAutomation: worksOut(structure, /\bautomation\s*\??\.\s*call\s*\(/g, 'name'),
    worksOutAgent: worksOut(structure, /\bai\s*\??\.\s*agent\s*\(/g, 'agent'),
  }
}

/** Whether the script calls any action at all: what it answers may then come from elsewhere. */
export const callsActions = (code: string): boolean => /\bactions\b/.test(structureOf(code))
