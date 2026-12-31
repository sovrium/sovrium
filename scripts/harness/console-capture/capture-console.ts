/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Resumable full-page capture of the Design System console, and of the canvas
 * boards it is scored against.
 *
 * Entry points. `<audit-dir>` is wherever this run collects its captures — the
 * toolkit has no opinion on that and writes only where `--out` points. The
 * route list and the board map are the toolkit's OWN files and are the
 * defaults, so `--routes` below is shown for explicitness, not necessity:
 *
 *   bun run scripts/harness/console-capture/capture-console.ts --help
 *
 *   # (a) current-state — a signed-in console preview, served at the ROOT
 *   bun run scripts/harness/console-capture/capture-console.ts \
 *     --base http://localhost:5105 --sign-in \
 *     --routes scripts/harness/console-capture/design-system-routes.json \
 *     --out <audit-dir>/current-state --scheme both
 *
 *   # (a2) current-state — the same console MOUNTED on an ordinary app
 *   bun run scripts/harness/console-capture/capture-console.ts \
 *     --base http://[::1]:5281 --sign-in --mount-prefix /_admin --routes all \
 *     --out <audit-dir>/current-state --scheme both
 *
 *   # (b) target-state — the canvas boards, served locally, their own fonts proven
 *   bun run scripts/harness/console-capture/capture-console.ts \
 *     --boards <boards-dir> \
 *     --map scripts/harness/console-capture/board-map.json --require-board-fonts \
 *     --out <audit-dir>/target-state --scheme both
 *
 * ## The console is served at two paths, and the route file knows only one
 *
 * `src/admin` standalone serves it at the ROOT; every ordinary app auto-mounts
 * it under `/_admin`. `design-system-routes.json` therefore holds UNPREFIXED
 * routes and `--mount-prefix <path>` moves them — page routes only, never a
 * slug and never the API. That split is not a simplification; it is what the
 * server does. `mounted-app-routes.ts` registers `${basePath}` and
 * `${basePath}/*`, so `/api/**` stays the HOST's under any mount. On a mounted
 * preview: `POST /api/auth/sign-in/email` and both catalogue GETs answer 200
 * at the root and **404 under `/_admin`**, while `/_admin/design-system`
 * answers 200 and `/design-system` 404s. So the mounted console's login PAGE
 * being `/_admin/login` is beside the point — {@link signIn} posts to the API,
 * which never moves. See {@link Options.mountPrefix}.
 *
 * Leaving slugs unprefixed is what keeps `compare-captures.ts`, which pairs by
 * slug, able to score a mounted capture against boards and against root
 * captures.
 *
 * ## One route family is LIVE, and it is host-specific
 *
 * `/design-system/components/<id>` comes from the host app's own declared
 * `components[]`, read in `capture-routes.ts` beside the corpus builder it
 * feeds; only `--routes all` can reach that family at all.
 *
 * ## What this exists to get right
 *
 * Six mechanical traps. Five silently produce a capture that LOOKS fine and
 * scores as a design regression; the sixth produces no capture at all.
 *
 * 1. **The console shell is `h-screen overflow-hidden`** (the `console-shell`
 *    template, `src/admin/config/components/console-shell.ts`), so `fullPage` captures ONE viewport and nothing
 *    below it. Every capture therefore injects {@link UNLOCK_CSS} first. The
 *    unlock is deliberately narrow — `html, body, .h-screen,
 *    #admin-surface-content` — so the sticky chrome bar and the kit column keep
 *    their own behaviour; widening it to every `overflow-*` would repaint the
 *    three pinned regions mid-page and change what is being measured.
 * 2. **Dark is set, never derived.** `?scheme=` exists on exactly ONE page (an
 *    inline script on Foundations); the real mechanism is
 *    `localStorage.theme` read by the no-FOUC head script
 *    (`src/presentation/render/page/theme-color-scheme.ts`). An init script sets it
 *    before any page script runs, `emulateMedia` matches the system axis, and
 *    the `dark` class is ASSERTED after load rather than assumed.
 * 3. **Chromium cannot capture past ~16,384 device px.** A page over
 *    `--max-part-height` CSS px is therefore re-opened at DPR 1 and split into
 *    contiguous, non-overlapping parts (see {@link planParts}). The parts are
 *    cut with `fullPage: true` + `clip` in DOCUMENT coordinates, which tiles
 *    exactly whatever the height is — unlike the viewport-scroll method, whose
 *    last part cannot reach `(n-1) x part` when the height is not divisible.
 * 4. **The preview can die mid-run.** A full run takes minutes, so every folder
 *    is written as it completes and an existing folder is skipped unless
 *    `--force`. Re-entering after a kill resumes.
 * 5. **A board that fails to load its font falls back silently, and the capture looks valid.** The
 *    boards do not fetch a font from the network — they reference the console's OWN variable woff2
 *    files, so both sides rasterise the same outlines and a literal 100 % is reachable. A missing
 *    font file is therefore the most dangerous failure this script has: the page renders in a
 *    system fallback, and the score reads as a design difference. `--require-board-fonts`
 *    FORCE-LOADS both faces and fails the route when either does not reach `loaded` — see
 *    {@link REQUIRED_BOARD_FONTS}.
 *
 *    The font files sit FLAT beside the `*.dc.html` files, and that is a
 *    constraint rather than a preference: {@link serveBoards} answers 404 to
 *    any path containing a `/`, because a board is a flat file among its
 *    siblings and every path segment is therefore a traversal attempt. A font
 *    in a `fonts/` subdirectory would 404 — silently, into the fallback above.
 * 6. **A dev preview holds a stream open forever, so `networkidle` never fires.**
 *    `sovrium start --watch` mounts `/__sovrium_dev/reload`, an SSE stream that by
 *    construction never closes (`src/presentation/api/server/dev-reload-routes.ts`).
 *    Playwright's `networkidle` wants 500 ms with ZERO connections in flight, which
 *    that one response makes unreachable — so every route would time out at 60 s
 *    against a working preview. Note the endpoint is mounted whenever the dev
 *    affordance is on, NOT only under `--watch`, so no boot flag avoids it. The fix
 *    has two halves, and both are load-bearing — see {@link isIgnoredForSettle} and
 *    {@link waitForSettled}.
 *
 * Each folder gets a `capture.json` recording `{scheme, dpr, cssWidth,
 * viewportWidth, cssHeight, parts, maxPartHeight, files}` — `cssWidth`
 * MEASURED after the unlock, `viewportWidth` the value that was asked for. That
 * manifest is what lets `compare-captures.ts` name a `scale-mismatch` (one side
 * split to DPR 1, the other not) instead of silently comparing a 2880px-wide
 * image against a 1440px-wide one, and it is the ONLY source of truth for which
 * files belong to a scheme.
 *
 * `maxPartHeight` is in the manifest for the same reason `dpr` is: it is a
 * capture OPTION that decides what the PNGs contain, so the two sides of a pair
 * must agree on it, and a comparer that cannot read it can only report the
 * symptom (`part-count-mismatch`) and not the cause. Some slugs need a
 * non-default value — `code` and `code-editor` split 2/2 only at
 * `--dpr 1 --max-part-height 4000` — and carrying that per slug in
 * `board-map.json` is what makes "recapture everything with defaults" correct
 * without anyone having to remember the flags. See {@link CaptureOverrides}.
 *
 * ## What `structure-report.ts` borrows, and why it must
 *
 * The structural oracle opens the same two sides this script captures, and its
 * heights are only comparable to the ones in `capture.json` if it opens them
 * the SAME way. So {@link serveBoards} and {@link missingBoardFonts} are
 * exported from here, {@link trackRequests} / {@link waitForSettled} from
 * `page-settle.ts`, and {@link UNLOCK_CSS}, {@link signIn}, the context opener
 * and {@link measureDocument} from `browser-context.ts` — which the behaviour
 * capture opens its pages through too. Every one of them encodes a trap above;
 * a second copy would drift.
 *
 * @see scripts/harness/console-capture/compare-captures.ts
 * @see scripts/harness/console-capture/structure-report.ts
 * @see scripts/harness/console-capture/board-map.json
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { chromium, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { printJournal, printJournalWarning, printStderr } from '@/infrastructure/logging/cli-output'
import { parseClock } from '../../lib/dev-clock'
import { listDirSync } from '../../lib/drift/walk'
import {
  measureDocument,
  openCaptureContext,
  signIn,
  UNLOCK_CSS,
  type StorageState,
} from './browser-context'
import { fileNameFor } from './capture-file-names'
import { disagreeingSchemes } from './capture-freshness'
import {
  addTraffic,
  formatInvalidLine,
  formatTrafficLine,
  healthManifestFields,
  recordResponses,
  statusProblem,
  waitForLoadingCleared,
  type CaptureHealth,
} from './capture-health'
import {
  buildManifest,
  isFolderComplete,
  readManifestFile,
  writeManifest,
  type CaptureManifest,
  type PageMetrics,
} from './capture-manifest'
import {
  DEFAULT_DPR,
  DEFAULT_MAX_PART,
  defaultCapturePolicy,
  planParts,
  wasPinned,
} from './capture-policy'
import {
  buildAllRoutes,
  COMPONENT_USAGE_ENDPOINT,
  normalizeMountPrefix,
  withMountPrefix,
} from './capture-routes'
import {
  manifestExtras,
  parseRoutesDocument,
  resolveCaptureOptions,
  selectTargets,
  targetsFromBoardMap,
  targetsFromPairMap,
  type CaptureOverrides,
  type CaptureTarget,
} from './capture-targets'
import { withPairClock } from './console-pairs'
import { applyLanguage, enterState } from './console-state'
import {
  applyMasks,
  FRAME_CSS,
  frameBox,
  openOverlay,
  shotOfFrame,
  signInRoles,
  type FrameBox,
  type MaskRecord,
} from './frame-capture'
import { SETTLE_TIMEOUT_MS, trackRequests, waitForSettled } from './page-settle'
import { DEFAULT_DATASET, isPairMap, normalizeMaskList, TEMPLATE_HELP } from './template-mode'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Scheme = 'light' | 'dark'

interface Options {
  readonly base: string
  /**
   * Path the console is MOUNTED at, prepended to every page route. `''` = root.
   *
   * The console is served two ways and the harness has to reach both. The
   * standalone `src/admin` preview serves it at the root (`/design-system`);
   * every ordinary app auto-mounts it under `/_admin`
   * (`/_admin/design-system`). Before this flag the mounted side needed a
   * hand-made copy of `design-system-routes.json` with `/_admin` typed onto all
   * 98 `route` values and every `slug` left alone — a transcription nobody
   * should be doing by hand, and one that silently captures the wrong thing if
   * a single row is missed.
   *
   * ─── IT APPLIES TO PAGE ROUTES AND TO NOTHING ELSE ─────────────────────────
   *
   * Slugs never take it: `compare-captures.ts` pairs the two sides BY SLUG, so
   * a prefixed slug would make a mounted capture incomparable with the boards
   * it is scored against, and with every capture taken before this flag existed.
   * `/_admin/design-system` is captured into `design-system/`, and that is the
   * whole point.
   *
   * Neither does the catalogue request, nor the sign-in POST, and that is
   * not an omission. Only PAGE routes are mounted: `mounted-app-routes.ts`
   * registers `${mount.basePath}` and `${mount.basePath}/*` and nothing more,
   * while `/api/**` belongs to the HOST server and stays at the root under any
   * mount — which is why the console's own islands call the API at the root and
   * rewrite only their console-root hrefs (`mount-base-path.ts`). Concretely:
   * the mounted console's LOGIN PAGE is `/_admin/login`, but sign-in is a POST
   * to `/api/auth/sign-in/email` on both bases, and {@link signIn} posts to the
   * API rather than driving the page. Prefixing it would 404 the sign-in and
   * make every route below it a 404 too.
   */
  readonly mountPrefix: string
  readonly routes: string
  readonly out: string
  readonly schemes: readonly Scheme[]
  readonly signIn: boolean
  readonly envFile: string
  readonly email: string | undefined
  readonly password: string | undefined
  readonly force: boolean
  readonly only: readonly string[]
  readonly maxPartHeight: number
  readonly dpr: number
  readonly viewport: number
  readonly boards?: string
  readonly map: string
  readonly requireBoardFonts: boolean
  /** Turn a stale sibling scheme from a warning into a failure. */
  readonly requireFreshSchemes: boolean
  /** Only the capture options the command line actually wrote. */
  readonly explicitCapture: CaptureOverrides
  readonly timeout: number
  /** `--mask`, repeatable: selectors painted flat on every target, both sides. */
  readonly masks: readonly string[]
  /** `--clock`: the fixed "now" of both sides, normalised to UTC ISO. */
  readonly clock?: string
  /** Whether `--map` was WRITTEN — the live side reads a pair map only then. */
  readonly mapExplicit: boolean
  /** `--dataset`: live-side filter over the pairs' `dataset` (default `seeded`). */
  readonly dataset: string
  /** `--failures-out`: where the pairs that did not capture are written, as JSON. */
  readonly failuresOut?: string
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

const DEFAULT_BASE = 'http://localhost:5005'
const DEFAULT_ROUTES = 'scripts/harness/console-capture/design-system-routes.json'
const DEFAULT_MAP = 'scripts/harness/console-capture/board-map.json'
const DEFAULT_ENV = 'src/admin/.env.example'
const DEFAULT_VIEWPORT = 1440

/**
 * The product's two variable faces, Geist and Geist Mono
 * (a board drawn in another pair fails until repainted).
 *
 * These are the product's own font files, copied flat beside the boards
 * (`geist-var.woff2`, `geist-mono-var.woff2`). Adopting them is what
 * makes a literal pixel 100 % reachable — before the round the boards fetched
 * static IBM Plex from Google and the two sides rasterised different outlines,
 * which is the whole reason the G4 floor had to be a calibration rather than
 * 100 %.
 *
 * The names are the `font-family` as the `@font-face` rules declare them, and
 * they are matched exactly. A rename on the canvas side must be made here in
 * the same change — a family this list names and the boards do not is a route
 * that fails, which is the loud half; a family the boards declare and this list
 * does not is a face nobody checks, which is the silent half.
 */
export const REQUIRED_BOARD_FONTS: readonly string[] = ['Geist Variable', 'Geist Mono Variable']

// ---------------------------------------------------------------------------
// CLI parsing
// ---------------------------------------------------------------------------

const HELP = `capture-console — resumable full-page capture of the Design System console

  bun run scripts/harness/console-capture/capture-console.ts --out <dir> [options]

  --base <url>            console preview base URL (default ${DEFAULT_BASE})
  --mount-prefix <path>   path the console is mounted at, e.g. \`/_admin\` on any
                          ordinary app. Prepended to every PAGE route; never to
                          a slug (so folders stay comparable), and never to the
                          API — sign-in and the catalogues are host routes at the
                          root on both bases. Default: none (standalone preview)
  --routes <path|all>     route list, or \`all\` to derive from the live catalogues
                          (default ${DEFAULT_ROUTES}).
                          \`all\` is the only way to reach /design-system/components/<id>:
                          those are the HOST app's templates, so the set changes
                          with the base and is not in the file
  --out <dir>             REQUIRED — the current-state / target-state folder
  --scheme light|dark|both        default both
  --sign-in               POST the AUTH_ADMIN_* credentials before capturing
  --env <path>            credentials file (default ${DEFAULT_ENV})
  --email <addr>          override the admin email (a preview booted with
                          AUTH_ADMIN_EMAIL has a different admin from .env.example)
  --password <pw>         override the admin password
  --force                 recapture folders that are already complete
  --only <slug>           capture just this slug. Repeatable, and every occurrence
                          is honoured; --only=<slug> works too
  --max-part-height <px>  split above this height (default ${String(DEFAULT_MAX_PART)})
  --dpr <n>               device scale factor for unsplit pages (default ${String(DEFAULT_DPR)})
  --viewport <px>         viewport width (default ${String(DEFAULT_VIEWPORT)})
  --timeout <ms>          per-route navigation timeout (default 60000). The
                          post-load settle has its own fixed ${String(SETTLE_TIMEOUT_MS)}ms ceiling.

  boards mode (target-state):
  --boards <dir>          serve this directory of *.dc.html and capture the boards
  --map <path>            board -> slug map (default ${DEFAULT_MAP})
  --require-fresh-schemes FAIL when a folder keeps a scheme this run did not
                          refresh. \`--scheme light\` leaves the nine dark
                          folders exactly as the last dark run wrote them, and
                          the summary still reads complete — use this on a
                          verdict-grade run.
  --require-board-fonts   force-load the board's two variable faces and FAIL the
                          route if either does not reach \`loaded\` (a 404 font
                          falls back to a system face silently)
  --failures-out <file>   write the targets that did not capture, as a JSON list
                          of \`slug (scheme): reason\`, so a caller can go on

${TEMPLATE_HELP}`

/**
 * Read a flag's value in either spelling: `--name value` or `--name=value`. The
 * `=` form once parsed to nothing, so `--only=button` captured the whole corpus.
 */
const flagValue = (argv: readonly string[], name: string): string | undefined => {
  const equals = argv.find((a) => a.startsWith(`${name}=`))
  if (equals !== undefined) return equals.slice(name.length + 1)
  const i = argv.indexOf(name)
  return i >= 0 ? argv[i + 1] : undefined
}

/** Every value of a repeatable flag, in the order given, in either spelling. */
const allValues = (argv: readonly string[], name: string): readonly string[] =>
  argv.flatMap((a, i) => {
    if (a.startsWith(`${name}=`)) return [a.slice(name.length + 1)]
    return a === name && argv[i + 1] !== undefined && !argv[i + 1]?.startsWith('--')
      ? [argv[i + 1] as string]
      : []
  })

/** Whether a flag was written at all, in either spelling. */
const flagPresent = (argv: readonly string[], name: string): boolean =>
  argv.some((a) => a === name || a.startsWith(`${name}=`))

/**
 * The values of a repeatable filter flag, refusing to be silently empty.
 *
 * This is the whole lesson of the `--only` defect, and it is worth stating as a
 * rule rather than a patch. A filter that cannot be parsed must FAIL, never
 * widen: the two outcomes of "narrow this run to one page" are one page or an
 * error, and "all ninety-eight pages" is neither. The old code returned `[]` for
 * `--only=button`, `[]` is indistinguishable from "no filter requested", and the
 * caller's `only.length === 0 ? all : filter` then did the opposite of what was
 * asked — for several minutes, with no line of output saying so.
 */
const filterValues = (argv: readonly string[], name: string): readonly string[] => {
  const values = allValues(argv, name)
  if (values.length === 0 && flagPresent(argv, name))
    throw new Error(
      `${name} was given but no value could be read from it. Write \`${name} <value>\` or ` +
        `\`${name}=<value>\`, repeating the flag for each value. Refusing to continue, because ` +
        'an unparsed filter would capture EVERYTHING rather than nothing.'
    )
  return values
}

export const parseArgs = (argv: readonly string[]): Options => {
  const schemeRaw = flagValue(argv, '--scheme') ?? 'both'
  if (!['light', 'dark', 'both'].includes(schemeRaw))
    throw new Error(`--scheme must be light, dark or both, got \`${schemeRaw}\``)
  const out = flagValue(argv, '--out')
  if (out === undefined) throw new Error('--out <dir> is required')
  // A retired flag FAILS rather than being ignored. `--fonts-online` asserts a
  // response from fonts.gstatic.com, and no page makes that request, so it could
  // only fail every route — and silently
  // accepting it would leave a scripted invocation running with NO font guard
  // at all, which is the worse of the two.
  if (flagPresent(argv, '--fonts-online'))
    throw new Error(
      '--fonts-online is retired: the boards load their own variable woff2 ' +
        'and no font is fetched from fonts.gstatic.com. Use --require-board-fonts, ' +
        'which force-loads the two faces and fails when either is missing.'
    )
  const num = (name: string, fallback: number): number => {
    const raw = flagValue(argv, name)
    if (raw === undefined) return fallback
    const n = Number(raw)
    if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number`)
    return n
  }
  const boards = flagValue(argv, '--boards')
  const mountPrefix = normalizeMountPrefix(flagValue(argv, '--mount-prefix'))
  const clock = flagValue(argv, '--clock')
  // Refused rather than ignored. In boards mode the paths are FILE names served
  // by `serveBoards`, which 404s any path containing a `/` (trap 5) — so a
  // prefix there would fail every board into a silent system-font fallback,
  // and the round would read as having changed nothing. There is no mount on
  // that side to move onto.
  if (mountPrefix !== '' && boards !== undefined)
    throw new Error('--mount-prefix is a console-mode flag: boards are served from a local dir')
  return {
    base: flagValue(argv, '--base') ?? DEFAULT_BASE,
    mountPrefix,
    routes: flagValue(argv, '--routes') ?? DEFAULT_ROUTES,
    out,
    schemes: schemeRaw === 'both' ? ['light', 'dark'] : [schemeRaw as Scheme],
    signIn: argv.includes('--sign-in'),
    envFile: flagValue(argv, '--env') ?? DEFAULT_ENV,
    email: flagValue(argv, '--email'),
    password: flagValue(argv, '--password'),
    force: argv.includes('--force'),
    only: filterValues(argv, '--only'),
    maxPartHeight: num('--max-part-height', DEFAULT_MAX_PART),
    dpr: num('--dpr', DEFAULT_DPR),
    viewport: num('--viewport', DEFAULT_VIEWPORT),
    ...(boards === undefined ? {} : { boards }),
    map: flagValue(argv, '--map') ?? DEFAULT_MAP,
    requireBoardFonts: argv.includes('--require-board-fonts'),
    requireFreshSchemes: argv.includes('--require-fresh-schemes'),
    // Presence, not value: a `--dpr 2` left at the default is indistinguishable
    // from an absent flag by value alone, and would silently overrule every
    // per-slug entry in the board map.
    explicitCapture: {
      ...(flagPresent(argv, '--dpr') ? { dpr: num('--dpr', DEFAULT_DPR) } : {}),
      ...(flagPresent(argv, '--max-part-height')
        ? { maxPartHeight: num('--max-part-height', DEFAULT_MAX_PART) }
        : {}),
    },
    timeout: num('--timeout', 60_000),
    masks: normalizeMaskList(filterValues(argv, '--mask')),
    ...(clock === undefined ? {} : { clock: parseClock(clock).toISOString() }),
    mapExplicit: flagPresent(argv, '--map'),
    dataset: flagValue(argv, '--dataset') ?? DEFAULT_DATASET,
    ...(flagPresent(argv, '--failures-out')
      ? { failuresOut: flagValue(argv, '--failures-out') }
      : {}),
  }
}

// ---------------------------------------------------------------------------
// Browser plumbing
// ---------------------------------------------------------------------------

/** The content type a board asset is served with, chosen by extension. */
export const contentTypeFor = (name: string): string => {
  if (name.endsWith('.woff2')) return 'font/woff2'
  if (name.endsWith('.css')) return 'text/css; charset=utf-8'
  if (name.endsWith('.js')) return 'text/javascript; charset=utf-8'
  return 'text/html; charset=utf-8'
}

/**
 * Serve a directory of board files so the boards load over http, not file://.
 *
 * The served set is contained to the directory ITSELF — any path segment is
 * refused as a traversal attempt. That is why the round-33 font files sit flat
 * beside the `*.dc.html` files rather than in a `fonts/` subdirectory: a font in
 * a subdirectory would 404 here, and a 404 font falls back to a system face
 * silently (trap 5). Keep them flat, or lift this restriction deliberately.
 *
 * The content type is chosen by extension rather than fixed at `text/html`.
 * Serving a woff2 as HTML happens to work in Chromium, which sniffs the woff2
 * magic — but it is a coincidence to rely on, and a mis-typed font is exactly
 * the silent fallback this file spends a whole trap preventing.
 *
 * ## A missing asset is a 404, not a thrown request
 *
 * `new Response(Bun.file(path))` for a path that does not exist does not fail
 * when it is constructed — it fails when the body is STREAMED, as an ENOENT
 * inside the server, and Bun then exits the process non-zero. Every board
 * references `./support.js`, and that file exists only inside the
 * artifact runtime, so a corpus run printed `107 captured, 0 failed` and exited
 * 1 anyway. An exit code that is non-zero on a clean run is not a gate, and it
 * cost more than it looks.
 *
 * So existence is checked before the body is handed over, and an absent asset
 * gets an honest 404 — which is exactly what a browser does with a missing
 * `<script src>` anyway. Each distinct path is journalled ONCE: the boards
 * request `support.js` on all 107 of them, and a line per request would bury
 * the run while a silent 404 would hide a genuinely missing font.
 */
export const serveBoards = (
  dir: string
): { readonly origin: string; readonly stop: () => void } => {
  const root = resolve(dir)
  const reported = new Set<string>()
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (req) => {
      const name = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '')
      if (name === '' || name.includes('/') || name.includes('..'))
        return new Response('not found', { status: 404 })
      const file = Bun.file(join(root, name))
      // Checked first: a `Response` of a missing `Bun.file` throws while
      // streaming, inside the server, and takes the process's exit code.
      if (!(await file.exists())) {
        if (!reported.has(name)) {
          reported.add(name)
          printJournal('capture', `Board asset ${name} is absent from ${dir} — answering 404`)
        }
        return new Response('not found', { status: 404 })
      }
      return new Response(file, { headers: { 'content-type': contentTypeFor(name) } })
    },
  })
  return { origin: `http://127.0.0.1:${String(server.port)}`, stop: () => server.stop(true) }
}

/**
 * Force-load the board fonts and name the ones that did not arrive.
 *
 * FORCE-loaded rather than observed, and that distinction is the whole
 * reliability of the check. A `@font-face` the page never uses stays at status
 * `unloaded` forever, so a passive scan of `document.fonts` cannot tell an
 * absent file from an unused declaration — while `document.fonts.load()` asks
 * for the face by name and settles either way. A 404 then surfaces as a
 * rejection or as a face at status `error`; both are caught.
 *
 * An empty match list means the `@font-face` rule itself is gone, not its file.
 */
export const missingBoardFonts = async (page: Page): Promise<readonly string[]> =>
  page.evaluate(async (families: readonly string[]) => {
    const missing: string[] = []
    for (const family of families) {
      try {
        const faces = await document.fonts.load(`16px "${family}"`)
        if (faces.length === 0 || faces.some((f) => f.status !== 'loaded')) missing.push(family)
      } catch {
        missing.push(family)
      }
    }
    return missing
  }, REQUIRED_BOARD_FONTS)

/** This run's context: `--viewport` wide unless a frame pair sets both axes. */
const newContext = (
  browser: Browser,
  options: Options,
  scheme: Scheme,
  dpr: number,
  storageState?: StorageState,
  viewportSize?: { readonly width: number; readonly height: number },
  clock = options.clock
): Promise<BrowserContext> =>
  openCaptureContext(browser, {
    viewport: viewportSize ?? { width: options.viewport, height: 900 },
    dpr,
    scheme,
    ...(storageState === undefined ? {} : { storageState }),
    ...(clock === undefined ? {} : { clock }),
  })

/**
 * Navigate, settle, unlock the shell, and measure the document in CSS px.
 *
 * `css` is {@link UNLOCK_CSS} everywhere except the LIVE side of a template
 * frame, which takes {@link FRAME_CSS}: that shot is a fixed viewport the app
 * shell must fill, and unlocking the shell would collapse it to its content.
 */
const prepare = async (
  page: Page,
  url: string,
  scheme: Scheme,
  options: Options,
  label: string,
  css: string = UNLOCK_CSS,
  expectStatus?: number
): Promise<PageMetrics> => {
  const tracker = trackRequests(page)
  try {
    // `load`, not `networkidle` (trap 6): it covers the document's subresources
    // and never waits on the dev stream; the settle below covers what JS fetches.
    const response = await page.goto(url, { waitUntil: 'load', timeout: options.timeout })
    // A NAVIGATION that arrives is not a page that loaded. `goto` rejects only
    // on a network-level failure, so a 404 or a 500 resolves happily and the
    // capture screenshots the error document — which is how a run reported
    // `2 captured, 0 failed` while the server was answering 500 to every
    // request for a board. The status is the only thing that tells them apart.
    // A pair may EXPECT a non-2xx (a designed 404 page) and is then held to it.
    const problem = response === null ? undefined : statusProblem(response.status(), expectStatus)
    if (problem !== undefined)
      throw new Error(
        `${url} ${problem} — the capture would be a picture of an ` +
          'error page, which scores as a design difference rather than as the failure it is'
      )
    await waitForSettled(tracker, label)
  } finally {
    tracker.dispose()
  }
  await page.emulateMedia({ colorScheme: scheme })
  await page.addStyleTag({ content: css })
  // The class is ASSERTED rather than assumed: a board ships its scheme baked
  // into the markup, while a console page derives it from localStorage, and a
  // capture that quietly got the wrong one is indistinguishable from a design
  // regression in the score.
  const isDark = await page.evaluate(() => document.documentElement.classList.contains('dark'))
  if (scheme === 'dark' && !isDark)
    await page.evaluate(() => document.documentElement.classList.add('dark'))
  if (scheme === 'light' && isDark)
    await page.evaluate(() => document.documentElement.classList.remove('dark'))
  // Awaited unconditionally, guard or no guard: it is what makes the shot come
  // after the webfonts rather than during them.
  await page.evaluate(() => document.fonts.ready)
  if (options.requireBoardFonts) {
    const missing = await missingBoardFonts(page)
    if (missing.length > 0)
      throw new Error(
        `${missing.join(' and ')} did not load — the board rendered in a system fallback, so ` +
          'this capture would be wrong rather than merely different, AND would come out ' +
          'byte-identical to the pre-font-round capture. Check that the woff2 files sit FLAT ' +
          'beside the *.dc.html files (a subdirectory 404s here) and that the @font-face ' +
          'families still match REQUIRED_BOARD_FONTS.'
      )
  }
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  )
  // Both axes are read AFTER the unlock and the reflow, so this is the document
  // the screenshot is about to be taken of — not the one that was requested.
  // `scrollWidth` is CSS px whatever the device scale factor is, so the number
  // is comparable across a DPR-2 page and the DPR-1 split of its twin.
  return measureDocument(page)
}

// ---------------------------------------------------------------------------
// Capture
// ---------------------------------------------------------------------------

interface CaptureRun {
  readonly browser: Browser
  readonly options: Options
  readonly origin: string
  readonly storageState?: StorageState
}

/** Capture one slug in one scheme, writing every PNG and returning its manifest. */
const captureOne = async (
  run: CaptureRun,
  target: CaptureTarget,
  scheme: Scheme,
  dir: string
): Promise<CaptureManifest> => {
  const { options } = run
  const path = scheme === 'dark' && target.darkPath !== undefined ? target.darkPath : target.path
  // The ONE place the mount is applied. `target.slug` is untouched above, so a
  // mounted folder pairs with an unmounted one by slug (see Options.mountPrefix),
  // and `options.mountPrefix` is `''` in boards mode by construction.
  const url = `${run.origin}${withMountPrefix(path, options.mountPrefix)}`
  // Resolved ONCE per target, before the first shot: the fall-back-to-DPR-1
  // retry below must re-use the same ceiling, or a page could split at one
  // height on its first pass and another on its second.
  // Reads `target.capture` whichever map produced the target: `routes.json` in
  // console mode, `board-map.json` in boards mode. One resolution, one order.
  const { dpr: targetDpr, maxPartHeight } = resolveCaptureOptions({
    defaults: { dpr: options.dpr, maxPartHeight: options.maxPartHeight },
    perSlug: target.capture,
    explicit: options.explicitCapture,
  })

  const label = `${target.slug} (${scheme})`
  const masks = normalizeMaskList(options.masks, target.mask)
  const frame = scheme === 'dark' ? target.darkFrame : target.frame
  if (frame !== undefined) {
    const shot = await shootFrameTarget({
      run,
      target,
      scheme,
      url,
      label,
      dpr: targetDpr,
      frame,
      masks,
    })
    const name = fileNameFor(scheme)
    writeFileSync(join(dir, name), shot.buffer)
    return {
      ...buildManifest({
        scheme,
        metrics: shot.metrics,
        files: [name],
        parts: 0,
        dpr: targetDpr,
        maxPartHeight,
        viewportWidth: shot.viewportWidth,
      }),
      ...manifestExtras(
        withPairClock(options, target),
        shot.maskRecords,
        options.boards === undefined ? undefined : frame,
        target.crop === undefined || shot.cropBox === undefined
          ? undefined
          : { ...target.crop, box: shot.cropBox }
      ),
      ...healthManifestFields(shot.health),
    }
  }
  // The masks and the traffic of the shot that produced the files — the DPR-1
  // re-shoot repaints the one and re-counts the other.
  let maskRecords: readonly MaskRecord[] = []
  let health: CaptureHealth = { requests: 0, rateLimited: 0, rateLimitedPaths: [], loading: {} }
  const expectStatus = options.boards === undefined ? target.expectStatus : undefined

  const shoot = async (
    dpr: number
  ): Promise<{ metrics: PageMetrics; files: string[]; parts: number }> => {
    const context = await newContext(run.browser, options, scheme, dpr, run.storageState)
    try {
      const page = await context.newPage()
      const responses = recordResponses(page)
      const metrics = await prepare(page, url, scheme, options, label, UNLOCK_CSS, expectStatus)
      if (target.open !== undefined && options.boards === undefined)
        await openLiveOverlay(page, target.open, label)
      maskRecords = await applyMasks(page, masks)
      health = { ...responses.health(), loading: {} }
      const parts = planParts(metrics.height, maxPartHeight)
      if (parts.length === 0) {
        const name = fileNameFor(scheme)
        // A `fullPage` shot of a document that floored at the viewport carries
        // the empty remainder with it, so the PNG would be taller than the page
        // and the height delta would be the window. Clip to the content when
        // that has happened, and take the whole page when it has not — a clip
        // on every shot would be a second code path for the ordinary case.
        const shot = metrics.viewportFloored
          ? await page.screenshot({
              fullPage: true,
              clip: {
                x: 0,
                y: 0,
                width: Math.max(options.viewport, Math.ceil(metrics.width)),
                height: Math.ceil(metrics.height),
              },
            })
          : await page.screenshot({ fullPage: true })
        writeFileSync(join(dir, name), shot)
        return { metrics, files: [name], parts: 0 }
      }
      if (dpr !== 1) return { metrics, files: [], parts: parts.length }
      const files: string[] = []
      // The clip width is the MEASURED width, not the requested viewport. They
      // are the same on a healthy page; when they are not, clipping to the
      // request would silently crop the overflow away and leave the manifest
      // describing content the PNG does not contain. A too-wide PNG is a
      // visible defect; a cropped one is an invisible wrong answer.
      const clipWidth = Math.max(options.viewport, Math.ceil(metrics.width))
      for (const part of parts) {
        const name = fileNameFor(scheme, part.index)
        const buffer = await page.screenshot({
          fullPage: true,
          clip: { x: 0, y: part.y, width: clipWidth, height: part.height },
        })
        writeFileSync(join(dir, name), buffer)
        files.push(name)
      }
      return { metrics, files, parts: parts.length }
    } finally {
      await context.close()
    }
  }

  // First pass at the configured DPR. A page over the limit comes back with no
  // files and is re-shot at DPR 1, where the split is legal — one extra load,
  // paid only by the handful of pages that are genuinely too tall.
  const first = await shoot(targetDpr)
  const { metrics, files, parts } = first.files.length > 0 ? first : await shoot(1)
  if (files.length === 0) throw new Error(`produced no files for ${target.slug} (${scheme})`)
  return {
    ...buildManifest({
      scheme,
      metrics,
      files,
      parts,
      dpr: parts === 0 ? targetDpr : 1,
      maxPartHeight,
      viewportWidth: options.viewport,
    }),
    ...manifestExtras(options, maskRecords, undefined),
    ...healthManifestFields(health),
  }
}

/** Click a live pair's `open` selector with the request settle attached first. */
const openLiveOverlay = async (page: Page, selector: string, label: string): Promise<void> => {
  const tracker = trackRequests(page)
  try {
    await openOverlay(page, selector, () => waitForSettled(tracker, `${label} after open`))
  } finally {
    tracker.dispose()
  }
}

/**
 * Shoot ONE template frame, on whichever side this run is.
 *
 * Board side: the board page is prepared exactly as a console board is, then
 * the `frame`-th `.f` is shot at its padding box (see `frameBox`). Live side:
 * the route opens at the pair's own viewport, both axes, with
 * {@link FRAME_CSS} instead of the unlock, and is shot `fullPage: false` — the
 * viewport IS the frame; a console pair's language and walk (`console-state.ts`)
 * apply there only, the language restored after. Masks are painted last, both sides.
 */
const shootFrameTarget = async (input: {
  readonly run: CaptureRun
  readonly target: CaptureTarget
  readonly scheme: Scheme
  readonly url: string
  readonly label: string
  readonly dpr: number
  readonly frame: number
  readonly masks: readonly string[]
}): Promise<{
  readonly buffer: Buffer
  readonly metrics: PageMetrics
  readonly viewportWidth: number
  readonly maskRecords: readonly MaskRecord[]
  readonly health: CaptureHealth
  readonly cropBox?: FrameBox
}> => {
  const { run, target, scheme, url, label, dpr, frame, masks } = input
  const { options } = run
  const live = options.boards === undefined
  if (live && target.viewportSize === undefined)
    throw new Error(`${label}: a live frame capture needs the pair's \`viewport\``)
  const viewportSize = live ? target.viewportSize : undefined
  const { clock } = withPairClock(options, target)
  const context = await newContext(
    run.browser,
    options,
    scheme,
    dpr,
    run.storageState,
    viewportSize,
    clock
  )
  let restore: (() => Promise<void>) | undefined
  try {
    const page = await context.newPage()
    if (live) restore = await applyLanguage(page, run.origin, target.console)
    const responses = recordResponses(page)
    await prepare(
      page,
      url,
      scheme,
      options,
      label,
      live ? FRAME_CSS : UNLOCK_CSS,
      live ? target.expectStatus : undefined
    )
    if (live && target.open !== undefined) await openLiveOverlay(page, target.open, label)
    if (live) await enterState(page, run.origin, target.console)
    // Live side only: a board is a drawing, and may draw a loading state on purpose.
    const loading = live ? await waitForLoadingCleared(page) : {}
    const maskRecords = await applyMasks(
      page,
      masks,
      live ? undefined : await frameBox(page, frame)
    )
    const health = { ...responses.health(), loading }
    const shot = await shotOfFrame(page, {
      viewportSize,
      frame,
      ...(target.crop === undefined ? {} : { crop: target.crop }),
    })
    return { ...shot, maskRecords, health }
  } finally {
    await restore?.()
    await context.close()
  }
}

// ---------------------------------------------------------------------------
// Target resolution
// ---------------------------------------------------------------------------

const resolveTargets = async (
  options: Options,
  context: BrowserContext | undefined
): Promise<readonly CaptureTarget[]> => {
  if (options.boards !== undefined) {
    const raw = JSON.parse(readFileSync(options.map, 'utf8')) as unknown
    const present = new Set(
      listDirSync({ root: resolve(options.boards) }).map((abs) => basename(abs))
    )
    const pairs = isPairMap(raw)
    const targets = pairs ? targetsFromPairMap(raw, 'board') : targetsFromBoardMap(raw)
    // A pair names BOTH its boards up front, so both are checked; the console map
    // keeps its original rule (the light board decides), dark reported at capture.
    const files = (t: CaptureTarget): readonly string[] =>
      (pairs ? [t.path, t.darkPath] : [t.path]).flatMap((p) =>
        p === undefined ? [] : [p.slice(1)]
      )
    const missing = targets.filter((t) => files(t).some((f) => !present.has(f)))
    if (missing.length > 0)
      printStderr(
        `⚠ ${String(missing.length)} mapped board file(s) are absent from ${options.boards}: ` +
          missing.flatMap((t) => files(t).filter((f) => !present.has(f))).join(', ')
      )
    return targets.filter((t) => files(t).every((f) => present.has(f)))
  }
  // The live side of a TEMPLATE run. Read only when `--map` is written, so a
  // console run — which never passes it on the live side — keeps its route list.
  if (options.mapExplicit) {
    const raw = JSON.parse(readFileSync(options.map, 'utf8')) as unknown
    if (isPairMap(raw)) return targetsFromPairMap(raw, 'live', options.dataset)
  }
  if (options.routes !== 'all')
    return parseRoutesDocument(JSON.parse(readFileSync(options.routes, 'utf8')) as unknown)
  if (!context) throw new Error('`--routes all` needs a browser context to read the catalogue')
  // The request goes to the ROOT, never through `--mount-prefix`: the API is the
  // host's under any mount (see Options.mountPrefix).
  const readNames = async (endpoint: string, key: string): Promise<readonly string[]> => {
    const response = await context.request.get(`${options.base}${endpoint}`)
    if (!response.ok())
      throw new Error(
        `${endpoint} answered ${String(response.status())} — the catalogue is ` +
          'admin-gated, so `--routes all` needs --sign-in'
      )
    const body = (await response.json()) as { items?: readonly Record<string, unknown>[] }
    return (body.items ?? []).flatMap((i) => (typeof i[key] === 'string' && i[key] ? [i[key]] : []))
  }
  // The host app's own declared templates. An EMPTY list is a legitimate
  // answer — an app declaring no reusable component has an empty index page and
  // no detail routes — so it is not an error. The endpoint answering non-2xx
  // still is, and `readNames` throws on that.
  const components = await readNames(`${COMPONENT_USAGE_ENDPOINT}?subject=component`, 'name')
  return buildAllRoutes(components)
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

const label = (slug: string, scheme: Scheme): string => `${slug} (${scheme})`

const main = async (argv: readonly string[]): Promise<number> => {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(HELP)
    return 0
  }
  const options = parseArgs(argv)
  const boardServer = options.boards === undefined ? undefined : serveBoards(options.boards)
  const origin = boardServer?.origin ?? options.base
  const browser = await chromium.launch()
  const failures: string[] = []
  const staleFolders: string[] = []
  try {
    let storageState: StorageState | undefined
    let probe: BrowserContext | undefined
    if (options.signIn || options.routes === 'all') {
      probe = await newContext(browser, options, 'light', 1)
      if (options.signIn) {
        await signIn(probe, options)
        storageState = await probe.storageState()
        console.log(`✓ signed in → ${options.base}`)
      }
    }
    const all = await resolveTargets(options, probe)
    await probe?.close()
    const targets = selectTargets(all, options.only)
    if (targets.length === 0) throw new Error('no targets selected')
    const roleStates =
      options.boards === undefined
        ? await signInRoles({
            targets,
            ...options,
            openContext: () => newContext(browser, options, 'light', 1),
            signIn,
          })
        : new Map()
    console.log(
      `Capturing ${String(targets.length)} target(s) x ${options.schemes.join('+')} → ${options.out}`
    )
    mkdirSync(options.out, { recursive: true })

    let done = 0
    let skipped = 0
    let traffic = addTraffic(undefined, undefined)
    for (const target of targets) {
      const dir = join(options.out, target.slug)
      mkdirSync(dir, { recursive: true })
      const notes: string[] = []
      for (const scheme of options.schemes) {
        if (target.schemes !== undefined && !target.schemes.includes(scheme)) {
          notes.push(`${scheme} not in this pair`)
          continue
        }
        if (!options.force && isFolderComplete(dir, scheme)) {
          notes.push(`${scheme} skipped`)
          skipped += 1
          continue
        }
        if (scheme === 'dark' && options.boards !== undefined && target.darkPath === undefined) {
          notes.push('dark has no board')
          continue
        }
        try {
          const state =
            target.signInRole === undefined ? storageState : roleStates.get(target.signInRole)
          const manifest = await captureOne(
            { browser, options, origin, ...(state ? { storageState: state } : {}) },
            target,
            scheme,
            dir
          )
          writeManifest(dir, manifest)
          traffic = addTraffic(traffic, manifest.requests)
          if (manifest.invalid !== undefined) {
            printStderr(formatInvalidLine(label(target.slug, scheme), manifest.invalid))
            notes.push(`${scheme} INVALID`)
            failures.push(`${target.slug} (${scheme}): INVALID — ${manifest.invalid}`)
            continue
          }
          // What a capture CAN say about a pin: whether the band changed this
          // side's outcome at all. It cannot reach the verdict `compare-captures`
          // reaches — that needs BOTH heights, and a capture run holds one side —
          // so this reports the half it knows and names where the other lives.
          // Seeing it on both sides' runs is the pair result, arrived at twice.
          if (wasPinned(manifest)) {
            const fallback = defaultCapturePolicy(manifest.cssHeight)
            if (fallback.dpr === manifest.dpr && fallback.parts === manifest.parts)
              printJournal(
                'capture',
                `pin for ${target.slug} (${scheme}) changed nothing on this side — the default ` +
                  `policy also gives ${String(manifest.parts)} part(s) @${String(manifest.dpr)}x. ` +
                  'Whether the PAIR still needs it is a verdict compare-captures reaches.'
              )
          }
          notes.push(
            `${scheme} ${String(manifest.cssHeight)}px @${String(manifest.dpr)}x` +
              (manifest.parts > 0 ? ` in ${String(manifest.parts)} parts` : '')
          )
          done += 1
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          notes.push(`${scheme} FAILED`)
          failures.push(`${target.slug} (${scheme}): ${message}`)
        }
      }
      // Read AFTER the folder's schemes are done: checked at write time, a
      // `--scheme both` run warned about the sibling it was about to rewrite.
      const disagreement = disagreeingSchemes(readManifestFile(join(dir, 'capture.json')))
      if (disagreement !== undefined) {
        staleFolders.push(`${target.slug} (${disagreement.schemes[0]})`)
        printJournalWarning(
          'capture',
          `${target.slug} holds two schemes from different runs: ` +
            `${disagreement.reasons.join('; ')}. Recapture with \`--scheme both\`, or score it ` +
            'knowing one half is from another run.'
        )
      }
      console.log(`  ${target.slug} — ${notes.join(', ')}`)
    }
    console.log(
      `\n${String(done)} captured, ${String(skipped)} skipped, ${String(failures.length)} failed` +
        (staleFolders.length === 0
          ? ''
          : `, ${String(staleFolders.length)} folder(s) carry a stale sibling scheme`)
    )
    console.log(formatTrafficLine(traffic))
    // Named, not merely counted: a bare number is a line nobody acts on.
    if (staleFolders.length > 0)
      printJournalWarning(
        'capture',
        [
          `${String(staleFolders.length)} folder(s) carry a scheme this run did not refresh:`,
          ...staleFolders,
        ].join('\n')
      )
    if (options.failuresOut !== undefined)
      writeFileSync(options.failuresOut, `${JSON.stringify(failures, null, 2)}\n`)
    if (failures.length > 0) {
      printStderr(`Error: ${String(failures.length)} route(s) did not capture:`)
      for (const f of failures) printStderr(`  ${f}`)
    }
  } finally {
    await browser.close()
    boardServer?.stop()
  }
  if (options.requireFreshSchemes && staleFolders.length > 0) {
    printStderr(
      `Error: ${String(staleFolders.length)} folder(s) carry a stale sibling scheme and ` +
        '--require-fresh-schemes was given'
    )
    return 1
  }
  return failures.length > 0 ? 1 : 0
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2)).catch((error: unknown) => {
    printStderr(`Error: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  })
}
