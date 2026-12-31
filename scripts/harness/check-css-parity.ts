/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * CSS parity harness — compile the same apps on two commits and compare bytes.
 *
 * ## What it is for
 *
 * A refactor of the default design system is allowed to move any amount of code
 * and no pixels. The only proof of that with no judgement in it is the compiled
 * stylesheet: same input config, same output bytes. This harness is that proof,
 * whitespace and ordering of the emitted token blocks included.
 *
 * ## Why it is a DEV script and not a gate
 *
 * It needs a second checkout and a `bun install` in it, which puts it minutes
 * away from the quality pipeline's budget. More importantly, a gate would have
 * to pick a baseline, and there is no honest fixed one: the point of comparison
 * is "the commit before this refactor", which is different every time. Run it
 * deliberately, with the ref you mean.
 *
 * ## The stronger proof, and why this still exists
 *
 * When every emitted CSS CONSTANT is byte-identical, the compiler's INPUT is
 * unchanged and its output cannot differ. That comparison is cheap and exact.
 *
 * This harness covers what that one cannot: a change that alters the compiler
 * or the pipeline AROUND the token layer rather than the layer text.
 *
 * ## Usage
 *
 * ```
 * bun run scripts/harness/check-css-parity.ts <baseRef>
 * ```
 *
 * Invoked by PATH, deliberately: this is a migration parity harness run by hand
 * around a specific change (ADR-022, ADR-024, ADR-033 each cite it that way), not
 * a standing gate.
 *
 * Three configs are compiled: a shipped template, the embedded admin console, and a bare `{ name: 'bare' }` app — the zero-config case, which is
 * the one that exercises the default layer with nothing on top of it.
 */

import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { CommandServiceLive, spawn as runCommand } from '../lib/effect/command-service'
import { TEMPLATES_ROOT } from '../lib/template-root'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** Every non-`CommandError` failure this harness can produce. */
class ParityError extends Data.TaggedError('ParityError')<{
  readonly message: string
  readonly cause?: unknown
}> {}

/**
 * The configs compiled on both sides. `null` means the bare zero-config app.
 * `formerly` names the path the same config had before a rename: a base checkout
 * older than the rename compiles it from there, since a moved file is not a
 * different question about the compiler.
 */
const SUBJECTS: readonly {
  readonly label: string
  readonly config: string | null
  readonly formerly?: string
}[] = [
  // A template stands in for an operator's own app.
  // The template was `airtable`, then `airtable-alternative`, before it took the name of its job.
  {
    label: 'src/templates/crm',
    config: `${TEMPLATES_ROOT}/crm/app.yaml`,
    formerly: `${TEMPLATES_ROOT}/airtable/app.yaml`,
  },
  { label: 'admin console', config: 'embedded:dashboard' },
  { label: 'bare app', config: null },
]

/**
 * The program run INSIDE each checkout, as source text.
 *
 * It is injected with `bun -e` rather than written to a file because the base
 * checkout does not contain this script — the whole point is that it predates
 * it. Running in-tree is what makes each side compile with its OWN compiler.
 */
const RUNNER = `
import { Effect, Schema } from 'effect'
import { compileCSS } from '@/infrastructure/css'
import { AppSchema } from '@/domain/models/app'
import { decodeAppConfigObject } from '@/application/use-cases/schema/decode-app-config'
import { loadSchemaFromTsFile } from '@/infrastructure/config/file-loader'

// Passed through the environment, not argv: \`bun -e\` shifts positional
// arguments in a way that silently made the OUTPUT path read as the config
// path — a confusing "cannot find module <out>.css" from the loader.
const spec = process.env.SOVRIUM_PARITY_SPEC
const app = await (async () => {
  if (spec === 'bare') return Schema.decodeUnknownSync(AppSchema)({ name: 'bare' })
  const decode = (parsed) => {
    const result = decodeAppConfigObject(parsed)
    if (!result.valid) throw new Error('config did not decode: ' + JSON.stringify(result.errors ?? result))
    return result.app
  }
  if (spec === 'embedded:dashboard') {
    // Resolved by trying BOTH shapes, because this program is injected into two
    // checkouts that need not agree: the console moved from an embedded YAML
    // read at runtime to \`src/admin/app.ts\` frozen into a generated preset
    // module, and a base checkout taken before that move only has the first.
    // Naming one of them would make the comparison unrunnable across the very
    // change it exists to measure.
    try {
      const { EMBEDDED_ADMIN_PRESET } = await import('@/infrastructure/assets/embedded-admin-preset.generated')
      return decode(EMBEDDED_ADMIN_PRESET)
    } catch {
      const legacy = await import('@/infrastructure/assets/embedded-static-assets')
      const raw = await legacy.readEmbeddedDashboardConfig()
      if (raw === undefined) throw new Error('embedded dashboard config unavailable')
      return decode(Bun.YAML.parse(raw))
    }
  }
  return decode(await loadSchemaFromTsFile(spec))
})()
const compiled = await Effect.runPromise(compileCSS(app))
await Bun.write(process.env.SOVRIUM_PARITY_OUT, compiled.css)
`

/**
 * Split compiled CSS into a set of rules on the `}` terminator.
 *
 * Compiled Tailwind is one enormous line, so a LINE diff reports "line 1
 * differs" and nothing else — true, useless, and enough to make a 115-byte
 * delta look unanalysable. Splitting on the rule terminator turns it into a
 * readable set difference, which is how the `.font-serif` finding surfaced.
 */
const splitRules = (css: string): ReadonlySet<string> =>
  new Set(css.split('}').map((rule) => rule.trim()))

/**
 * Compile one subject in one checkout.
 *
 * ─── WHY THE PRE-COMPILED FILE IS FORCED OFF ON BOTH SIDES ────────────────
 *
 * `compileCSS` serves the pre-compiled stylesheet verbatim in place of a
 * compile. The file lives at `defaultPrecompiledCssPath()` —
 * `<SOVRIUM_DATA_DIR>/output.css`, `.sovrium/output.css` by default — unless
 * `SOVRIUM_CSS_FILE` names another path, and it is read for a NON-scoped app
 * (never the `/_admin` console) in production, or in development once
 * `SOVRIUM_CSS_FILE` is set. The gate on its bytes is the stamp: the first
 * line `/*! sovrium-css <hash> *\/` must equal the app's own
 * `precompiledStampOf(app)` (engine fingerprint + `cssCompileKey(app)`) — the
 * generic no-app file passes only where that key equals the generic one.
 * Anything else is compiled around.
 *
 * That file is a DEV ARTIFACT: any earlier `sovrium start` / `sovrium build`
 * in a checkout leaves one behind, and the two sides cannot agree on whether
 * one exists. The base side is a fresh `git worktree` in a tmpdir, where
 * `.sovrium/` is gitignored and so never present; the HEAD side is the
 * developer's own checkout, where it very often is. The stamp does not close
 * this hole for a parity run: a file `sovrium build` left behind in the HEAD
 * checkout was built by HEAD's own engine for this very app, so it carries the
 * exact stamp the HEAD side would accept — and the harness would then compare
 * a real base compile against bytes from an earlier run of the same tree,
 * which is not a question about the compiler at all.
 *
 * The tell of that case is a pretty-printed HEAD side beside a minified base
 * side.
 *
 * Pointing `SOVRIUM_CSS_FILE` at a path inside the scratch dir that is never
 * written is what forces the file off: `loadPrecompiledCSS` resolves
 * `SOVRIUM_CSS_FILE` BEFORE `defaultPrecompiledCssPath()`, so the data-dir
 * file is never even looked at, and the absent override makes it return
 * `undefined` on BOTH sides — both always take the runtime compile, and the
 * stamp gate never runs. Two runtime compiles is the only comparison this
 * harness can make honestly.
 *
 * `NODE_ENV=production` is set on both sides too, and is load-bearing beyond
 * selecting the production cache path: `@tailwindcss/postcss` defaults its
 * `optimize` option to `process.env.NODE_ENV === 'production'` and minifies
 * through Lightning CSS when it is truthy. Sovrium passes no `optimize` and
 * contains no `minify` of its own, so this one variable decides whether the
 * output is minified — and a MINIFIED-vs-PRETTY difference between the two
 * sides therefore means they disagreed about the environment, never that the
 * compiler changed.
 */
/**
 * Compiling a full Tailwind theme from source touches the whole candidate
 * corpus (tens of thousands of utility candidates), and 5 minutes generously
 * bounds a cold run.
 */
const COMPILE_TIMEOUT_MS = 300_000

/** Routed through `CommandService` (SC2) rather than a raw `spawnSync`. */
const compileIn = (cwd: string, spec: string, outFile: string, absentCssFile: string) =>
  Effect.gen(function* () {
    const result = yield* runCommand(['bun', '-e', RUNNER], {
      cwd,
      timeout: COMPILE_TIMEOUT_MS,
      throwOnError: false,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        SOVRIUM_CSS_FILE: absentCssFile,
        SOVRIUM_PARITY_SPEC: spec,
        SOVRIUM_PARITY_OUT: outFile,
      },
    })
    if (result.exitCode !== 0) {
      return yield* new ParityError({
        message:
          `compiling \`${spec}\` in ${cwd} failed (exit ${result.exitCode}):\n` +
          `${result.stdout}${result.stderr}`,
      })
    }
  })

/**
 * The base worktree add checks out the whole tree (tens of thousands of files,
 * a few seconds with a warm filesystem cache). 2 minutes gives generous
 * headroom on a cold cache without masking a genuinely wedged `git` process.
 */
const WORKTREE_ADD_TIMEOUT_MS = 120_000
/**
 * A warm-cache install finishes in a few seconds (measured here at 3.6s); a
 * cold cache additionally downloads several native binaries (Lightning CSS,
 * `@tailwindcss/oxide`) that can take well over a minute on a slow
 * connection. 3 minutes bounds a wedged install without tripping on an
 * ordinary cold cache.
 */
const BUN_INSTALL_TIMEOUT_MS = 180_000
/** A plain metadata-only git operation; generous headroom over anything observed. */
const WORKTREE_REMOVE_TIMEOUT_MS = 30_000

/**
 * Acquire the base worktree as a SCOPED resource (SC1): checked out on
 * acquire, removed on release, so an interrupt or a later compile failure
 * still cleans it up — the same guarantee the original `try { … } finally`
 * gave, minus the possibility of a new failure path forgetting to call it.
 * The release step swallows its own failure (`Effect.catch`, v4's rename of
 * `catchAll`) rather than propagating one, matching the original's
 * `stdio: 'ignore'` — a failed best-effort cleanup must never mask the
 * comparison result that led to it.
 */
const acquireBaseWorktree = (baseRef: string, baseTree: string) =>
  Effect.acquireRelease(
    Effect.gen(function* () {
      console.log(`Checking out ${baseRef} into ${baseTree} …`)
      yield* runCommand(['git', 'worktree', 'add', '--detach', baseTree, baseRef], {
        cwd: REPO_ROOT,
        inherit: true,
        timeout: WORKTREE_ADD_TIMEOUT_MS,
      })
    }),
    () =>
      runCommand(['git', 'worktree', 'remove', '--force', baseTree], {
        cwd: REPO_ROOT,
        timeout: WORKTREE_REMOVE_TIMEOUT_MS,
      }).pipe(
        // E6: the tap runs BEFORE the swallow below — a tap placed after would
        // observe nothing, the failure already having been discarded.
        Effect.tapCause((cause) =>
          Effect.sync(() =>
            printStderr(`warning: failed to remove worktree ${baseTree}: ${String(cause)}`)
          )
        ),
        // effect-swallow: a failed BEST-EFFORT cleanup must never mask the
        // comparison result that led to it (matches the original's
        // `stdio: 'ignore'`, which discarded this same failure silently —
        // this is strictly an improvement, since it is now at least logged).
        Effect.catch(() => Effect.void)
      )
  )

/** The scratch directory is itself a scoped resource (SC1): a temp dir. */
const acquireScratchDir = () =>
  Effect.acquireRelease(
    Effect.sync(() => mkdtempSync(join(tmpdir(), 'sovrium-css-parity-'))),
    (dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true }))
  )

const runParity = (baseRef: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const scratch = yield* acquireScratchDir()
      const baseTree = join(scratch, 'base')
      // Never created, by design — see `compileIn`. Both sides are pointed at it so
      // neither can be served a stray `<dataDir>/output.css` from its own checkout:
      // the override is resolved before `defaultPrecompiledCssPath()` ever is.
      const absentCssFile = join(scratch, 'no-precompiled-css-here.css')
      yield* acquireBaseWorktree(baseRef, baseTree)

      console.log('Installing dependencies in the base checkout …')
      yield* runCommand(['bun', 'install', '--frozen-lockfile'], {
        cwd: baseTree,
        inherit: true,
        timeout: BUN_INSTALL_TIMEOUT_MS,
      })

      let mismatches = 0
      for (const { label, config, formerly } of SUBJECTS) {
        const spec = config ?? 'bare'
        const isFile = config !== null && !config.startsWith('embedded:')
        const baseSpec =
          isFile && formerly !== undefined && !existsSync(join(baseTree, config)) ? formerly : spec
        if (isFile) {
          // A config added or removed between the two commits is not a parity
          // failure, it is a different question. Say so rather than crashing.
          if (!existsSync(join(baseTree, baseSpec)) || !existsSync(join(REPO_ROOT, config))) {
            console.log(`  SKIP      ${label} — config absent on one side`)
            continue
          }
        }
        const baseOut = join(scratch, `${label.replace(/\W+/g, '-')}.base.css`)
        const headOut = join(scratch, `${label.replace(/\W+/g, '-')}.head.css`)
        yield* compileIn(baseTree, baseSpec, baseOut, absentCssFile)
        yield* compileIn(REPO_ROOT, spec, headOut, absentCssFile)

        const before = yield* Effect.tryPromise({
          try: () => Bun.file(baseOut).text(),
          catch: (cause) => new ParityError({ message: `failed to read ${baseOut}`, cause }),
        })
        const after = yield* Effect.tryPromise({
          try: () => Bun.file(headOut).text(),
          catch: (cause) => new ParityError({ message: `failed to read ${headOut}`, cause }),
        })
        if (before === after) {
          console.log(`  IDENTICAL ${label.padEnd(16)} ${after.length} bytes`)
          continue
        }
        mismatches++
        console.log(`  DIFFERS   ${label.padEnd(16)} ${before.length} -> ${after.length} bytes`)
        const baseRules = splitRules(before)
        const headRules = splitRules(after)
        const removed = [...baseRules].filter((r) => r !== '' && !headRules.has(r))
        const added = [...headRules].filter((r) => r !== '' && !baseRules.has(r))
        for (const rule of removed.slice(0, 10)) console.log(`      - ${rule.slice(0, 150)}`)
        for (const rule of added.slice(0, 10)) console.log(`      + ${rule.slice(0, 150)}`)
        if (removed.length > 10 || added.length > 10) {
          console.log(`      … ${removed.length} removed, ${added.length} added in total`)
        }
      }

      console.log(
        mismatches === 0
          ? `\nCompiled CSS is byte-identical to ${baseRef} for every subject.`
          : `\n${mismatches} subject(s) differ from ${baseRef}.`
      )
      return mismatches === 0 ? 0 : 1
    })
  )

const main = async (): Promise<number> => {
  const baseRef = process.argv[2]
  if (baseRef === undefined) {
    printStderr('usage: bun run scripts/harness/check-css-parity.ts <baseRef>')
    return 2
  }
  return Effect.runPromise(runParity(baseRef).pipe(Effect.provide(CommandServiceLive)))
}

if (import.meta.main) {
  process.exit(await main())
}
