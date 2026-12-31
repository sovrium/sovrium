/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  adminRouteTableFinding,
  extractCandidateLines,
  extractDispatchCommands,
  extractInvocationArgv,
  findingKey,
  formatFindings,
  isPlaceholderCommand,
  MIN_ADMIN_ROUTE_ROWS,
  parseIgnoreList,
  runDocsCliCommandsDrift,
} from './check-docs-cli-commands'

// =============================================================================
// extractDispatchCommands
// =============================================================================

describe('extractDispatchCommands', () => {
  test('collects the keys of both dispatch tables', () => {
    const source = [
      "const exitCommands: Readonly<Record<string, () => Promise<void>>> = {  stop: async () => handleStopCommand(),  init: async () => handleInitCommand({}),  '--help': async () => showHelp(),}",
      'const persistentCommands: Readonly<Record<string, () => Promise<void>>> = {  start: async () => handleStartCommand(),  build: async () => handleBuildCommand(),}',
    ].join('\n')

    const { commands, tablesFound } = extractDispatchCommands(source)

    expect(commands).toEqual(['--help', 'build', 'init', 'start', 'stop'])
    expect(tablesFound).toEqual(['exitCommands', 'persistentCommands'])
  })

  test('reads quoted keys as well as identifier keys', () => {
    const source = "const exitCommands = { '--version': f, version: f, help: f }"

    expect(extractDispatchCommands(source).commands).toEqual(['--version', 'help', 'version'])
  })

  test('unwraps `as const` / `satisfies` around the object literal', () => {
    const asConst = 'const exitCommands = { stop: f } as const'
    const satisfies = 'const persistentCommands = { start: f } satisfies Record<string, F>'

    expect(extractDispatchCommands(asConst).commands).toEqual(['stop'])
    expect(extractDispatchCommands(satisfies).commands).toEqual(['start'])
  })

  test('reports a table it could not find, so the caller can fail loudly', () => {
    // A shape change (table built by a function call instead of a literal) must
    // NOT silently yield an empty command set — that would flag every
    // documented command and read as a docs bug instead of a tooling bug.
    const source = 'const exitCommands = buildExitCommands()'

    const { commands, tablesFound } = extractDispatchCommands(source)

    expect(commands).toEqual([])
    expect(tablesFound).toEqual([])
  })

  test('ignores identically-shaped objects that are not the dispatch tables', () => {
    const source = 'const somethingElse = { notACommand: f }'

    expect(extractDispatchCommands(source).commands).toEqual([])
  })
})

// =============================================================================
// extractInvocationArgv
// =============================================================================

describe('extractInvocationArgv', () => {
  test('returns the argv after the binary name', () => {
    expect(extractInvocationArgv('sovrium start app.yaml')).toEqual(['start', 'app.yaml'])
  })

  test('returns an empty argv for a bare invocation', () => {
    expect(extractInvocationArgv('sovrium')).toEqual([])
  })

  test('strips a shell prompt', () => {
    expect(extractInvocationArgv('$ sovrium build')).toEqual(['build'])
  })

  test('strips leading environment assignments', () => {
    // The docs show `APP_SCHEMA='name: My App' sovrium start`.
    expect(extractInvocationArgv("APP_SCHEMA='name: My App' sovrium start")).toEqual(['start'])
    expect(extractInvocationArgv('PORT=3000 DEBUG=1 sovrium stop')).toEqual(['stop'])
  })

  test('drops everything after a shell operator', () => {
    expect(extractInvocationArgv('sovrium schema | jq .')).toEqual(['schema'])
    expect(extractInvocationArgv('sovrium validate app.yaml && echo ok')).toEqual([
      'validate',
      'app.yaml',
    ])
    expect(extractInvocationArgv('sovrium start   # a trailing comment')).toEqual(['start'])
  })

  test('keeps a quoted argument whole and removes the quotes', () => {
    expect(extractInvocationArgv('sovrium admin create "a b@example.com"')).toEqual([
      'admin',
      'create',
      'a b@example.com',
    ])
  })

  test('rejects a line where sovrium is an argument, not the command', () => {
    // Regression: these three real doc lines must not be read as invocations.
    expect(extractInvocationArgv('scoop bucket add sovrium https://github.com/x')).toBeNull()
    expect(extractInvocationArgv('brew install sovrium/tap/sovrium')).toBeNull()
    expect(extractInvocationArgv('docker pull ghcr.io/sovrium/sovrium:latest')).toBeNull()
  })

  test('rejects a token that merely starts with the binary name', () => {
    expect(extractInvocationArgv('sovrium.com/docs')).toBeNull()
    expect(extractInvocationArgv('sovrium-worker-01')).toBeNull()
  })
})

// =============================================================================
// extractCandidateLines
// =============================================================================

describe('extractCandidateLines', () => {
  test('collects every non-blank line of a fenced block', () => {
    const md = ['```bash', 'sovrium start', '', 'sovrium stop', '```'].join('\n')

    expect(extractCandidateLines(md)).toEqual(['sovrium start', 'sovrium stop'])
  })

  test('collects inline code spans outside fences', () => {
    const md = 'Run `sovrium build` before you deploy.'

    expect(extractCandidateLines(md)).toEqual(['sovrium build'])
  })

  test('collects an inline span inside a table cell', () => {
    // Regression: the one live violation this check found (`sovrium install`)
    // lived in a table cell, not a fence. Scanning fences only would miss it.
    const md = '| `packages` | Resolved at app start or via `sovrium install`. |'

    expect(extractCandidateLines(md)).toContain('sovrium install')
  })

  test('does not re-read fenced content as inline code', () => {
    const md = ['Prose `sovrium stop` here.', '', '```sh', 'sovrium start', '```'].join('\n')

    const lines = extractCandidateLines(md)

    expect(lines.filter((l) => l === 'sovrium start')).toHaveLength(1)
    expect(lines).toContain('sovrium stop')
  })

  test('reads a double-backtick span', () => {
    expect(extractCandidateLines('a ``sovrium reload`` b')).toEqual(['sovrium reload'])
  })
})

// =============================================================================
// isPlaceholderCommand
// =============================================================================

describe('isPlaceholderCommand', () => {
  test('treats a usage-synopsis metavariable as a placeholder', () => {
    // `sovrium [command] [config] [flags]` is cli.md's synopsis line.
    expect(isPlaceholderCommand('[command]')).toBe(true)
    expect(isPlaceholderCommand('<command>')).toBe(true)
  })

  test('treats a literal command name as a real command', () => {
    expect(isPlaceholderCommand('start')).toBe(false)
    expect(isPlaceholderCommand('install')).toBe(false)
    expect(isPlaceholderCommand('--help')).toBe(false)
  })
})

// =============================================================================
// parseIgnoreList / findingKey
// =============================================================================

describe('parseIgnoreList', () => {
  test('keeps pair lines and drops comments and blanks', () => {
    const text = [
      '# header',
      '',
      '# justification',
      'src/docs/guides/openapi.md|openapi',
      '   ',
      'src/docs/operations/openapi.md|openapi',
    ].join('\n')

    expect([...parseIgnoreList(text)].sort()).toEqual([
      'src/docs/guides/openapi.md|openapi',
      'src/docs/operations/openapi.md|openapi',
    ])
  })

  test('an empty file ignores nothing', () => {
    expect(parseIgnoreList('').size).toBe(0)
  })
})

describe('findingKey', () => {
  test('serializes to the ignore-file pair form', () => {
    expect(
      findingKey({
        source: 'src/docs/guides/x.md',
        command: 'agents',
        invocation: 'sovrium agents list',
      })
    ).toBe('src/docs/guides/x.md|agents')
  })
})

// =============================================================================
// formatFindings
// =============================================================================

describe('formatFindings', () => {
  test('reports a clean result', () => {
    expect(formatFindings([])).toBe('Every documented sovrium command dispatches (no drift).')
  })

  test('groups findings by source file and shows the invocation as written', () => {
    const report = formatFindings([
      { source: 'docs/b.md', command: 'agents', invocation: 'sovrium agents list' },
      { source: 'docs/a.md', command: 'install', invocation: 'sovrium install' },
    ])

    expect(report).toContain('Documented CLI commands that do not exist: 2 in 2 file(s).')
    expect(report).toContain('-> install')
    expect(report).toContain('as written: "sovrium install"')
    // Sources sorted, so a precedes b.
    expect(report.indexOf('docs/a.md')).toBeLessThan(report.indexOf('docs/b.md'))
  })

  test('carries the verbatim remediation command, which the orchestrator surfaces', () => {
    const report = formatFindings([
      { source: 'docs/a.md', command: 'install', invocation: 'sovrium install' },
    ])

    expect(report).toContain('bun run scripts/drift/check-docs-cli-commands.ts --list')
    expect(report).toContain('.docs-cli-ignore')
  })
})

describe('console route tables read by `sovrium docs admin <page>`', () => {
  const rows = Array.from(
    { length: MIN_ADMIN_ROUTE_ROWS },
    (_, i) => `| \`/_admin/page-${i}\` | Page ${i}. |`
  ).join('\n')

  test('a fragment keeping its inventory as table rows passes', () => {
    expect(
      adminRouteTableFinding([
        { path: 'src/admin/a.docs.md', body: `| Route | What |\n|---|---|\n${rows}` },
      ])
    ).toBeUndefined()
  })

  test('CANARY: the same inventory rewritten as a list fails, naming the reader', () => {
    const list = rows.replaceAll(/^\| (`[^`]+`) \| (.+) \|$/gm, '- $1: $2')
    const finding = adminRouteTableFinding([{ path: 'src/admin/a.docs.md', body: list }])
    expect(finding).toContain('0 `| `/_admin/…` | summary |` row(s)')
    expect(finding).toContain('ADMIN_ROUTE_ROW')
  })

  test(
    'the real console fragments carry the table',
    async () => {
      const outcome = await runDocsCliCommandsDrift()
      expect(outcome.report).not.toContain('Console route tables')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
