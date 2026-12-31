/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Interpreter census: every place the engine hands a text to something that
 * reads it as a program, and how a value reaches it.
 *
 * A value of a run (a form, a mail, a webhook, a record) must arrive as a value.
 * It does when the program is fixed and the value travels beside it, or when one
 * reviewed function writes it. This census holds each place to a verdict, so a
 * new one fails here until somebody judged it:
 *
 *   - `program-prop` — the program is a step's own (`PROGRAM_PROPS`), written by
 *                      `step-program.ts` alone;
 *   - `fixed`        — the text is written in this source; values travel apart,
 *                      as an argument vector, a bound parameter or a literal
 *                      made by the encoder its reason names;
 *   - `agent-code`   — the code an agent wrote, run in the sealed realm;
 *   - `template`     — a template of the configuration, whose values are
 *                      inserted once and never compiled.
 *
 * WHAT IT SEES, in every file of `src/` that is no test, no generated file and
 * no browser bundle (`presentation/islands/`): `new Function`, `eval`,
 * `AsyncFunction` and the `vm` module; `Bun.spawn`, `Bun.spawnSync`, `Bun.$` and
 * the calls of `node:child_process`; the `exec` of an SSH client; a page script
 * (`evaluate`, `evaluateAt`, a script added to every document); a Handlebars
 * `compile`; and, where a step's statement can reach a database (the automations
 * and the outside databases), `sql.raw` and `.unsafe`. And in the schemas of the
 * actions, every prop whose name says it holds a program.
 *
 * Raw SQL elsewhere in the engine has its own checks for identifiers and
 * values.
 */

import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'bun:test'
import ts from 'typescript'
import {
  astOf,
  objectFields,
  stringLiteral,
  unionMembers,
  type SchemaNode,
} from '@/domain/kernel/config-parsing/schema-ast'
import { ActionSchema } from '@/domain/models/app/automations/actions/action-union'
import { PROGRAM_PROPS, programPropOf } from '@/domain/models/app/automations/program-props-service'

const REPO = join(import.meta.dir, '../../../..')
const SRC = join(REPO, 'src')

const VM_CALLS: ReadonlySet<string> = new Set([
  'Script',
  'SourceTextModule',
  'compileFunction',
  'createContext',
  'runInContext',
  'runInNewContext',
  'runInThisContext',
])
const PROCESS_CALLS: ReadonlySet<string> = new Set([
  'exec',
  'execFile',
  'execFileSync',
  'execSync',
  'fork',
  'spawn',
  'spawnSync',
])
const PAGE_SCRIPT_COMMANDS: ReadonlySet<string> = new Set([
  'Page.addScriptToEvaluateOnNewDocument',
  'Runtime.callFunctionOn',
  'Runtime.evaluate',
])

/** Where a statement a step writes can reach a database. */
const STEP_SQL = /^(application\/use-cases\/automations|infrastructure\/connections)\//

interface FileFacts {
  readonly processes: boolean
  readonly ssh: boolean
  readonly handlebars: boolean
  readonly stepSql: boolean
  readonly page: boolean
}

const interpreterCallee = (node: ts.Node, facts: FileFacts): string | undefined => {
  if (ts.isStringLiteral(node) && PAGE_SCRIPT_COMMANDS.has(node.text)) return node.text
  if (ts.isTaggedTemplateExpression(node)) {
    return node.tag.getText() === 'Bun.$' ? 'Bun.$' : undefined
  }
  if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return undefined
  const { expression: callee } = node
  if (ts.isIdentifier(callee)) {
    const { text } = callee
    if (text === 'Function' || text === 'AsyncFunction') return text
    if (text === 'eval') return 'eval'
    if (facts.page && (text === 'evaluate' || text === 'evaluateAt')) return 'page script'
    return facts.processes && PROCESS_CALLS.has(text) ? `child_process.${text}` : undefined
  }
  if (!ts.isPropertyAccessExpression(callee)) return undefined
  const receiver = callee.expression.getText()
  const name = callee.name.text
  if (receiver === 'Bun' && (name === 'spawn' || name === 'spawnSync')) return `Bun.${name}`
  if (receiver === 'vm' && VM_CALLS.has(name)) return `vm.${name}`
  if (VM_CALLS.has(name) && name.startsWith('runIn')) return `vm.${name}`
  if (facts.page && name === 'evaluate') return 'page script'
  if (facts.ssh && name === 'exec' && node.arguments?.length === 2) return 'ssh exec'
  if (facts.handlebars && name === 'compile') return 'template'
  if (facts.stepSql && (name === 'unsafe' || (receiver === 'sql' && name === 'raw'))) {
    return `sql ${name}`
  }
  return undefined
}

/** The interpreters one source text calls, in order. */
const calleesIn = (path: string, text: string): readonly string[] => {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  const facts: FileFacts = {
    processes: /['"]node:child_process['"]/.test(text),
    ssh: /['"]ssh2['"]/.test(text),
    handlebars: /from ['"]handlebars['"]/.test(text),
    stepSql: STEP_SQL.test(path),
    page: path.startsWith('infrastructure/'),
  }
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    const callee = interpreterCallee(node, facts)
    if (callee !== undefined) found.push(callee)
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

/** A cheap filter before the parse: every interpreter's name holds one of these. */
const MAY_CALL =
  /Function\(|[eE]val|\bvm\b|runIn|Bun\.(?:spawn|\$)|child_process|ssh2|handlebars|sql\.raw|\.unsafe/

const inScope = (path: string): boolean =>
  !/\.test\.tsx?$/.test(path) &&
  !/\.generated\.tsx?$/.test(path) &&
  !path.startsWith('presentation/islands/')

const census = () => {
  const files = [...new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: SRC })].filter(inScope).sort()
  const found = files.flatMap((path) => {
    const text = readFileSync(join(SRC, path), 'utf8')
    const callees = MAY_CALL.test(text) ? calleesIn(path, text) : []
    return callees.length === 0 ? [] : [[relative(REPO, join(SRC, path)), callees] as const]
  })
  return { files: files.length, found: Object.fromEntries(found) }
}

type Verdict = 'program-prop' | 'agent-code' | 'fixed' | 'template'
type Row = readonly [callee: string, count: number, verdict: Verdict, reason: string]

const PAGE_CALL = 'the page script is fixed; an argument is a literal made by toScriptLiteral'

const REVIEWED: Readonly<Record<string, readonly Row[]>> = {
  'src/application/use-cases/automations/action-handlers/code-step-sealed-realm.ts': [
    ['vm.Script', 1, 'agent-code', 'the code the agent wrote; its input travels as data'],
    ['vm.createContext', 1, 'agent-code', 'the sealed realm that code runs in'],
    ['vm.runInContext', 2, 'agent-code', 'the fixed set-up of that realm, then the code itself'],
  ],
  'src/application/use-cases/automations/action-handlers/code-step-worker.ts': [
    [
      'vm.Script',
      1,
      'program-prop',
      'the source writeStepProgram wrote; inputData is posted apart',
    ],
    ['vm.createContext', 1, 'program-prop', 'the context that source runs in'],
    ['vm.runInContext', 1, 'program-prop', 'runs that source'],
  ],
  'src/cli/commands/init/git.ts': [
    ['Bun.spawn', 1, 'fixed', 'git, an argument vector and no shell'],
  ],
  'src/cli/commands/restart.ts': [
    [
      'child_process.spawn',
      1,
      'fixed',
      'this binary again, with the arguments it was started with',
    ],
  ],
  'src/cli/commands/update-package-manager.ts': [
    ['Bun.spawn', 1, 'fixed', 'the package manager found, an argument vector and no shell'],
  ],
  'src/cli/commands/update-replace.ts': [
    ['Bun.spawnSync', 1, 'fixed', 'xattr on the staged binary, no shell'],
  ],
  'src/cli/runtime/browser-launch.ts': [
    ['child_process.spawn', 1, 'fixed', 'the opener of the platform, the address one argument'],
  ],
  'src/cli/runtime/project-data.ts': [
    ['child_process.spawnSync', 1, 'fixed', 'this binary, an argument vector and no shell'],
  ],
  'src/infrastructure/ai/local-model-endpoint.ts': [
    ['Bun.spawnSync', 1, 'fixed', 'lsof on a port number'],
  ],
  'src/infrastructure/browser/browser-page-actions.ts': [['page script', 6, 'fixed', PAGE_CALL]],
  'src/infrastructure/browser/browser-page-address.ts': [
    ['page script', 3, 'fixed', `${PAGE_CALL}; the address read is a fixed expression`],
  ],
  'src/infrastructure/browser/browser-page-agent.ts': [['page script', 4, 'fixed', PAGE_CALL]],
  'src/infrastructure/browser/browser-page-evaluate.ts': [
    ['page script', 4, 'fixed', `the one road to the page: ${PAGE_CALL}`],
  ],
  'src/infrastructure/browser/browser-page-find.ts': [['page script', 2, 'fixed', PAGE_CALL]],
  'src/infrastructure/browser/browser-page-reads.ts': [['page script', 5, 'fixed', PAGE_CALL]],
  'src/infrastructure/browser/browser-page-seal.ts': [['page script', 2, 'fixed', PAGE_CALL]],
  'src/infrastructure/browser/browser-session-open.ts': [
    [
      'Page.addScriptToEvaluateOnNewDocument',
      1,
      'fixed',
      'the network lockdown script, a constant',
    ],
  ],
  'src/infrastructure/browser/page-measure-live.ts': [
    ['page script', 1, 'fixed', 'the height of the page, a constant expression'],
  ],
  'src/infrastructure/computer/computer-host-macos.ts': [
    ['Bun.spawn', 2, 'fixed', 'a utility of the system, an argument vector and no shell'],
  ],
  'src/infrastructure/connections/sql-source/postgres-statements.ts': [
    ['sql raw', 1, 'fixed', 'a comparison read from a closed map; every value is bound'],
  ],
  'src/infrastructure/connections/sql-source/sql-source-pool.ts': [
    ['sql unsafe', 2, 'fixed', 'constant statements, the process number bound'],
  ],
  'src/infrastructure/connections/sql-source/sql-source-transaction.ts': [
    ['sql unsafe', 4, 'fixed', 'constants, and the compiled statement with its values bound'],
  ],
  'src/infrastructure/connections/ssh-command-session.ts': [
    [
      'ssh exec',
      1,
      'program-prop',
      'the command writeStepProgram wrote; each argument one quoted word',
    ],
  ],
  'src/infrastructure/export/webview-renderer.ts': [
    ['page script', 1, 'fixed', 'waits for the fonts, a constant expression'],
  ],
  'src/infrastructure/process/build-stamp.ts': [
    ['Bun.spawnSync', 1, 'fixed', 'git, an argument vector and no shell'],
  ],
  'src/infrastructure/process/client-tool.ts': [
    [
      'Bun.spawn',
      3,
      'fixed',
      'pg_dump and psql, an argument vector and no shell; the SQL psql reads is the backup an operator restores',
    ],
  ],
  'src/infrastructure/process/migrate-child.ts': [
    ['Bun.spawn', 1, 'fixed', 'this binary on the path of the configuration, no shell'],
  ],
  'src/infrastructure/process/process-runner-live.ts': [
    ['Bun.spawn', 1, 'fixed', 'the one runner of local commands: an argument vector, no shell'],
  ],
  'src/infrastructure/process/soffice-convert.ts': [
    ['Bun.spawn', 1, 'fixed', 'the office converter on files the engine named, no shell'],
  ],
  'src/infrastructure/process/system-proxy.ts': [
    ['Bun.spawn', 1, 'fixed', 'reads the proxy of the system, an argument vector and no shell'],
  ],
  'src/infrastructure/server/heap-snapshot.ts': [
    ['Bun.spawnSync', 1, 'fixed', 'vm_stat, no argument'],
  ],
  'src/infrastructure/server/port-availability.ts': [
    ['Bun.spawnSync', 1, 'fixed', 'lsof on a port number'],
  ],
  'src/infrastructure/templates/document-template-engine.ts': [
    ['template', 1, 'template', 'the document as authored; values inserted once, encoded'],
  ],
  'src/infrastructure/templates/template-engine.ts': [
    ['template', 1, 'template', 'the text as authored; values inserted once, never compiled'],
  ],
}

/** Floors, under what the census sees, so a walk that sees nothing fails. */
const MIN_FILES = 6000
const MIN_SITES = 45
const MIN_ACTION_KINDS = 100

const counted = (callees: readonly string[]): readonly string[] =>
  [...new Set(callees)]
    .map((callee) => `${callee} x${callees.filter((c) => c === callee).length}`)
    .sort()

/** A prop whose name says it holds something an interpreter reads. */
const PROGRAM_LIKE =
  /(?:code|command|script|source|expression|query|sql|statement|formula|program|function|pattern|template|shell|argv?s?)$/i

/** The props so named that hold no program of their own, and why. */
const JUDGED_PROPS: Readonly<Record<string, string>> = {
  'http.query': 'address parameters, each encoded',
  'computer.query': 'the words searched for in file names',
  'email.template': 'names an email template of the configuration',
  'document.template': 'the file of a document; values are inserted once, encoded',
  'link.utm.source': 'a word kept in an address, encoded',
  'notification.source': 'names where the notification comes from',
  'ai.source': 'the file to read',
  'file.source': 'the file to read',
  'instance.source': 'the backup to read',
  'data.function': 'one of a closed list of calculations',
  'date.pattern': 'the shape of a date',
  'transfer.pattern': 'a file name with stars, matched without a regular expression built from it',
  'ssh.args': 'each argument is one quoted word after the command',
}

/** Every arm of a schema that is a step: an object holding a `type`. */
const armsOf = (
  node: SchemaNode,
  seen: ReadonlySet<SchemaNode> = new Set()
): readonly SchemaNode[] => {
  if (seen.has(node)) return []
  const next = new Set([...seen, node])
  if (node.thunk !== undefined) return armsOf(node.thunk() as SchemaNode, next)
  const members = unionMembers(node)
  if (members !== undefined) return members.flatMap((member) => armsOf(member, next))
  return objectFields(node).some(({ name }) => name === 'type') ? [node] : []
}

/** The path of every prop under a node, a nested step list left to its own arms. */
const propPaths = (
  node: SchemaNode,
  prefix: string,
  above: readonly SchemaNode[]
): readonly string[] => {
  if (above.includes(node)) return []
  const within = [...above, node]
  if (node.thunk !== undefined) return propPaths(node.thunk() as SchemaNode, prefix, within)
  const members = unionMembers(node)
  if (members !== undefined) return members.flatMap((member) => propPaths(member, prefix, within))
  return objectFields(node).flatMap(({ name, type }) => [
    `${prefix}${String(name)}`,
    ...(name === 'actions' ? [] : propPaths(type, `${prefix}${String(name)}.`, within)),
  ])
}

/** `type`, `operator` and prop path of every prop of every step kind. */
const stepProps = () =>
  armsOf(astOf(ActionSchema) ?? {}).flatMap((arm) => {
    const field = (name: string) => objectFields(arm).find((one) => one.name === name)?.type
    const type = field('type')
    const operator = field('operator')
    const props = field('props')
    const kind = type === undefined ? '' : String(stringLiteral(type))
    const verb = operator === undefined ? '' : String(stringLiteral(operator))
    return props === undefined
      ? []
      : propPaths(props, '', []).map((path) => ({ type: kind, operator: verb, path }))
  })

describe('interpreter census', () => {
  const { files, found } = census()

  test('every place that hands a text to an interpreter is reviewed, and none is gone', () => {
    const seen = Object.fromEntries(
      Object.entries(found).map(([file, callees]) => [file, counted(callees)])
    )
    const reviewed = Object.fromEntries(
      Object.entries(REVIEWED).map(([file, rows]) => [
        file,
        rows.map(([callee, count]) => `${callee} x${count}`).sort(),
      ])
    )
    expect(seen).toEqual(reviewed)
  })

  test('every row says how a value reaches the interpreter', () => {
    const unexplained = Object.values(REVIEWED)
      .flat()
      .filter(([, , , reason]) => reason.trim().length < 10)
    expect(unexplained).toEqual([])
  })

  test('a step prop holding a program is declared in the one place', () => {
    const undeclared = stepProps()
      .filter(({ path }) => PROGRAM_LIKE.test(path))
      .filter(({ type, operator, path }) => programPropOf(type, operator)?.prop !== path)
      .map(({ type, path }) => `${type}.${path}`)
    expect([...new Set(undeclared)].sort()).toEqual(Object.keys(JUDGED_PROPS).sort())
  })

  test('each declared program is a prop of its step', () => {
    const props = new Set(
      stepProps().map(({ type, operator, path }) => `${type}/${operator}.${path}`)
    )
    const missing = Object.entries(PROGRAM_PROPS)
      .map(([kind, { prop }]) => `${kind}.${prop}`)
      .filter((declared) => !props.has(declared))
    expect(missing).toEqual([])
  })

  test('floors: the census still sees the population it was written against', () => {
    expect(files).toBeGreaterThanOrEqual(MIN_FILES)
    expect(Object.values(found).flat().length).toBeGreaterThanOrEqual(MIN_SITES)
    expect(
      new Set(stepProps().map(({ type, operator }) => `${type}/${operator}`)).size
    ).toBeGreaterThanOrEqual(MIN_ACTION_KINDS)
    expect(Object.keys(PROGRAM_PROPS).length).toBeGreaterThanOrEqual(2)
  })

  test('canary: each interpreter is seen, and a name inside a string or a comment is not', () => {
    const source = [
      "import { spawn } from 'node:child_process'",
      "import { Client } from 'ssh2'",
      "import Handlebars from 'handlebars'",
      "new Function('a', body)",
      'eval(body)',
      'new AsyncFunction(body)',
      'new vm.Script(body)',
      'vm.runInNewContext(body)',
      'script.runInContext(realm)',
      "Bun.spawn(['ls'])",
      'Bun.$`ls ${name}`',
      "spawn('ls', [])",
      'client.exec(line, done)',
      'await view.evaluate(expression)',
      "await send('Runtime.evaluate', { expression })",
      'engine.compile(template)',
      'sql.raw(text)',
      'client.unsafe(text)',
      "const told = 'eval(body)' // eval(body)",
      'pattern.exec(text)',
    ].join('\n')
    expect(calleesIn('infrastructure/connections/probe.ts', source)).toEqual([
      'Function',
      'eval',
      'AsyncFunction',
      'vm.Script',
      'vm.runInNewContext',
      'vm.runInContext',
      'Bun.spawn',
      'Bun.$',
      'child_process.spawn',
      'ssh exec',
      'page script',
      'Runtime.evaluate',
      'template',
      'sql raw',
      'sql unsafe',
    ])
  })
})
