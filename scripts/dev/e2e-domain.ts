/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `--domain` half of the E2E wrapper (`scripts/dev/e2e-run.ts`): what
 * `bun test:e2e:domain <dir>` asked for, how many `@regression` spec files
 * that directory holds, and the run it becomes, or why it is refused over the
 * {@link DOMAIN_REGRESSION_CAP}. Pure apart from {@link summarizeDomain}, which
 * reads the spec tree. Contract: `.claude/rules/e2e-scope.md`.
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { listSubdirsSync, walkSync } from '../lib/drift/walk'

/** A `--domain` directory with more `@regression` files than this is refused. */
export const DOMAIN_REGRESSION_CAP = 60

/** Strip one pair of matching quotes from a flag value. */
export const unquote = (value: string): string => value.replace(/^(['"])(.*)\1$/, '$2')

/** The last `--grep` / `-g` value, in either `--grep=x` or `--grep x` form. */
export function grepValue(args: readonly string[]): string | undefined {
  return args.reduce<string | undefined>((found, arg, index) => {
    const eq = /^(?:--grep|-g)=(.*)$/.exec(arg)
    if (eq) return unquote(eq[1] ?? '')
    if (arg === '--grep' || arg === '-g') {
      const next = args[index + 1]
      return next === undefined ? found : unquote(next)
    }
    return found
  }, undefined)
}

/** What `--domain` was asked for, split from the arguments that follow it. */
export type DomainRequest =
  | { readonly kind: 'none' }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'domain'; readonly domain: string; readonly rest: readonly string[] }

/**
 * Parse a leading `--domain <dir>` / `--domain=<dir>`.
 *
 * Only a LEADING flag counts, because that is where `test:e2e:domain` puts it.
 * One `--` right after the directory is dropped (`bun test:e2e:domain theming
 * -- --list`), since whether Bun forwards it is a version detail.
 */
export function parseDomainRequest(args: readonly string[]): DomainRequest {
  const head = args[0]
  if (head === undefined) return { kind: 'none' }
  const inline = /^--domain=(.*)$/.exec(head)
  if (head !== '--domain' && !inline) return { kind: 'none' }
  const raw = inline ? inline[1] : args[1]
  const after = args.slice(inline ? 1 : 2)
  const rest = after[0] === '--' ? after.slice(1) : after
  const domain = normalizeDomain(raw ?? '')
  if (domain === undefined) {
    return {
      kind: 'error',
      message:
        `e2e-run: --domain needs a directory under specs/, got ${JSON.stringify(raw ?? '')}.\n` +
        '  Example: bun test:e2e:domain tables/views',
    }
  }
  return { kind: 'domain', domain, rest }
}

/**
 * `specs/tables/` -> `tables`. `undefined` for anything that is not a
 * directory BELOW `specs/`: empty, the root itself, absolute, or climbing.
 */
export function normalizeDomain(raw: string): string | undefined {
  const trimmed = raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^specs(?:\/|$)/, '')
    .replace(/\/+$/, '')
  if (trimmed === '' || trimmed === '.' || trimmed.startsWith('/')) return undefined
  if (trimmed.split('/').some((segment) => segment === '..' || segment === '')) return undefined
  return trimmed
}

/** The `@regression` population of one domain directory and of each child. */
export interface DomainSummary {
  readonly exists: boolean
  /** `@regression` spec files anywhere under the directory. */
  readonly total: number
  /** `@regression` spec files sitting directly in the directory, not in a child. */
  readonly loose: number
  /** Immediate subdirectories holding at least one `@regression` file. */
  readonly subdirs: readonly { readonly name: string; readonly count: number }[]
}

const isRegressionSpec = (absolutePath: string): boolean =>
  readFileSync(absolutePath, 'utf8').includes('@regression')

const countRegressionSpecs = (absoluteDir: string): number =>
  walkSync({ root: absoluteDir, extensions: ['.spec.ts'], filter: isRegressionSpec }).length

/** Read a domain's population off disk. */
export function summarizeDomain(specsRoot: string, domain: string): DomainSummary {
  const absolute = join(specsRoot, domain)
  if (!existsSync(absolute) || !statSync(absolute).isDirectory()) {
    return { exists: false, total: 0, loose: 0, subdirs: [] }
  }
  const total = countRegressionSpecs(absolute)
  const subdirs = listSubdirsSync(absolute)
    .map((dir) => ({ name: basename(dir), count: countRegressionSpecs(dir) }))
    .filter((entry) => entry.count > 0)
  const inChildren = subdirs.reduce((sum, entry) => sum + entry.count, 0)
  return { exists: true, total, loose: total - inChildren, subdirs }
}

/** The run a domain request becomes, or why it is refused. */
export type DomainPlan =
  | { readonly kind: 'run'; readonly args: readonly string[]; readonly banner: string }
  | { readonly kind: 'refuse'; readonly message: string }

/**
 * The Playwright file filter that selects exactly the files under `specs/<domain>/`.
 *
 * Playwright reads a positional as a REGULAR EXPRESSION tested against each
 * test file's absolute path, never as a directory. A bare `specs/design` is
 * therefore a text prefix that also matches `specs/design-system/…`, so the
 * run selected 84 files while the cap had counted the 6 of `specs/design`.
 * The trailing slash closes the directory name and the escaping keeps a `.` in
 * a name literal, so the run selects what {@link summarizeDomain} counted.
 */
export function domainFileFilter(domain: string): string {
  return `specs/${domain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`
}

/** Turn a parsed `--domain` request and its on-disk summary into a run or a refusal. */
export function planDomainRun(
  domain: string,
  rest: readonly string[],
  summary: DomainSummary,
  cap: number = DOMAIN_REGRESSION_CAP
): DomainPlan {
  const target = `specs/${domain}`
  if (!summary.exists) {
    return { kind: 'refuse', message: `e2e-run: ${target} is not a directory.` }
  }
  if (grepValue(rest) !== undefined) {
    return {
      kind: 'refuse',
      message:
        `e2e-run: --domain already selects @regression; drop the extra --grep, or run ` +
        `one file instead: bun test:e2e -- <spec file> --grep <ID>`,
    }
  }
  if (summary.total === 0) {
    return { kind: 'refuse', message: `e2e-run: ${target} holds no @regression spec file.` }
  }
  if (summary.total > cap) {
    const width = Math.max(...summary.subdirs.map((entry) => entry.name.length), 0)
    const lines = summary.subdirs.map(
      (entry) =>
        `  bun test:e2e:domain ${domain}/${entry.name.padEnd(width)}  ` +
        `${entry.count} file${entry.count === 1 ? '' : 's'}` +
        (entry.count > cap ? `  (over the cap too: pick one level deeper)` : '')
    )
    const loose =
      summary.loose > 0
        ? [
            `  ${summary.loose} file${summary.loose === 1 ? '' : 's'} sit directly in ${target}/: ` +
              'bun test:e2e -- <spec file> --grep @regression',
          ]
        : []
    return {
      kind: 'refuse',
      message: [
        `e2e-run: ${target} holds ${summary.total} @regression spec files, over the ` +
          `${cap}-file domain cap. Run the subdirectory your change touches:`,
        ...lines,
        ...loose,
      ].join('\n'),
    }
  }
  return {
    kind: 'run',
    args: [domainFileFilter(domain), '--grep=@regression', ...rest],
    banner: `e2e-run: domain ${domain} — ${summary.total} @regression spec file${
      summary.total === 1 ? '' : 's'
    }`,
  }
}
