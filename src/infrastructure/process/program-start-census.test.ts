/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Program start census: every place the engine starts another program, how that
 * program is found, what it is given, the folder it starts in, and which of
 * `init`, `backup`, `restore` and `bundle` reaches it.
 *
 * Those four commands work on a project whose files may come from somebody else.
 * A program may be found in the project, may look for its own settings in the
 * folder it starts in, and reads others from its environment. So each program they
 * start is found by `programToStart` (or is Sovrium itself), is given the
 * environment `startedEnvironment` builds, and a folder by name (`cwd`). This
 * census reads every start in `src/` and holds it to a reviewed row: a start with
 * no row fails, and so does one a command reaches that leaves out any of the
 * three.
 *
 * That a folder is named is all it checks of it. Whether that folder is empty is
 * the row's word (`what`), never read from the code.
 *
 * The folder is read from the code, never from the row:
 *
 *   - `named`     — the options of the call hold a `cwd`;
 *   - `if-given`  — they hold one only when the caller passes a folder, so the
 *                   callers are checked too ({@link FOLDER_LEFT_OUT});
 *   - `caller`    — none: the program starts where the command runs.
 *
 * The program and its environment are read from the code too:
 *
 *   - `program`     — `resolved` when the call names it by `programToStart(…)`, for
 *                     a project, or by `process.execPath`; `by-name` for anything
 *                     else;
 *   - `environment` — `built` when `env` is a call of `startedEnvironment` with the
 *                     list of that program ({@link LISTS}) and nothing after it in
 *                     the options can replace it; `another-list` when the list is
 *                     one of another program; `own` when it is anything else, the
 *                     whole environment given as the caller's own included;
 *                     `caller` when there is none.
 *
 * Which command reaches a start is the row's claim, checked against the
 * imports: a file one of the four imports, short of the server
 * ({@link SERVER_ENTRY}), is either reached by it or says in `unused` why it is
 * not.
 *
 * WHAT IT SEES, in every non-test, non-generated file under `src/`:
 *
 *   - what starts a program, by its name: {@link BUN_STARTS} of `Bun` or imported
 *     from `bun`, whatever is imported from `child_process`, and the names of
 *     {@link STARTS_ANYWHERE}, wherever they are written. A name handed on rather
 *     than called is listed too, as `(handed on)`;
 *   - what could start one under a name it cannot follow, listed as
 *     `(not by name)`: any other mention of `child_process`, `bun` taken whole,
 *     `node:cluster`, and `Bun` used for anything but one of its members.
 *
 * Its subject is the source under `src/` as written. A `Worker` is a thread of this
 * same process, so it is not a start.
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { describe, expect, test } from 'bun:test'
import ts from 'typescript'

const COMMANDS = ['init', 'backup', 'restore', 'bundle'] as const
type Command = (typeof COMMANDS)[number]

type Folder = 'named' | 'if-given' | 'caller'
type Program = 'resolved' | 'by-name'
type Environment = 'built' | 'another-list' | 'own' | 'caller'

interface Start {
  readonly call: string
  readonly folder: Folder
  readonly program: Program
  readonly environment: Environment
}

/** A reviewed start. One no command reaches need not say how its program is found nor what it is given. */
interface Row
  extends Pick<Start, 'call' | 'folder'>, Partial<Pick<Start, 'program' | 'environment'>> {
  /** The program, and where it starts. */
  readonly what: string
  readonly reachedBy: readonly Command[]
  /** Why a command that imports the file does not start it; asked for only then. */
  readonly unused?: string
}

/** What every start a command reaches is. */
const GIVEN = { program: 'resolved', environment: 'built' } as const

const VERSION_ONLY = 'the commands read the version number of `update.ts` and never update'

/** file → each program start in it, in source order. */
const REVIEWED: Readonly<Record<string, readonly Row[]>> = {
  'src/cli/commands/init/git.ts': [
    {
      call: 'Bun.spawn',
      ...GIVEN,
      folder: 'named',
      what: '`git` for `init --git`, in an empty folder, given the repository by its path and no setting of the person or the machine',
      reachedBy: ['init'],
    },
  ],
  'src/cli/commands/restart.ts': [
    {
      call: 'node:child_process (not by name)',
      folder: 'caller',
      what: 'the module of the start below, loaded only when `sovrium restart` runs',
      reachedBy: [],
    },
    {
      call: 'spawn',
      folder: 'caller',
      what: 'the server `sovrium restart` starts again, for a project its operator already runs',
      reachedBy: [],
    },
  ],
  'src/cli/commands/update-package-manager.ts': [
    {
      call: 'Bun.spawn',
      folder: 'caller',
      what: 'the package manager `sovrium update` hands over to',
      reachedBy: [],
      unused: VERSION_ONLY,
    },
  ],
  'src/cli/commands/update-replace.ts': [
    {
      call: 'Bun.spawnSync',
      folder: 'caller',
      what: '`xattr` on the binary `sovrium update` has just downloaded',
      reachedBy: [],
      unused: VERSION_ONLY,
    },
  ],
  'src/cli/runtime/browser-launch.ts': [
    {
      call: 'spawn',
      folder: 'caller',
      what: 'the browser `sovrium login` opens a page in',
      reachedBy: [],
    },
  ],
  'src/cli/runtime/project-data.ts': [
    {
      call: 'spawnSync',
      ...GIVEN,
      folder: 'if-given',
      what: '`admin create` and `seed` of this same program: an empty folder for `init --with-demo-data`, the operator’s own for `dev`',
      reachedBy: ['init'],
    },
  ],
  'src/infrastructure/ai/local-model-endpoint.ts': [
    {
      call: 'Bun.spawnSync',
      folder: 'caller',
      what: '`lsof`, by its whole path and with no environment, on a local model’s port',
      reachedBy: [],
    },
  ],
  'src/infrastructure/browser/browser-session-open.ts': [
    {
      call: 'new Bun.WebView',
      folder: 'caller',
      what: 'the browser of a browser step, started by the running server',
      reachedBy: [],
    },
    {
      call: 'new Bun.WebView',
      folder: 'caller',
      what: 'the same step on the system’s own web view',
      reachedBy: [],
    },
  ],
  'src/infrastructure/browser/page-measure-live.ts': [
    {
      call: 'new Bun.WebView',
      folder: 'caller',
      what: 'the browser that measures a built page',
      reachedBy: [],
    },
  ],
  'src/infrastructure/computer/computer-host-macos.ts': [
    {
      call: 'Bun.spawn',
      folder: 'caller',
      what: 'a macOS utility of a `computer` step, started by the running server',
      reachedBy: [],
    },
    {
      call: 'Bun.spawn',
      folder: 'caller',
      what: '`caffeinate`, for the length of a run of the running server',
      reachedBy: [],
    },
  ],
  'src/infrastructure/export/webview-renderer.ts': [
    {
      call: 'new Bun.WebView',
      folder: 'caller',
      what: 'the browser a document is rendered in, started by the running server',
      reachedBy: [],
    },
  ],
  'src/infrastructure/process/build-stamp.ts': [
    {
      call: 'Bun.spawnSync',
      ...GIVEN,
      folder: 'named',
      what: '`git` for the commit of this Sovrium, in the folder Sovrium is installed in',
      reachedBy: ['init'],
    },
  ],
  'src/infrastructure/process/client-tool.ts': [
    {
      call: 'Bun.spawn',
      ...GIVEN,
      folder: 'named',
      what: '`psql` replaying a dump, in an empty folder',
      reachedBy: ['restore'],
      unused: '`bundle` reads files through the same workspace and touches no database',
    },
    {
      call: 'Bun.spawn',
      ...GIVEN,
      folder: 'named',
      what: '`psql` asked what it can do, in an empty folder',
      reachedBy: ['backup', 'restore'],
      unused: '`bundle` reads files through the same workspace and touches no database',
    },
    {
      call: 'Bun.spawn',
      ...GIVEN,
      folder: 'named',
      what: '`pg_dump` for `sovrium backup`, in an empty folder',
      reachedBy: ['backup'],
      unused: '`restore` and `bundle` read files through the same workspace and dump no database',
    },
  ],
  'src/infrastructure/process/migrate-child.ts': [
    {
      call: 'Bun.spawn',
      ...GIVEN,
      folder: 'named',
      what: '`migrate` of this same program, in the scratch folder of a restore into PostgreSQL',
      reachedBy: ['restore'],
      unused: '`backup` and `bundle` read files through the same workspace and build no schema',
    },
  ],
  'src/infrastructure/process/process-runner-live.ts': [
    {
      call: 'Bun.spawn',
      folder: 'caller',
      what: 'the host commands of the instance actions, started by the running server',
      reachedBy: [],
    },
  ],
  'src/infrastructure/process/soffice-convert.ts': [
    {
      call: 'Bun.spawn',
      folder: 'caller',
      what: 'LibreOffice converting one file, for a document step or `sovrium import` of an Excel 97 file',
      reachedBy: [],
      unused:
        '`init --from` converts the snapshot its own fetch wrote, which is never an Excel 97 file',
    },
  ],
  'src/infrastructure/process/system-proxy.ts': [
    {
      call: 'Bun.spawn',
      folder: 'caller',
      what: 'the system’s own command that reads its proxy settings, before a browser starts',
      reachedBy: [],
    },
  ],
  'src/infrastructure/server/heap-snapshot.ts': [
    {
      call: 'Bun.spawnSync',
      folder: 'caller',
      what: '`vm_stat`, before the running server writes a heap snapshot',
      reachedBy: [],
    },
  ],
  'src/infrastructure/server/port-availability.ts': [
    {
      call: 'Bun.spawnSync',
      folder: 'caller',
      what: '`lsof`, when a server finds its port taken',
      reachedBy: [],
      unused:
        '`init --from` writes the config through the files that ask a running server to reload, and opens no port',
    },
  ],
}

/**
 * The exports of an `if-given` file that leave the folder out, or take it from
 * their caller: no file the four commands import may name one.
 */
const FOLDER_LEFT_OUT: Readonly<Record<string, readonly string[]>> = {
  'src/cli/runtime/project-data.ts': ['runOwnVerb', 'prepareProjectData'],
}

/**
 * The server: its imports are not followed. None of the four commands runs one;
 * `init --from` may load it to write the accounts it imports, which starts nothing.
 */
const SERVER_ENTRY = 'src/index.ts'

/** Floors: the population this census was written against cannot silently shrink to nothing. */
const MIN_STARTS = 19
const MIN_FILES_READ = 8000
const MIN_FILES_PARSED = 300

const REPO = join(import.meta.dir, '..', '..', '..')
const SRC = join(REPO, 'src')

const readSource = (file: string): string => readFileSync(join(REPO, file), 'utf8')

const parse = (file: string, text: string): ts.SourceFile =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)

const CHILD_PROCESS: ReadonlySet<string> = new Set(['node:child_process', 'child_process'])
/** What of `Bun` starts a program: `WebView` starts the browser. */
const BUN_STARTS: ReadonlySet<string> = new Set([
  'spawn',
  'spawnSync',
  '$',
  'WebView',
  'openInEditor',
])
/** The names that start a program, or load a module that does, whatever they are taken from. */
const STARTS_ANYWHERE: ReadonlySet<string> = new Set(['execve', 'openInEditor', 'getBuiltinModule'])
/** The modules that are not read by name, but for the names imported from `bun`. */
const TAKEN_WHOLE: ReadonlySet<string> = new Set(['bun', 'cluster', 'node:cluster'])

/** The lists of `startedEnvironment` each program may be given. */
const LISTS: Readonly<Record<string, readonly string[]>> = {
  git: ['git', 'git-of-sovrium'],
  psql: ['postgres-client'],
  pg_dump: ['postgres-client'],
  'process.execPath': ['sovrium-migrate', 'sovrium-verb'],
}
/** The one list of a program whose name is held in a variable: `client-tool.ts`. */
const LISTS_OF_A_VARIABLE: readonly string[] = ['postgres-client']

/** Whether `name`, taken from `module`, starts a program. */
const startsProgram = (module: string, name: string): boolean =>
  CHILD_PROCESS.has(module) || (module === 'bun' && BUN_STARTS.has(name))

/** The module an `import('…')`, awaited or not, loads; `Bun` counts as the module `bun`. */
const moduleOf = (node: ts.Expression | undefined): string => {
  if (node === undefined) return ''
  if (ts.isAwaitExpression(node)) return moduleOf(node.expression)
  if (ts.isIdentifier(node)) return node.text === 'Bun' ? 'bun' : ''
  const [argument] = ts.isCallExpression(node) ? node.arguments : []
  return ts.isCallExpression(node) &&
    node.expression.kind === ts.SyntaxKind.ImportKeyword &&
    argument !== undefined &&
    ts.isStringLiteral(argument)
    ? argument.text
    : ''
}

/** The names a file binds to something that starts a program, namespaces of `child_process` apart. */
const boundNames = (sourceFile: ts.SourceFile) => {
  const starts = new Set<string>()
  const namespaces = new Set<string>()
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const module = node.moduleSpecifier.text
      const clause = node.importClause
      const bindings = clause?.namedBindings
      if (CHILD_PROCESS.has(module) && clause?.name !== undefined) namespaces.add(clause.name.text)
      if (bindings !== undefined && ts.isNamespaceImport(bindings) && CHILD_PROCESS.has(module)) {
        namespaces.add(bindings.name.text)
      }
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const { name, propertyName, isTypeOnly } of bindings.elements) {
          if (!isTypeOnly && startsProgram(module, (propertyName ?? name).text)) {
            starts.add(name.text)
          }
        }
      }
    }
    if (ts.isVariableDeclaration(node)) {
      const module = moduleOf(node.initializer)
      if (ts.isIdentifier(node.name) && CHILD_PROCESS.has(module)) namespaces.add(node.name.text)
      if (ts.isObjectBindingPattern(node.name)) {
        for (const { name, propertyName } of node.name.elements) {
          const taken = propertyName ?? name
          if (ts.isIdentifier(name) && startsProgram(module, taken.getText(sourceFile))) {
            starts.add(name.text)
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return { starts, namespaces }
}

const isCwd = (property: ts.ObjectLiteralElementLike): boolean =>
  property.name !== undefined &&
  (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
  property.name.text === 'cwd'

/** Where the program of a call starts, read from the options written in it. */
const folderOf = (options: readonly ts.Expression[]): Folder => {
  const properties = options.filter(ts.isObjectLiteralExpression).flatMap((o) => [...o.properties])
  if (properties.some(isCwd)) return 'named'
  const spreadsOne = (node: ts.Node): boolean =>
    (ts.isObjectLiteralExpression(node) && node.properties.some(isCwd)) ||
    (ts.forEachChild(node, (child) => spreadsOne(child) || undefined) ?? false)
  return properties.some((p) => ts.isSpreadAssignment(p) && spreadsOne(p)) ? 'if-given' : 'caller'
}

/** The file of `src/` an import names, or undefined for a package. */
const importedFile = (from: string, specifier: string): string | undefined => {
  const base = specifier.startsWith('@/')
    ? join(SRC, specifier.slice(2))
    : specifier.startsWith('.')
      ? join(REPO, dirname(from), specifier)
      : undefined
  if (base === undefined) return undefined
  const found = [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find(
    (path) => existsSync(path) && statSync(path).isFile()
  )
  return found === undefined ? undefined : relative(REPO, found).replaceAll('\\', '/')
}

/** The module that finds a program and builds what it is given. */
const START_MODULE = 'src/infrastructure/process/started-program.ts'

/** The names a file imports from {@link START_MODULE}. */
const builtBy = (sourceFile: ts.SourceFile): ReadonlySet<string> =>
  new Set(
    sourceFile.statements.filter(ts.isImportDeclaration).flatMap((statement) => {
      const { moduleSpecifier, importClause } = statement
      const bindings = importClause?.namedBindings
      return ts.isStringLiteral(moduleSpecifier) &&
        importedFile(sourceFile.fileName, moduleSpecifier.text) === START_MODULE &&
        bindings !== undefined &&
        ts.isNamedImports(bindings)
        ? // A name taken under another one is not followed: it reads as anything else.
          bindings.elements
            .filter(({ propertyName }) => propertyName === undefined)
            .map(({ name }) => name.text)
        : []
    })
  )

const isCallOf = (node: ts.Node | undefined, name: string, built: ReadonlySet<string>): boolean =>
  node !== undefined &&
  ts.isCallExpression(node) &&
  ts.isIdentifier(node.expression) &&
  node.expression.text === name &&
  built.has(name)

const textOf = (node: ts.Node | undefined): string | undefined =>
  node !== undefined && ts.isStringLiteralLike(node) ? node.text : undefined

const isNothing = (node: ts.Node | undefined): boolean =>
  node === undefined || ts.isVoidExpression(node) || node.getText() === 'undefined'

/** The first word of the command of a call. */
const firstWordOf = ([command]: readonly ts.Expression[]): ts.Expression | undefined =>
  command !== undefined && ts.isArrayLiteralExpression(command) ? command.elements[0] : command

/** How a call finds its program, which it looks for outside a project it names. */
const programOf = (args: readonly ts.Expression[], built: ReadonlySet<string>): Program => {
  const first = firstWordOf(args)
  if (first === undefined) return 'by-name'
  if (first.getText() === 'process.execPath') return 'resolved'
  const project = ts.isCallExpression(first) ? first.arguments[1] : undefined
  return isCallOf(first, 'programToStart', built) && !isNothing(project) ? 'resolved' : 'by-name'
}

/** The lists the program of a call may be given. */
const listsFor = (args: readonly ts.Expression[]): readonly string[] => {
  const first = firstWordOf(args)
  const [name] = first !== undefined && ts.isCallExpression(first) ? first.arguments : []
  const program = textOf(name ?? first) ?? (name === undefined ? first?.getText() : undefined)
  return program === undefined ? LISTS_OF_A_VARIABLE : (LISTS[program] ?? [])
}

/** The name a property is written with; `undefined` when it is not known, a spread included. */
const keyOf = (property: ts.ObjectLiteralElementLike): string | undefined => {
  const { name } = property
  if (name === undefined) return undefined
  if (ts.isComputedPropertyName(name)) return textOf(name.expression)
  return ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : name.getText()
}

/** The whole environment of this process, however it is written; not one setting of it. */
const WHOLE_ENVIRONMENT =
  /\b(?:process|Bun|meta)(?:!|\?)?(?:\.|\??\.?\[['"`])env\b(?:['"`]\])?(?!!?\??[.[])/

const holdsWholeEnvironment = (node: ts.Node): boolean =>
  WHOLE_ENVIRONMENT.test(node.getText().replaceAll(/\s/g, ''))

/** What a value written as `env` is, for a program that may be given `lists`. */
const kindOfEnvironment = (
  value: ts.Expression,
  built: ReadonlySet<string>,
  lists: readonly string[]
): Environment => {
  if (!isCallOf(value, 'startedEnvironment', built) || !ts.isCallExpression(value)) return 'own'
  const [list, startedFor] = value.arguments
  const withoutProject =
    isNothing(startedFor) ||
    (startedFor !== undefined &&
      ts.isObjectLiteralExpression(startedFor) &&
      startedFor.properties.some(
        (property) =>
          keyOf(property) === 'project' &&
          ts.isPropertyAssignment(property) &&
          isNothing(property.initializer)
      ))
  if (withoutProject || value.arguments.some(holdsWholeEnvironment)) return 'own'
  return lists.includes(textOf(list) ?? '') ? 'built' : 'another-list'
}

/**
 * What a call gives its program: `built` when every `env` of its options is, and
 * what is written after the last one cannot replace it.
 */
const environmentOf = (args: readonly ts.Expression[], built: ReadonlySet<string>): Environment => {
  const lists = listsFor(args)
  const written = args.flatMap((arg) =>
    ts.isObjectLiteralExpression(arg)
      ? [...arg.properties]
      : ts.isSpreadElement(arg)
        ? [undefined]
        : []
  )
  const isEnv = (property: (typeof written)[number]): boolean =>
    property !== undefined && keyOf(property) === 'env'
  const last = written.findLastIndex(isEnv)
  if (last === -1) return 'caller'
  const mayReplace = written
    .slice(last + 1)
    .some((property) => property === undefined || mayHoldEnv(property))
  if (mayReplace) return 'own'
  const kinds = written
    .filter(isEnv)
    .map((property) =>
      property !== undefined && ts.isPropertyAssignment(property)
        ? kindOfEnvironment(property.initializer, built, lists)
        : 'own'
    )
  return kinds.find((kind) => kind !== 'built') ?? 'built'
}

/**
 * Whether what follows an `env` may hold another one: a name that is not known, or a
 * spread of anything but objects written there, whose names are all known.
 */
const mayHoldEnv = (property: ts.ObjectLiteralElementLike): boolean => {
  if (!ts.isSpreadAssignment(property)) return keyOf(property) === undefined
  const isKnown = (value: ts.Expression): boolean => {
    if (ts.isParenthesizedExpression(value)) return isKnown(value.expression)
    if (ts.isConditionalExpression(value))
      return isKnown(value.whenTrue) && isKnown(value.whenFalse)
    return (
      ts.isObjectLiteralExpression(value) &&
      value.properties.every((held) => keyOf(held) !== 'env' && !mayHoldEnv(held))
    )
  }
  return !isKnown(property.expression)
}

/** Every `own` of a source text that is the whole environment of this process. */
const wholeEnvironmentsIn = (file: string, text: string): readonly string[] => {
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    const isOwn =
      (ts.isPropertyAssignment(node) && keyOf(node) === 'own') ||
      (ts.isVariableDeclaration(node) && node.name.getText() === 'own')
    if (isOwn && node.initializer !== undefined && holdsWholeEnvironment(node.initializer)) {
      found.push(`${file}: ${node.getText()}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(parse(file, text))
  return found
}

/** An `import { … } from '…'`: what it takes is followed by name. Types start nothing. */
const isReadByName = ({ importClause }: ts.ImportDeclaration): boolean => {
  if (importClause === undefined) return false
  if (importClause.isTypeOnly) return true
  const { name, namedBindings } = importClause
  return (
    name === undefined &&
    namedBindings !== undefined &&
    ts.isNamedImports(namedBindings) &&
    namedBindings.elements.every(
      (element) => (element.propertyName ?? element.name).text !== 'default'
    )
  )
}

/** The module a text loads whole, or undefined. `child_process` counts wherever it is written. */
const moduleTakenWhole = (node: ts.StringLiteralLike): string | undefined => {
  const { text, parent } = node
  if (ts.isImportDeclaration(parent) && !text.endsWith('cluster') && isReadByName(parent)) {
    return undefined
  }
  if (ts.isExportDeclaration(parent) && parent.isTypeOnly) return undefined
  if (text.includes('child_process')) return text
  const isLoaded =
    ts.isImportDeclaration(parent) ||
    ts.isExportDeclaration(parent) ||
    ts.isExternalModuleReference(parent) ||
    ts.isCallExpression(parent)
  return isLoaded && TAKEN_WHOLE.has(text) ? text : undefined
}

/** What `node` takes that this census cannot follow by its name, or undefined. */
const notByName = (node: ts.Node): string | undefined => {
  const { parent } = node
  if (ts.isStringLiteralLike(node)) {
    const isGlobal =
      node.text === 'Bun' && (ts.isElementAccessExpression(parent) || ts.isCallExpression(parent))
    return isGlobal ? 'Bun' : moduleTakenWhole(node)
  }
  if (ts.isTemplateExpression(node)) {
    return node.getText().includes('child_process') ? 'child_process' : undefined
  }
  if (ts.isImportDeclaration(node)) return notByName(node.moduleSpecifier)
  if (!ts.isIdentifier(node) || node.text !== 'Bun') return undefined
  const isMember = ts.isPropertyAccessExpression(parent) && parent.expression === node
  return isMember || ts.isTypeOfExpression(parent) ? undefined : 'Bun'
}

/** Every program start of one source text, in order. */
const startsIn = (file: string, text: string): readonly Start[] => {
  const sourceFile = parse(file, text)
  const { starts, namespaces } = boundNames(sourceFile)
  const built = builtBy(sourceFile)
  const found: Start[] = []
  const add = (call: string, args: readonly ts.Expression[]): void => {
    found.push({
      call,
      folder: folderOf(args),
      program: programOf(args, built),
      environment: environmentOf(args, built),
    })
  }

  /** The start `node` names, or undefined. */
  const named = (node: ts.Node): string | undefined => {
    if (ts.isPropertyAccessExpression(node)) {
      if (STARTS_ANYWHERE.has(node.name.text)) return node.getText().replaceAll(/\s/g, '')
      if (!ts.isIdentifier(node.expression)) return undefined
      const receiver = node.expression.text
      const isStart =
        namespaces.has(receiver) || (receiver === 'Bun' && BUN_STARTS.has(node.name.text))
      return isStart ? `${receiver}.${node.name.text}` : undefined
    }
    if (ts.isIdentifier(node) && starts.has(node.text)) return node.text
    return (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && STARTS_ANYWHERE.has(node.text)
      ? node.text
      : undefined
  }

  const visit = (node: ts.Node): void => {
    const whole = notByName(node)
    if (whole !== undefined) add(`${whole} (not by name)`, [])
    // A class made from another one is written as a type, and is not one.
    if (ts.isExpressionWithTypeArguments(node) && ts.isClassLike(node.parent.parent)) {
      visit(node.expression)
      return
    }
    // Where a name is imported or used as a type, nothing starts.
    if (ts.isImportDeclaration(node) || ts.isTypeNode(node)) return
    const name = named(node)
    if (name === undefined) {
      ts.forEachChild(node, visit)
      return
    }
    const { parent } = node
    const isBinding =
      (ts.isBindingElement(parent) && parent.initializer !== node) ||
      (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
      (ts.isPropertyAssignment(parent) && parent.name === node)
    if (isBinding && !STARTS_ANYWHERE.has(name)) return
    // It ends the browsers that were started.
    const isEnding = ts.isPropertyAccessExpression(parent) && parent.name.text === 'closeAll'
    if (name === 'Bun.WebView' && isEnding) return
    if (ts.isNewExpression(parent) && parent.expression === node) {
      add(`new ${name}`, parent.arguments ?? [])
    } else if (ts.isCallExpression(parent) && parent.expression === node) {
      add(name, parent.arguments)
    } else if (ts.isTaggedTemplateExpression(parent)) {
      add(name, [])
    } else {
      add(`${name} (handed on)`, [])
    }
  }
  visit(sourceFile)
  return found
}

const isProductFile = (path: string): boolean =>
  !/\.test\.tsx?$/.test(path) && !/\.generated\.tsx?$/.test(path)

/**
 * A cheap look at a text before it is parsed: every name of a start, and every module
 * that holds one, is one of these, or is written with an escape.
 */
const MAY_START =
  /child_process|\bBun\b|['"`]bun['"`]|cluster['"`]|execve|openInEditor|getBuiltinModule|\\[ux]/

interface Census {
  readonly filesRead: number
  readonly filesParsed: number
  /** file → starts, for every product file with at least one. */
  readonly starts: Readonly<Record<string, readonly Start[]>>
  /** Every place that hands on the whole environment as its own settings. */
  readonly wholeEnvironments: readonly string[]
}

const readCensus = (): Census => {
  const files = [...new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: SRC })]
    .filter(isProductFile)
    .toSorted()
    .map((path) => `src/${path.replaceAll('\\', '/')}`)
    .map((file) => ({ file, text: readSource(file) }))
  const parsed = files
    .filter(({ text }) => MAY_START.test(text))
    .map(({ file, text }) => [file, startsIn(file, text)] as const)
  return {
    filesRead: files.filter(({ text }) => text !== '').length,
    filesParsed: parsed.length,
    starts: Object.fromEntries(parsed.filter(([, starts]) => starts.length > 0)),
    wholeEnvironments: files
      .filter(({ text }) => /\bown\b/.test(text) && /\benv\b/.test(text))
      .flatMap(({ file, text }) => wholeEnvironmentsIn(file, text)),
  }
}

const CENSUS = readCensus()

const transpilers = {
  ts: new Bun.Transpiler({ loader: 'ts' }),
  tsx: new Bun.Transpiler({ loader: 'tsx' }),
}

/** The product files a command imports, statically or not, short of the server. */
const importsOf = (command: Command): ReadonlySet<string> => {
  const entry = `src/cli/commands/${command}.ts`
  const seen = new Set([entry])
  // A set is walked in the order it grows, so this visits each file once.
  for (const file of seen) {
    if (!/\.tsx?$/.test(file) || !isProductFile(file) || file === SERVER_ENTRY) continue
    const text = readSource(file).replace(/^#!.*/, '')
    for (const { path } of transpilers[file.endsWith('x') ? 'tsx' : 'ts'].scanImports(text)) {
      const imported = importedFile(file, path)
      if (imported !== undefined) seen.add(imported)
    }
  }
  return seen
}

const IMPORTS: Readonly<Record<Command, ReadonlySet<string>>> = {
  init: importsOf('init'),
  backup: importsOf('backup'),
  restore: importsOf('restore'),
  bundle: importsOf('bundle'),
}

type Table = Readonly<Record<string, readonly Row[]>>

const rowsOf = (table: Table): readonly (readonly [string, Row])[] =>
  Object.entries(table).flatMap(([file, rows]) => rows.map((row) => [file, row] as const))

/** The starts a command reaches without naming the folder they start in. */
const withoutFolder = (table: Table): readonly string[] =>
  rowsOf(table)
    .filter(([file, { folder, reachedBy }]) => {
      if (reachedBy.length === 0 || folder === 'named') return false
      return folder === 'caller' || FOLDER_LEFT_OUT[file] === undefined
    })
    .map(([file, { call }]) => `${file}: ${call}`)

/** The starts of `found` a command reaches that find their program, or give it its settings, themselves. */
const goingAround = (
  table: Table,
  found: Readonly<Record<string, readonly Start[]>>
): readonly string[] =>
  Object.entries(table).flatMap(([file, rows]) =>
    rows.flatMap(({ call, reachedBy }, index) => {
      const start = found[file]?.[index]
      const isHeld = start?.program === 'resolved' && start.environment === 'built'
      return reachedBy.length === 0 || isHeld ? [] : [`${file}: ${call}`]
    })
  )

/** How each start of a source text finds its program, and what it gives it, for the canary below. */
const givenIn = (lines: readonly string[]): readonly string[] =>
  startsIn('probe.ts', lines.join('\n')).map(
    ({ program, environment }) => `${program}, ${environment}`
  )

/** A row for the canary below. */
const probe = (folder: Folder, reachedBy: readonly Command[]): Row => ({
  call: 'Bun.spawn',
  folder,
  what: 'a probe',
  reachedBy,
})

describe('program start census', () => {
  test('every program start in src/ matches the reviewed table, its folder included', () => {
    const expected = Object.fromEntries(
      Object.entries(REVIEWED).map(([file, rows]) => [
        file,
        rows.map(({ what: _what, reachedBy: _reachedBy, unused: _unused, ...start }) => start),
      ])
    )
    const found = CENSUS.starts
    expect(Object.keys(found)).toEqual(Object.keys(expected))
    expect(found).toMatchObject(expected)
  })

  test('no caller gives the whole environment as settings of its own', () => {
    expect(CENSUS.wholeEnvironments).toEqual([])
  })

  test('every start init, backup, restore or bundle reaches names the folder it starts in', () => {
    expect(withoutFolder(REVIEWED)).toEqual([])
  })

  test('every start they reach is found and given its settings by the one module', () => {
    expect(goingAround(REVIEWED, CENSUS.starts)).toEqual([])
  })

  test('a start that takes its folder from the caller is always given one by them', () => {
    const imported = new Set(COMMANDS.flatMap((command) => [...IMPORTS[command]]))
    const leftOut = Object.entries(FOLDER_LEFT_OUT).flatMap(([home, names]) =>
      [...imported]
        .filter((file) => file !== home && /\.tsx?$/.test(file) && isProductFile(file))
        .filter((file) => names.some((name) => new RegExp(`\\b${name}\\b`).test(readSource(file))))
    )
    expect(leftOut).toEqual([])
  })

  test('which command reaches a start agrees with what each command imports', () => {
    const disagreeing = rowsOf(REVIEWED).flatMap(([file, { call, reachedBy, unused }]) =>
      COMMANDS.filter((command) =>
        IMPORTS[command].has(file)
          ? !reachedBy.includes(command) && unused === undefined
          : reachedBy.includes(command)
      ).map((command) => `${command}: ${file}: ${call}`)
    )
    expect(disagreeing).toEqual([])
    const needless = rowsOf(REVIEWED).filter(
      ([file, { reachedBy, unused }]) =>
        unused !== undefined &&
        COMMANDS.every((command) => reachedBy.includes(command) || !IMPORTS[command].has(file))
    )
    expect(needless.map(([file]) => file)).toEqual([])
  })

  test('floors: the census and the imports still see what they were written against', () => {
    expect(CENSUS.filesRead).toBeGreaterThanOrEqual(MIN_FILES_READ)
    expect(CENSUS.filesParsed).toBeGreaterThanOrEqual(MIN_FILES_PARSED)
    expect(Object.values(CENSUS.starts).flat().length).toBeGreaterThanOrEqual(MIN_STARTS)
    for (const command of COMMANDS) expect(IMPORTS[command].size).toBeGreaterThan(100)
  })

  test('canary: every kind of start is seen, with its folder, and what starts nothing is not', () => {
    const source = [
      "import { execFile as run, spawnSync, type ChildProcess } from 'node:child_process'",
      "import * as processes from 'child_process'",
      "import { $, spawn as start, type Subprocess } from 'bun'",
      "Bun.spawn(['git'], { cwd: folder })",
      "Bun.spawnSync(['git'], { stdout: 'pipe' })",
      "Bun.spawnSync(['git', '-C', 'cwd'])",
      'Bun.spawn(argv, { ...(folder === undefined ? {} : { cwd: folder }) })',
      'await Bun.$`git status`',
      'await $`git status`',
      "start(['git'], { 'cwd': folder })",
      "run('git', [], { cwd: folder }, done)",
      "spawnSync('git')",
      "processes.exec('git status')",
      "const { spawn } = await import('node:child_process')",
      "spawn('git', [], { detached: true })",
      'const later = promisify(run)',
      'const starter = Bun.spawn',
      "new Bun.WebView({ backend: 'chrome' })",
      "const text = 'Bun.spawn(argv)'",
      'let child: ReturnType<typeof Bun.spawn>',
      'pool.spawn(state)',
      'Bun.which(name)',
      'new Worker(url)',
    ].join('\n')
    expect(startsIn('probe.ts', source).map(({ call, folder }) => `${call}: ${folder}`)).toEqual([
      'child_process (not by name): caller',
      'Bun.spawn: named',
      'Bun.spawnSync: caller',
      'Bun.spawnSync: caller',
      'Bun.spawn: if-given',
      'Bun.$: caller',
      '$: caller',
      'start: named',
      'run: named',
      'spawnSync: caller',
      'processes.exec: caller',
      'node:child_process (not by name): caller',
      'spawn: caller',
      'run (handed on): caller',
      'Bun.spawn (handed on): caller',
      'new Bun.WebView: caller',
    ])
  })

  test('canary: how a program is found, and what it is given, is read from the call', () => {
    const source = [
      "import { programToStart, startedEnvironment } from '@/infrastructure/process/started-program'",
      "Bun.spawn([programToStart('git', project), 'add'], { env: startedEnvironment('git', call) })",
      "spawnSync(process.execPath, args, { env: startedEnvironment('sovrium-verb', call) })",
      "Bun.spawn(['git', 'add'], { env: startedEnvironment('git', call) })",
      "Bun.spawn([...argv], { env: { ...startedEnvironment('git', call), HOME: home } })",
      "Bun.spawn([programToStart('git', project)], { env: process.env })",
      "Bun.spawn([programToStart('git', project)], { env: startedEnvironment('git', call), env: all })",
      "Bun.spawn([programToStart('git', project)], { env })",
      "Bun.spawn([programToStart('git', project)])",
    ]
    const starts = "import { spawnSync } from 'node:child_process'"
    expect(givenIn([starts, ...source])).toEqual([
      'resolved, built',
      'resolved, built',
      'by-name, built',
      'by-name, own',
      'resolved, own',
      'resolved, own',
      'resolved, own',
      'resolved, caller',
    ])
    // The same words from another module are not the ones this census knows.
    const elsewhere = source.with(0, "import { programToStart, startedEnvironment } from './own'")
    expect(givenIn([starts, ...elsewhere])[0]).toBe('by-name, own')
  })

  /** What starts a program under a name of its own, or could: each is listed, so it needs a row. */
  const LISTED: readonly (readonly [text: string, ...calls: readonly string[]])[] = [
    ["import 'node:child_process'", 'node:child_process (not by name)'],
    ["import processes from 'node:child_process'", 'node:child_process (not by name)'],
    ["import * as processes from 'child_process'", 'child_process (not by name)'],
    [
      "import { default as processes } from 'node:child_process'",
      'node:child_process (not by name)',
    ],
    ["import processes = require('child_process')", 'child_process (not by name)'],
    ["const load = () => import('node:child_process')", 'node:child_process (not by name)'],
    ["const { exec } = require('child_process')", 'child_process (not by name)'],
    [
      "import { createRequire } from 'node:module'\ncreateRequire(import.meta.url)('child_process')",
      'child_process (not by name)',
    ],
    ["const name = 'node:child_process'", 'node:child_process (not by name)'],
    ['const name = `child_process`', 'child_process (not by name)'],
    ['import(`${scheme}:child_process`)', 'child_process (not by name)'],
    ["export { exec } from 'node:child_process'", 'node:child_process (not by name)'],
    ["export * from 'child_process'", 'child_process (not by name)'],
    ["export * as processes from 'child_process'", 'child_process (not by name)'],
    ["import { exec } from 'child_process'\nexport { exec }", 'exec (handed on)'],
    [
      "process.getBuiltinModule('child_process')",
      'process.getBuiltinModule',
      'child_process (not by name)',
    ],
    ['process.getBuiltinModule(name)', 'process.getBuiltinModule'],
    ["process['getBuiltinModule'](name)", 'getBuiltinModule (handed on)'],
    ["import Runtime from 'bun'", 'bun (not by name)'],
    ["import * as runtime from 'bun'", 'bun (not by name)'],
    ["import { default as Runtime } from 'bun'", 'bun (not by name)'],
    ["import 'bun'", 'bun (not by name)'],
    ["export * from 'bun'", 'bun (not by name)'],
    ["export { spawn } from 'bun'", 'bun (not by name)'],
    ["const runtime = await import('bun')", 'bun (not by name)'],
    ["const { file } = require('bun')", 'bun (not by name)'],
    ["import { WebView } from 'bun'\nnew WebView()", 'new WebView'],
    ["import { openInEditor as open } from 'bun'\nopen(path)", 'open'],
    ["Bun['spawn'](argv)", 'Bun (not by name)'],
    ['Bun[name](argv)', 'Bun (not by name)'],
    ['Bun!.spawn(argv)', 'Bun (not by name)'],
    ['(Bun as Runtime).spawn(argv)', 'Bun (not by name)'],
    ['globalThis.Bun.spawn(argv)', 'Bun (not by name)'],
    ["globalThis['Bun'].spawn(argv)", 'Bun (not by name)'],
    ["Reflect.get(globalThis, 'Bun')", 'Bun (not by name)'],
    ['const { Bun: runtime } = globalThis', 'Bun (not by name)'],
    ['const b = Bun', 'Bun (not by name)'],
    ['start(Bun)', 'Bun (not by name)'],
    ['const runtime = { Bun }', 'Bun (not by name)'],
    ['const { spawn } = Bun\nspawn(argv)', 'Bun (not by name)', 'spawn'],
    ['Bun?.spawn(argv)', 'Bun.spawn'],
    ['Bun.spawn.call(Bun, argv)', 'Bun.spawn (handed on)', 'Bun (not by name)'],
    ['const View = Bun.WebView', 'Bun.WebView (handed on)'],
    ['class View extends Bun.WebView {}', 'Bun.WebView (handed on)'],
    ['Bun.openInEditor(path)', 'Bun.openInEditor'],
    ["import cluster from 'node:cluster'\ncluster.fork()", 'node:cluster (not by name)'],
    ["import { fork } from 'cluster'\nfork()", 'cluster (not by name)'],
    ["const { fork } = await import('node:cluster')", 'node:cluster (not by name)'],
    ['process.execve(path, args, env)', 'process.execve'],
    ["process['execve'](path)", 'execve (handed on)'],
    ['const { execve } = process', 'execve (handed on)'],
    ["import { execve } from 'node:process'\nexecve(path)", 'execve'],
  ]

  test.each(LISTED)('canary: is listed: %s', (text, ...calls) => {
    expect(MAY_START.test(text)).toBe(true)
    expect(startsIn('probe.ts', text).map(({ call }) => call)).toEqual([...calls])
  })

  test.each([
    "import { SQL, type Subprocess } from 'bun'\nnew SQL(url)",
    "import type { SQL } from 'bun'",
    "import type * as runtime from 'bun'",
    "import type { ChildProcess } from 'node:child_process'",
    "export type { SQL } from 'bun'",
    "const names = ['Bun', 'bun', 'cluster']",
    "const isBun = typeof Bun !== 'undefined'",
    'let view: Bun.WebView',
    'interface View extends Bun.WebView {}',
    'Bun.WebView.closeAll()',
    'Bun.file(path)',
    '// child_process and Bun.spawn are named here alone',
  ])('canary: starts nothing: %s', (text) => {
    expect(startsIn('probe.ts', text)).toEqual([])
  })

  /** One start by the module, its `env` written as each of these, and what is made of it. */
  const BUILT = "startedEnvironment('git', { project })"
  const GIVEN_AS: readonly (readonly [options: string, environment: Environment])[] = [
    [`{ env: ${BUILT} }`, 'built'],
    [`{ ...rest, env: ${BUILT} }`, 'built'],
    [`{ env: ${BUILT}, stdout: 'pipe', 'cwd': folder }`, 'built'],
    [`{ env: ${BUILT}, ...(folder === undefined ? {} : { cwd: folder }) }`, 'built'],
    [`{ env: startedEnvironment('git-of-sovrium', { project }) }`, 'built'],
    [`{ env: ${BUILT}, ...rest }`, 'own'],
    [`{ env: ${BUILT}, ...(all ? { env: process.env } : {}) }`, 'own'],
    [`{ env: ${BUILT}, ...(all && { cwd }) }`, 'own'],
    [`{ env: ${BUILT}, ...{ ...rest } }`, 'own'],
    [`{ env: ${BUILT}, [name]: process.env }`, 'own'],
    [`{ env: ${BUILT}, ['env']: process.env }`, 'own'],
    [`{ env: ${BUILT}, 'env': process.env }`, 'own'],
    [`{ env: ${BUILT}, get env() { return all } }`, 'own'],
    [`{ env: ${BUILT} }, ...more`, 'own'],
    [`{ 'env': process.env }`, 'own'],
    [`{ env: startedEnvironment('git', { project, own: process.env }) }`, 'own'],
    [`{ env: startedEnvironment('git', { project, own: { ...process.env } }) }`, 'own'],
    [`{ env: startedEnvironment('git', { project, own: process['env'] }) }`, 'own'],
    [`{ env: startedEnvironment('git', { project, own: Bun.env }) }`, 'own'],
    [`{ env: startedEnvironment('git', { project: undefined }) }`, 'own'],
    [`{ env: startedEnvironment('postgres-client', { project }) }`, 'another-list'],
    [`{ env: startedEnvironment('sovrium-verb', { project }) }`, 'another-list'],
    [`{ env: startedEnvironment(list, { project }) }`, 'another-list'],
    ['options', 'caller'],
  ]

  const KNOWN =
    "import { programToStart, startedEnvironment } from '@/infrastructure/process/started-program'"

  test.each(GIVEN_AS)('canary: git given %s is given: %s', (options, environment) => {
    const call = `Bun.spawn([programToStart('git', project)], ${options})`
    expect(givenIn([KNOWN, call])).toEqual([`resolved, ${environment}`])
  })

  test.each([
    ["programToStart('psql', project)", "'postgres-client'", 'resolved, built'],
    ["programToStart('pg_dump', project)", "'git'", 'resolved, another-list'],
    ['programToStart(tool, project)', "'postgres-client'", 'resolved, built'],
    ['programToStart(tool, project)', "'sovrium-verb'", 'resolved, another-list'],
    ['process.execPath', "'sovrium-migrate'", 'resolved, built'],
    ['process.execPath', "'postgres-client'", 'resolved, another-list'],
    ["programToStart('ls', project)", "'git'", 'resolved, another-list'],
    ["programToStart('git', undefined)", "'git'", 'by-name, built'],
    ["programToStart('git', void 0)", "'git'", 'by-name, built'],
    ["programToStart('git')", "'git'", 'by-name, built'],
  ])('canary: %s given the list %s is: %s', (program, list, expected) => {
    const call = `Bun.spawn([${program}], { env: startedEnvironment(${list}, { project }) })`
    expect(givenIn([KNOWN, call])).toEqual([expected])
  })

  test('canary: the whole environment handed on as settings of its own is reported', () => {
    const seen = ['const call = { own: process.env }', 'const own = { ...Bun.env, A: a }']
    for (const text of seen) expect(wholeEnvironmentsIn('probe.ts', text)).toHaveLength(1)
    const fine = ["const call = { own: { A: process.env['A'] } }", 'const own = Bun.env.A']
    for (const text of fine) expect(wholeEnvironmentsIn('probe.ts', text)).toEqual([])
  })

  test('canary: a reached start that goes around the module is reported', () => {
    const start: Start = { call: 'Bun.spawn', folder: 'named', ...GIVEN }
    const table = {
      'src/a.ts': [probe('named', ['backup']), probe('named', ['backup'])],
      'src/b.ts': [probe('named', [])],
      'src/c.ts': [probe('named', ['init'])],
    }
    const found = {
      'src/a.ts': [start, { ...start, environment: 'own' as const }],
      'src/b.ts': [{ ...start, program: 'by-name' as const }],
      'src/c.ts': [{ ...start, program: 'by-name' as const }],
    }
    expect(goingAround(table, found)).toEqual(['src/a.ts: Bun.spawn', 'src/c.ts: Bun.spawn'])
  })

  test('canary: a reached start with no folder of its own is reported', () => {
    expect(
      withoutFolder({
        'src/a.ts': [probe('caller', ['restore'])],
        'src/b.ts': [probe('named', ['restore'])],
        'src/c.ts': [probe('caller', [])],
        'src/d.ts': [probe('if-given', ['init'])],
      })
    ).toEqual(['src/a.ts: Bun.spawn', 'src/d.ts: Bun.spawn'])
  })
})
