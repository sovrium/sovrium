/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Compile the engine's browser-safe React components into the shell, and fence
 * what may come along ([internal ref] A2, option A of the desktop reuse map).
 *
 * The shell is built with the engine's own recipes, islands and design tokens
 * rather than a copy of them: `@/` resolves into the repository's `src/` at
 * BUILD time, the modules are bundled into the shell, and nothing is loaded
 * from the engine at run time, so the two programs still ship on their own
 * cadences ([internal ref] D2). What makes that safe is this plugin's fence, which
 * reads every module the build actually pulls — the transitive closure, not
 * the shell's direct imports — and fails the build (and the dev server) when:
 *
 * 1. **an engine module outside the allow-list** is reached. The list is
 *    {@link SHARED_DIRECTORIES} plus {@link SHARED_FILES}: the design recipes,
 *    the chat island's parts and their sibling parts, the API wire contracts and
 *    the kernel. Nothing from `infrastructure/`, `application/`,
 *    `presentation/api/` or `presentation/render/` can be on it;
 * 2. **a package resolves from the engine's `node_modules/`** rather than the
 *    shell's. That is what keeps ONE React in the bundle (two Reacts break hooks
 *    without an error) and every shipped package in `desktop/package.json`,
 *    where the notices generator attributes it. The shared packages are pinned
 *    to the engine's versions; `vite-plugin-engine-source.test.ts` holds them
 *    equal;
 * 3. **an engine module imports a server module** — a Node builtin, `bun` or
 *    `bun:*` — or **reads the server's environment** (`process.env`, `Bun.env`,
 *    `Bun.*`);
 * 4. **an engine module opens a request** (`fetch`, `EventSource`, `WebSocket`,
 *    `XMLHttpRequest`, `navigator.sendBeacon`) and is not one of the
 *    {@link KNOWN_TRANSPORT} files. The shell's origin is `tauri://`, so such a
 * request reaches no engine; the builder is reached over IPC only ([internal ref]
 * D1, [internal ref]). The list drains as the chat island gains its transport seam;
 *    it never grows without a stated reason.
 *
 * The rules read the ORIGINAL source (`enforce: 'pre'`) through the TypeScript
 * parser, so a mention in a comment is not a finding and a real call is.
 * Type-only imports are erased before any bundler sees them, so the fence never
 * sees them either; `tsc --noEmit` (`bun run --cwd desktop check`) type-checks
 * those under the shell's compiler options.
 *
 * Like `vite-plugin-templates.ts`, this file is checked by being run, plus its
 * pure half's unit test (`bun test desktop/vite-plugin-engine-source.test.ts`).
 */

import { isBuiltin } from 'node:module'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import type { Plugin } from 'vite'

/** The shell's root (`desktop/`). */
export const DESKTOP_ROOT = dirname(fileURLToPath(import.meta.url))

/** The repository root. */
export const REPO_ROOT = join(DESKTOP_ROOT, '..')

/** The engine tree `@/` resolves into. */
export const ENGINE_SRC = join(REPO_ROOT, 'src')

/**
 * Engine directories the shell may bundle, repo-relative with a trailing slash.
 *
 * Confirmed against the reuse map's section 4 and the closure of the first
 * shared component (`MessagesView`): the recipes, the chat island and the
 * sibling island parts it composes, the wire contracts and the kernel. Adding
 * a directory is a decision of the lane that needs it, made here, with the
 * fence's other rules still applying to every file inside it.
 */
export const SHARED_DIRECTORIES: readonly string[] = [
  'src/presentation/design/',
  'src/presentation/islands/ai-chat-island/',
  'src/presentation/islands/parts/',
  'src/presentation/islands/overlays/',
  'src/presentation/islands/disclosure/',
  'src/presentation/islands/runtime/',
  'src/domain/models/api/',
  'src/domain/kernel/',
]

/** Single engine files outside those directories, each with why it is reached. */
export const SHARED_FILES: Readonly<Record<string, string>> = {
  'src/presentation/islands/questionnaire-island.tsx':
    "the question form's state and field logic, composed by parts/questionnaire-parts.tsx, which the chat's elicitation part renders",
  'src/domain/models/import/code-credential-redaction-service.ts':
    "the credential shapes the editor's chat uses to keep a pasted key out of a message; pure regular expressions",
  'src/domain/models/import/credential-redaction-service.ts':
    'imported by the credential shapes for the credential-name test; pure, no IO',
  'src/domain/models/import/capability-url-service.ts':
    'imported by the credential shapes for the secret query keys; pure URL parsing, no IO',
  'src/domain/models/process-env/ai/ai-providers.ts':
    "the AI providers' display names for the editor's Settings; reads no environment itself (a snapshot is a parameter)",
}

/**
 * Engine modules in the closure that still open a same-origin request, with
 * what they request. Drain-only: each is a part the shell renders but whose
 * request path it never takes (no persisted conversation, no form submission),
 * and the chat island's transport seam is what retires them.
 */
export const KNOWN_TRANSPORT: Readonly<Record<string, string>> = {
  'src/presentation/islands/ai-chat-island/branch-requests.ts':
    'GET /api/ai/conversations/:id, for a saved turn branch',
  'src/presentation/islands/ai-chat-island/conversation-list.tsx':
    'GET /api/ai/conversations, the saved-conversation list',
  'src/presentation/islands/ai-chat-island/chat-branch-controls.tsx':
    'GET /api/ai/conversations/:id?branch=, the pager of a saved turn',
  'src/presentation/islands/questionnaire-island.tsx':
    'POST /api/forms/:ref/submissions, a page form, never a chat question',
}

/**
 * Packages both trees import, bundled ONCE from `desktop/node_modules` and
 * pinned in `desktop/package.json` to the version the engine resolves.
 */
export const SHARED_PACKAGES: readonly string[] = [
  'react',
  'react-dom',
  '@base-ui/react',
  '@tanstack/react-query',
  'class-variance-authority',
  'tailwind-merge',
  'effect',
]

const SCRIPT_FILE = /\.[cm]?[jt]sx?$/

/** A module id with Vite's query and virtual-module prefix stripped. */
const cleanId = (id: string): string => id.replace(/^\0/, '').replace(/[?#].*$/, '')

/** Repo-relative, forward-slashed. */
const toRepoPath = (absolute: string): string => relative(REPO_ROOT, absolute).split(sep).join('/')

/** Under `dir`, with `dir` itself counting. */
const isWithin = (absolute: string, dir: string): boolean =>
  absolute === dir || absolute.startsWith(`${dir}${sep}`)

/** Is this resolved path an engine module the shell compiles? */
export const isEngineModule = (absolute: string): boolean => isWithin(absolute, ENGINE_SRC)

/**
 * Rules 1 and 2 for one resolved module path: `undefined` when the shell may
 * bundle it, otherwise why not. Pure.
 */
export const moduleVerdict = (absolute: string): string | undefined => {
  if (isEngineModule(absolute)) {
    const path = toRepoPath(absolute)
    if (SHARED_DIRECTORIES.some((dir) => path.startsWith(dir))) return undefined
    if (path in SHARED_FILES) return undefined
    return (
      `${path} is not on the shell's allow-list of engine modules ` +
      `(SHARED_DIRECTORIES / SHARED_FILES in desktop/vite-plugin-engine-source.ts). ` +
      'The shell bundles browser-safe recipes, island parts, wire contracts and the kernel only; ' +
      'a server module is reached over IPC, never compiled in.'
    )
  }
  if (isWithin(absolute, join(REPO_ROOT, 'node_modules'))) {
    const path = toRepoPath(absolute)
    const name = /^node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(path)?.[1] ?? path
    return (
      `${name} resolved from the engine's node_modules (${path}). Every package the shell ` +
      `ships comes from desktop/node_modules: add "${name}" to desktop/package.json at the ` +
      "version the engine resolves, and to SHARED_PACKAGES if the engine's components import it."
    )
  }
  return undefined
}

/** Rule 3a: is this specifier a server module no browser bundle may import? Pure. */
export const isServerSpecifier = (specifier: string): boolean =>
  specifier === 'bun' || specifier.startsWith('bun:') || isBuiltin(specifier)

/** A finding in an engine module's source. */
export interface SourceFinding {
  readonly line: number
  readonly what: string
}

const REQUEST_CONSTRUCTORS = new Set(['EventSource', 'WebSocket', 'XMLHttpRequest'])

/**
 * Rules 3b and 4 for one engine module's source: every server-environment read
 * and every request it opens. Comments and strings are not code, so neither
 * is a finding. Pure.
 */
export const scanEngineSource = (fileName: string, code: string): readonly SourceFinding[] => {
  const kind = fileName.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const source = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, kind)
  const findings: SourceFinding[] = []
  const at = (node: ts.Node, what: string): void => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
    findings.push({ line: line + 1, what })
  }
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression)) {
      const owner = node.expression.text
      const member = node.name.text
      if (owner === 'process' && member === 'env') at(node, 'reads process.env')
      else if (owner === 'Bun') at(node, `uses Bun.${member}`)
      else if (owner === 'navigator' && member === 'sendBeacon')
        at(node, 'calls navigator.sendBeacon')
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      const isFetch =
        (ts.isIdentifier(callee) && callee.text === 'fetch') ||
        (ts.isPropertyAccessExpression(callee) &&
          callee.name.text === 'fetch' &&
          ts.isIdentifier(callee.expression) &&
          ['window', 'globalThis', 'self'].includes(callee.expression.text))
      if (isFetch) at(node, 'calls fetch')
    }
    if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      REQUEST_CONSTRUCTORS.has(node.expression.text)
    ) {
      at(node, `opens a ${node.expression.text}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return findings
}

const isRequest = (finding: SourceFinding): boolean => !/process\.env|Bun\./.test(finding.what)

/**
 * The fence's verdict on one engine module's source: the findings that fail
 * the build, each already worded. A request from a {@link KNOWN_TRANSPORT}
 * file is allowed; an environment read never is. Pure.
 */
export const engineSourceErrors = (repoPath: string, code: string): readonly string[] =>
  scanEngineSource(repoPath, code)
    .filter((finding) => !(isRequest(finding) && repoPath in KNOWN_TRANSPORT))
    .map((finding) =>
      isRequest(finding)
        ? `${repoPath}:${finding.line} ${finding.what}. The shell's front end reaches the builder ` +
          'over IPC only (ADR-092 D1); give the component a transport seam, or list the file in ' +
          'KNOWN_TRANSPORT with the request it makes and why the shell never takes that path.'
        : `${repoPath}:${finding.line} ${finding.what}. An engine module the shell bundles runs in ` +
          'a webview, where the server environment does not exist.'
    )

/**
 * The Vite plugin: `@/` into the engine tree, one copy of each shared package,
 * and the fence over every module the build pulls.
 */
export const engineSource = (): Plugin => ({
  name: 'sovrium-engine-source',
  enforce: 'pre',
  config: () => ({
    resolve: {
      alias: [{ find: /^@\//, replacement: `${ENGINE_SRC}/` }],
      // Bare imports from `../src` resolve from THIS project's node_modules, so
      // the engine's components and the shell share one React. The fence's
      // rule 2 proves it held.
      dedupe: [...SHARED_PACKAGES],
    },
  }),
  resolveId(source, importer) {
    if (importer === undefined || !isEngineModule(cleanId(importer))) return null
    if (isServerSpecifier(source)) {
      this.error(
        `${toRepoPath(cleanId(importer))} imports "${source}", a server module. ` +
          'The shell bundles browser-safe engine modules only.'
      )
    }
    return null
  },
  transform(code, id) {
    const file = cleanId(id)
    const verdict = moduleVerdict(file)
    if (verdict !== undefined) this.error(verdict)
    if (!isEngineModule(file) || !SCRIPT_FILE.test(file)) return null
    const errors = engineSourceErrors(toRepoPath(file), code)
    if (errors.length > 0) this.error(errors.join('\n'))
    return null
  },
})
