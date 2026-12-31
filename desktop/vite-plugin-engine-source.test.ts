/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The fence around the engine modules the shell compiles (ADR-092 A2).
 *
 * Three kinds of test. The canaries feed each rule the input it exists to
 * refuse and assert the refusal, so a rule that stops biting fails here rather
 * than in a shipped installer. The liveness tests read the real tree, because a
 * list naming a directory that holds nothing is an exemption over the empty set
 * and protects nothing. The parity tests hold the shell's pins to the engine's
 * resolved versions and the stylesheet's scan list to the allow-list.
 *
 * Pure: no Vite, no build. The build-level proof is `bun run --cwd desktop
 * build:harness`, which runs the same functions over the real closure.
 */

import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import {
  DESKTOP_ROOT,
  ENGINE_SRC,
  KNOWN_TRANSPORT,
  REPO_ROOT,
  SHARED_DIRECTORIES,
  SHARED_FILES,
  SHARED_PACKAGES,
  engineSourceErrors,
  isServerSpecifier,
  moduleVerdict,
  scanEngineSource,
} from './vite-plugin-engine-source'

const repo = (path: string): string => join(REPO_ROOT, path)

/** What the `desktop` job of the CI workflow runs for. */
const checkFilter = (): RegExp => {
  const workflow = readFileSync(repo('.github/workflows/ci.yml'), 'utf8')
  const filter = /^\s*DESKTOP='([^']+)'$/m.exec(workflow)?.[1]
  expect(filter).toBeDefined()
  return new RegExp(filter ?? '$^')
}

/** What the desktop build workflow runs for. */
const buildPaths = (): readonly Bun.Glob[] => {
  const workflow = Bun.YAML.parse(
    readFileSync(repo('.github/workflows/desktop-build.yml'), 'utf8')
  ) as { readonly on: { readonly pull_request: { readonly paths: readonly string[] } } }
  return workflow.on.pull_request.paths.map((path) => new Bun.Glob(path))
}

/** The files outside `desktop/` that its Rust sources embed, repo-relative. */
const rustEmbeds = (): readonly string[] => {
  const crate = join(DESKTOP_ROOT, 'src-tauri')
  const sources = ['build.rs', ...new Bun.Glob('src/**/*.rs').scanSync(crate)]
  const embeds = sources.flatMap((source) =>
    [
      ...readFileSync(join(crate, source), 'utf8').matchAll(/include_(?:str|bytes)!\("([^"]+)"\)/g),
    ].map(([, path = '']) => relative(REPO_ROOT, join(crate, dirname(source), path)))
  )
  return [...new Set(embeds.map((path) => path.split(sep).join('/')))].filter(
    (path) => !path.startsWith('desktop/')
  )
}

describe('rule 1: only allow-listed engine modules', () => {
  test('a recipe, an island part, a wire contract and a kernel module pass', () => {
    for (const path of [
      'src/presentation/design/message-default-classes.ts',
      'src/presentation/islands/ai-chat-island/messages-view.tsx',
      'src/domain/models/api/analytics/analytics-events.ts',
      'src/domain/kernel/format/usable-locale.ts',
      'src/presentation/islands/questionnaire-island.tsx',
    ]) {
      expect(moduleVerdict(repo(path))).toBeUndefined()
    }
  })

  test('canary: infrastructure, application, API routes and the SSR renderer are refused', () => {
    for (const path of [
      'src/infrastructure/logging/logger.ts',
      'src/application/use-cases/ai/chat-turn.ts',
      'src/presentation/api/routes/ai.ts',
      'src/presentation/render/page.tsx',
      'src/presentation/islands/data-table/index.tsx',
      'src/domain/models/app/index.ts',
    ]) {
      expect(moduleVerdict(repo(path))).toContain("is not on the shell's allow-list")
    }
  })
})

describe('rule 2: every shipped package from the shell, once', () => {
  test("canary: a package resolved from the engine's node_modules is refused, named", () => {
    const verdict = moduleVerdict(repo('node_modules/@base-ui/react/esm/index.js'))
    expect(verdict).toContain('@base-ui/react resolved from the engine')
    expect(moduleVerdict(repo('node_modules/react/index.js'))).toContain('react resolved from')
  })

  test("the shell's own node_modules pass", () => {
    expect(moduleVerdict(join(DESKTOP_ROOT, 'node_modules/react/index.js'))).toBeUndefined()
  })
})

describe('rule 3: no server module, no server environment', () => {
  test('canary: Node builtins, bun and bun:* are server specifiers', () => {
    for (const specifier of ['node:fs', 'fs', 'path', 'bun', 'bun:sqlite', 'child_process']) {
      expect(isServerSpecifier(specifier)).toBe(true)
    }
    for (const specifier of ['react', '@/domain/kernel/format/usable-locale', './types']) {
      expect(isServerSpecifier(specifier)).toBe(false)
    }
  })

  test('canary: process.env and Bun.* are refused, even in a transport file', () => {
    const errors = engineSourceErrors(
      'src/presentation/islands/ai-chat-island/branch-requests.ts',
      "const key = process.env['X']\nconst file = Bun.file('a')\n"
    )
    expect(errors).toHaveLength(2)
    expect(errors[0]).toContain(':1 reads process.env')
    expect(errors[1]).toContain(':2 uses Bun.file')
  })

  test('a mention in a comment or a string is not a read', () => {
    const code = "// never process.env here\nconst note = 'Bun.env is server-only'\n"
    expect(scanEngineSource('src/domain/kernel/x.ts', code)).toEqual([])
  })
})

describe('rule 4: no request outside the known transport files', () => {
  test('canary: fetch, a socket and a beacon in an unlisted module are refused', () => {
    const code = [
      "fetch('/api/x')",
      "window.fetch('/api/y')",
      "new EventSource('/api/z')",
      "new WebSocket('ws://x')",
      "navigator.sendBeacon('/api/w')",
    ].join('\n')
    const errors = engineSourceErrors('src/presentation/design/x.ts', code)
    expect(errors.map((e) => e.split(' ').slice(0, 3).join(' '))).toEqual([
      'src/presentation/design/x.ts:1 calls fetch.',
      'src/presentation/design/x.ts:2 calls fetch.',
      'src/presentation/design/x.ts:3 opens a',
      'src/presentation/design/x.ts:4 opens a',
      'src/presentation/design/x.ts:5 calls navigator.sendBeacon.',
    ])
  })

  test('a listed transport file may request', () => {
    const [path] = Object.keys(KNOWN_TRANSPORT)
    expect(engineSourceErrors(path ?? '', "fetch('/api/ai/conversations')")).toEqual([])
  })
})

describe('the lists name real files (liveness)', () => {
  const filesUnder = (dir: string): number =>
    readdirSync(dir, { recursive: true }).filter((entry) => /\.(ts|tsx)$/.test(String(entry)))
      .length

  test('every shared directory exists and holds source', () => {
    for (const dir of SHARED_DIRECTORIES) {
      const absolute = repo(dir)
      expect(existsSync(absolute) && statSync(absolute).isDirectory()).toBe(true)
      expect(filesUnder(absolute)).toBeGreaterThan(0)
    }
  })

  test('every shared file exists, outside the shared directories', () => {
    for (const path of Object.keys(SHARED_FILES)) {
      expect(existsSync(repo(path))).toBe(true)
      expect(SHARED_DIRECTORIES.some((dir) => path.startsWith(dir))).toBe(false)
    }
  })

  // Drain-only: a listed file that stopped requesting is a stale exemption.
  test('every known transport file is shared and still makes a request', () => {
    for (const path of Object.keys(KNOWN_TRANSPORT)) {
      expect(moduleVerdict(repo(path))).toBeUndefined()
      const findings = scanEngineSource(path, readFileSync(repo(path), 'utf8'))
      expect(findings.some((f) => !/process\.env|Bun\./.test(f.what))).toBe(true)
    }
  })
})

describe("the shell's pins and stylesheet follow the engine", () => {
  const desktopPackage = JSON.parse(readFileSync(join(DESKTOP_ROOT, 'package.json'), 'utf8')) as {
    readonly dependencies: Readonly<Record<string, string>>
    readonly devDependencies: Readonly<Record<string, string>>
  }
  const pinOf = (name: string): string | undefined =>
    desktopPackage.dependencies[name] ?? desktopPackage.devDependencies[name]
  const engineVersion = (name: string): string =>
    (
      JSON.parse(readFileSync(repo(`node_modules/${name}/package.json`), 'utf8')) as {
        readonly version: string
      }
    ).version

  test('each shared package, its types and the stylesheet tooling are pinned to the engine version', () => {
    const pinned = [
      ...SHARED_PACKAGES,
      '@types/react',
      '@types/react-dom',
      'tailwindcss',
      '@tailwindcss/postcss',
      'tw-animate-css',
    ]
    for (const name of pinned) {
      expect({ name, pin: pinOf(name) }).toEqual({ name, pin: engineVersion(name) })
    }
  })

  test('the Tailwind entry scans exactly the presentation half of the allow-list', () => {
    const css = readFileSync(join(DESKTOP_ROOT, 'src/engine-ui.css'), 'utf8')
    const scanned = [...css.matchAll(/^@source '\.\.\/\.\.\/(src\/[^']+)';$/gm)].map(
      ([, path = '']) => (/\.tsx?$/.test(path) ? path : `${path}/`)
    )
    const expected = [
      ...SHARED_DIRECTORIES.filter((dir) => dir.startsWith('src/presentation/')),
      ...Object.keys(SHARED_FILES).filter((path) => path.startsWith('src/presentation/')),
    ]
    expect(scanned.sort()).toEqual(expected.sort())
  })

  // A change to a shared engine file can break the shell's build or its fence,
  // so both desktop CI jobs must run for it.
  test('both desktop CI path filters cover every shared engine path', () => {
    const checked = checkFilter()
    const github = readFileSync(repo('.github/workflows/desktop-build.yml'), 'utf8')
    for (const dir of SHARED_DIRECTORIES) {
      expect({ dir, checked: checked.test(`${dir}x.ts`) }).toEqual({ dir, checked: true })
      expect(github).toContain(`- '${dir}**'`)
    }
    for (const path of Object.keys(SHARED_FILES)) {
      expect({ path, checked: checked.test(path) }).toEqual({ path, checked: true })
      expect(github).toContain(`- '${path}'`)
    }
  })

  // The shell's Rust compiles some repository files into itself and its tests.
  test('both desktop CI path filters cover every repository file the Rust embeds', () => {
    const embedded = rustEmbeds()
    expect(embedded.length).toBeGreaterThan(0)
    const checked = checkFilter()
    const built = buildPaths()
    for (const path of embedded) {
      expect({ path, exists: existsSync(repo(path)) }).toEqual({ path, exists: true })
      expect({ path, checked: checked.test(path) }).toEqual({ path, checked: true })
      expect({ path, built: built.some((glob) => glob.match(path)) }).toEqual({ path, built: true })
    }
  })

  test('the alias target is the engine tree', () => {
    expect(ENGINE_SRC).toBe(repo('src'))
  })
})
