/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Security ESLint config — the in-repo half of the GitHub code-scanning loop.
 *
 * Every rule here exists because CodeQL raised a real alert against this
 * repository, and each one closes the CLASS rather than the instance. The
 * instances are fixed in `src/`; these rules are what stops the next one.
 *
 * WHY THESE ARE CUSTOM `sovrium/*` RULES AND NOT `no-restricted-syntax`
 * ---------------------------------------------------------------------
 * Do not "simplify" any of these into a selector. `no-restricted-syntax` is
 * declared SIX times across `eslint/` and flat config is last-write-wins per
 * file, so its effective value depends on which config matched last:
 *
 *   eslint/typescript.config.ts      error  (array-mutation selectors)
 *   eslint/react.config.ts           warn   — REPLACES the above for every .tsx
 *   eslint/ui-components.config.ts   warn   — replaces it again
 *   eslint/infrastructure.config.ts  warn   (use-case organisation hint)
 *   eslint/scripts.config.ts         OFF    for scripts/**
 *   eslint/testing.config.ts         OFF    for tests and specs
 *
 * A selector added anywhere would therefore be silently DEAD exactly where
 * these alerts live: `scripts/**` for the regex-injection sink, and `.tsx`
 * island files for most navigation sinks. This is not hypothetical —
 * `eslint/playwright.config.ts` already carries two schema-contract selectors
 * that never run for precisely this reason.
 *
 * WHY NO NEW PLUGIN DEPENDENCY
 * ----------------------------
 * `eslint-plugin-security` was evaluated and rejected: its
 * `detect-non-literal-regexp` flags every non-literal `RegExp`, measured at
 * ~70 call sites here, almost all of them config-driven patterns that are not
 * the alert class. `eslint-plugin-sonarjs` (already a dependency) was checked
 * rule by rule and ships nothing for user-input-into-RegExp — its
 * `slow-regex`, `super-linear-regex` and `regex-complexity` all analyse
 * LITERAL patterns for backtracking shape, which is a different concern.
 *
 * COMPOSITION NOTE
 * ----------------
 * This config carries only `rules`. The `sovrium` plugin is attached exactly
 * once, in `eslint/sovrium-plugin.config.ts`, which MUST come before this file
 * in `eslint.config.ts` — two applicable configs both declaring the plugin is a
 * hard `Cannot redefine plugin` error that lints ZERO files. See
 * `eslint/rules/plugin.ts`.
 */

import type { EscaperAllowance } from './rules/no-local-html-escaper'
import type { UnshapedAllowance } from './rules/no-unshaped-json-response'
import type { Linter } from 'eslint'

/**
 * The deliberate local entity mappers `sovrium/no-local-html-escaper` admits.
 * Exported for `rules/no-local-html-escaper.test.ts`, which holds every `file` to the disk.
 */
export const HTML_ESCAPER_ALLOWANCES: readonly EscaperAllowance[] = [
  // ── Escapers in another grammar, or a third party's exact codec ──
  {
    file: 'src/presentation/render/page/page-payload-for-reader.ts',
    name: 'encodeAttribute',
    reason:
      "React's attribute codec (`'` as `&#x27;`): re-encodes a prop payload React wrote, and must match React byte for byte, which the kernel escaper's `&#39;` does not",
  },
  {
    file: 'src/domain/models/app/pages/rss-feed-builder.ts',
    name: 'escapeXml',
    reason: 'XML for the RSS feed (`&apos;`), a different grammar from HTML',
  },
  {
    file: 'src/infrastructure/templates/helper-encoding.ts',
    name: 'XML_ESCAPES',
    reason:
      'the map behind `escapeXmlText`, for OOXML parts (`&apos;`), which also strips the C0 controls XML 1.0 cannot carry',
  },
  // ── Decoders not (yet) on the canonical `decodeHtmlEntities` (kernel/sanitize/html-entity-decoding.ts) ──
  {
    file: 'src/presentation/render/registry/popover-props-builder.ts',
    name: 'ATTRIBUTE_ENTITIES',
    reason:
      "decodes React's own attribute encoding (`&#x27;`) off a rendered class list; the inverse of React's codec, not of the kernel escaper",
  },
  {
    file: 'src/application/use-cases/automations/ooxml/docx-blocks.ts',
    name: 'ENTITIES',
    reason: 'decodes the five XML entities of an OOXML template (`&apos;`), a different grammar',
  },
  {
    file: 'src/infrastructure/email/undeliverable-message.ts',
    name: 'HTML_ENTITIES',
    reason:
      'DECODER of an email template to its text part; to be moved onto the canonical `decodeHtmlEntities`',
  },
]

/**
 * The 2xx answers with no `models/api` schema to pass through, which
 * `sovrium/no-unshaped-json-response` admits. A count, exact in both directions:
 * see the rule's header. Exported for `rules/no-unshaped-json-response.test.ts`.
 */
export const UNSHAPED_JSON_ALLOWANCES: readonly UnshapedAllowance[] = [
  {
    file: 'src/presentation/api/openapi/expand-routes.ts',
    sites: 3,
    reason:
      'the stub handlers behind generated OpenAPI route definitions: they exist to register a path and never answer a request',
  },
  {
    file: 'src/presentation/api/openapi/routes.ts',
    sites: 2,
    reason: 'the OpenAPI documents themselves, generated whole; a schema of them is the document',
  },
  {
    file: 'src/presentation/api/pages/icon-geometry-routes.ts',
    sites: 1,
    reason: 'a Lucide icon node, third-party geometry served as a static asset',
  },
  {
    file: 'src/presentation/api/automations/telemetry-ingest-handler.ts',
    sites: 2,
    reason: 'the empty acknowledgement the OTLP protocol prescribes, not a Sovrium contract',
  },
  {
    file: 'src/presentation/api/auth/organization-team-routes.ts',
    sites: 1,
    reason: "re-wraps Better Auth's own array under a key, without reading its rows",
  },
  {
    file: 'src/presentation/api/auth/auth-intercept-routes.ts',
    sites: 1,
    reason: "re-wraps Better Auth's own user list with the agent accounts filtered out",
  },
]

export default [
  // ── Incomplete escaping (CodeQL js/incomplete-sanitization) ──────────────
  //
  // Bans `.replace(/<char>/g, '\\<char>')` — escaping one character with a
  // backslash while leaving the backslash itself live, so a value that already
  // contains `\` re-enters the output as a real escape.
  //
  // No baseline: an exception here means a new hand-rolled escaper. Use the
  // canonical one.
  //
  // `specs/**` is deliberately out of scope: a spec that asserts on an escaping
  // bug legitimately spells the broken shape out.
  {
    files: ['src/**/*.{ts,tsx}', 'scripts/**/*.ts'],
    ignores: ['**/*.generated.ts', '**/*.test.ts', '**/*.test.tsx', 'vendor/**'],
    rules: {
      'sovrium/no-partial-escape': 'error',
    },
  },

  // ── Regex injection (CodeQL js/regex-injection) ──────────────────────────
  //
  // Bans compiling a `RegExp` from a value that is not provably a literal, a
  // template, or escaped. The alert was `new RegExp(process.argv[2])` in
  // `scripts/build/ensure-binary.ts` — the SECOND instance of the class, after
  // the identical defect in `scripts/analyze-specs.ts`.
  //
  // Template literals are deliberately treated as inert. That is a measured
  // concession, not an oversight: ~60 sites interpolate config-authored data
  // into a pattern, none of them the alert class, and a rule that reports 60
  // to catch 1 gets disabled repo-wide and then catches nothing.
  //
  // The three sites that deliberately compile an OPERATOR-supplied pattern
  // (the `regex` and `matchAll` Handlebars helpers, the `matchesRegex`
  // automation condition) carry a per-line disable with a written reason
  // rather than a baseline entry or a scope carve-out — their ReDoS exposure
  // is real and unmitigated, so the rule should keep asking about them.
  {
    files: ['src/**/*.{ts,tsx}', 'scripts/**/*.ts'],
    ignores: ['**/*.generated.ts', '**/*.test.ts', '**/*.test.tsx', 'vendor/**'],
    rules: {
      'sovrium/no-dynamic-regexp': 'error',
    },
  },

  // ── Open redirect / DOM XSS (CodeQL js/xss-through-dom) ──────────────────
  //
  // Requires every client-side navigation sink to receive a value that went
  // through one of the three canonical checks in `@/domain/kernel/url/`:
  // `toSafeRedirectPath` / `isSafeRedirectPath` (`redirect-safety`, same
  // origin), `toSafeAssetUrl` (`asset-url-safety`, same origin or `http(s)`),
  // or `toSafeContactAddress` (`contact-address-safety`, `mailto:` and
  // `tel:` only, used by `islands/runtime/follow-contact.ts` alone).
  //
  // The header of `redirect-safety.ts` states the convention: never re-inline a
  // bare `startsWith('/')` at a navigation sink. This rule is what notices a
  // sink that ignores it.
  //
  // A script written as a string is ordinary text to a parser, so a lint rule
  // never judges it: such a script guards its own navigation (pre-launch
  // security checklist §3).
  {
    files: ['src/presentation/**/*.{ts,tsx}'],
    ignores: ['**/*.test.ts', '**/*.test.tsx'],
    rules: {
      'sovrium/no-unguarded-navigation': 'error',
    },
  },

  // ── URL-valued attributes / DOM XSS (CodeQL js/xss-through-dom) ──────────
  //
  // The attribute half of the class above: `el.setAttribute('src' | 'href' |
  // 'action' | …, v)` and `el.src/href/action = v` must receive a value from
  // `toSafeAssetUrl` (`@/domain/kernel/url/asset-url-safety`) or
  // `toSafeRedirectPath`, a literal, an origin-pinning template, or a
  // `URL.createObjectURL(...)` blob. The alert that produced it was a session
  // avatar whose picture address came out of a `data-*` attribute and went
  // straight into `img.setAttribute('src', …)`.
  //
  // It trusts those two NAMES and no others, because CodeQL does: both return
  // text read off `URL.href`, and CodeQL's model of `new URL(x, base)` taints
  // only `search`, `hash` and `searchParams`. A home-made check named anything
  // else keeps the alert open, so it keeps this rule red too. The coupling is
  // written out on both rules; re-verify it whenever a helper's return
  // expression changes.
  //
  // Scoped to `islands/**`, where CodeQL's DOM sources live. JSX attributes
  // are not sinks for it (the render tree is server-side, and React islands
  // lose the flow across the lazy mount). Baselined like the navigation rule:
  // one pre-existing site, `overlays/drawer-island.tsx`, rewrites a
  // server-rendered form `action` in place and is left to its owner.
  {
    files: ['src/presentation/islands/**/*.{ts,tsx}'],
    ignores: ['**/*.test.ts', '**/*.test.tsx'],
    rules: {
      'sovrium/no-unguarded-url-attribute': 'error',
    },
  },

  // ── Unvalidated request bodies (S4) ──────────────────────────────────────
  //
  // `c.req.json()` / `parseBody()` / `formData()` in an API route hand back a
  // body nobody has decoded, so the route runs on an unchecked shape. The one
  // door is `src/presentation/api/runtime/` (`effect-validator.ts`,
  // `validate-request.ts`), which decodes with Effect Schema — hence its
  // exemption. Raw BYTE reads (`text()`, `arrayBuffer()`, `blob()`) are outside
  // the rule's vocabulary on purpose: HMAC verification of an inbound webhook
  // and binary uploads need the exact bytes, so they are a documented
  // allowance, not frozen debt. Existing decoder sites are frozen in
  // `eslint-suppressions.json`; see the rule header for the full contract.
  {
    files: ['src/presentation/api/**/*.{ts,tsx}'],
    ignores: ['src/presentation/api/runtime/**', '**/*.test.ts', '**/*.test.tsx'],
    rules: {
      'sovrium/no-raw-request-body': 'error',
    },
  },
  // ── Host-resolution opt-out states its reason ──────────────────────────
  //
  // `guardedFetch` resolves a name and judges the address. `resolveHost: null`
  // turns that off; anywhere in `src/` (tests included) it must carry a
  // `// resolve-host: off -- <reason>` comment. Only that half of the rule runs
  // here (`bareEgress: false`); the block below re-enables the whole rule for
  // the egress trees, and comes AFTER this one because flat config is
  // last-write-wins per rule key (it must restate the option, see there).
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'sovrium/egress-through-guarded-fetch': ['error', { bareEgress: false }],
    },
  },
  // ── Server-side request forgery (outbound requests to a chosen address) ──
  //
  // In the trees that send requests to an address a config author or a user
  // chose, every request goes through `guardedFetch`, which validates the
  // destination and re-validates every redirect hop. A bare `fetch`, or the
  // deadline-only `withFetchTimeout` family, to a non-literal URL is refused.
  // There is no baseline. Operator-chosen destinations (AI provider, SMTP,
  // object store) are outside these globs on purpose — see the rule header.
  {
    files: [
      'src/application/use-cases/automations/**/*.ts',
      'src/infrastructure/webhooks/**/*.ts',
      'src/infrastructure/connections/**/*.ts',
      'src/presentation/api/connections/**/*.ts',
    ],
    ignores: ['**/*.test.ts'],
    rules: {
      // The option is explicit on purpose: a severity-only entry keeps the
      // options an earlier block set, so `'error'` alone would inherit
      // `bareEgress: false` from the block above and silence this one.
      'sovrium/egress-through-guarded-fetch': ['error', { bareEgress: true }],
    },
  },
  // ── One HTML sanitizer (S2) ──────────────────────────────────────────────
  //
  // `sanitizeRichTextHTML` (`src/domain/kernel/sanitize/html-sanitization.ts`)
  // is the only sanitizer, and the only module that may import a sanitizing
  // library. A second one drifts from the first allowlist, and browser-only
  // `dompurify` is a silent no-op under SSR.
  //
  // `@typescript-eslint/no-restricted-imports`, NOT core `no-restricted-imports`:
  // the core key is declared by several blocks in `infrastructure.config.ts`
  // and flat config is last-write-wins per rule key, so a block here would
  // REPLACE (or be replaced by) the layer-purity bans for the same files. The
  // extension rule has its own key and composes with them.
  {
    files: ['src/**/*.{ts,tsx}', 'scripts/**/*.ts'],
    ignores: ['src/domain/kernel/sanitize/**', 'vendor/**'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: ['sanitize-html', 'dompurify', 'isomorphic-dompurify'].map((name) => ({
            name,
            message:
              'Sanitize HTML with `sanitizeRichTextHTML` from `@/domain/kernel/sanitize/html-sanitization` — the one canonical sanitizer (S2).',
          })),
          patterns: [
            {
              group: ['sanitize-html/*', 'dompurify/*', 'isomorphic-dompurify/*'],
              message:
                'Sanitize HTML with `sanitizeRichTextHTML` from `@/domain/kernel/sanitize/html-sanitization` — the one canonical sanitizer (S2).',
            },
          ],
        },
      ],
    },
  },
  // ── One HTML escaper ─────────────────────────────────────────────────────
  //
  // A function outside `src/domain/kernel/sanitize/` that maps `&` and `<` to
  // their entities is a private copy of `escapeHtmlText` /
  // `escapeHtmlDoubleQuotedAttribute` / `escapeHtmlAttribute`
  // (`html-escaping.ts`). No baseline.
  //
  // `allow` names each DELIBERATE local mapper by file and name, with its
  // reason; a stale entry reports. Prefer importing the kernel escaper over a
  // new entry — an entry is for a different grammar, or a codec that must
  // match a third party byte for byte.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.ts', '**/*.test.tsx', 'src/domain/kernel/sanitize/**'],
    rules: {
      'sovrium/no-local-html-escaper': ['error', { allow: HTML_ESCAPER_ALLOWANCES }],
    },
  },
  // ── A JSON 2xx leaves through its schema (S4) ────────────────────────────
  //
  // `api/runtime/` is the shaping door `respondWith` lives in.
  {
    files: ['src/presentation/api/**/*.ts'],
    ignores: ['**/*.test.ts', '**/*.test.tsx', 'src/presentation/api/runtime/**'],
    rules: {
      'sovrium/no-unshaped-json-response': ['error', { allow: UNSHAPED_JSON_ALLOWANCES }],
    },
  },
  // ── No server environment in the browser bundle (S4) ─────────────────────
  //
  // `process.env` / `Bun.env` / `import.meta.env` in island code is either
  // inlined into a public chunk or `undefined` in the browser. A custom rule
  // rather than a selector because `no-restricted-syntax` is re-declared for
  // every `.tsx` (see the header). Zero baseline.
  {
    files: ['src/presentation/islands/**/*.{ts,tsx}'],
    ignores: ['**/*.test.ts', '**/*.test.tsx'],
    rules: {
      'sovrium/no-island-process-env': 'error',
    },
  },
  // ── No page-held global read under a name (DOM clobbering) ───────────────
  //
  // An element `id` can stand in for a named global the platform does not
  // define; island code reads page-held values under a symbol key. Existing
  // readers are in `eslint-suppressions.json`.
  {
    files: ['src/presentation/islands/**/*.{ts,tsx}'],
    ignores: ['**/*.test.ts', '**/*.test.tsx'],
    rules: {
      'sovrium/no-island-named-global-read': 'error',
    },
  },
  // ── Markup into dangerouslySetInnerHTML (S2) ─────────────────────────────
  //
  // `__html` must be a literal or the output of `sanitizeRichTextHTML` /
  // `serializeJsonForScript`, inline or through a same-file `const`. With
  // `recognizeMarkupComponents`, the two trusted components
  // `<StaticMarkup html={renderToStaticMarkup(x)}>` and
  // `<InlineScript source={CONSTANT}>` in `src/presentation/design/` are the
  // ONLY other owners of `dangerouslySetInnerHTML` for those classes: the rule
  // proves each caller's prop at its call site. Residual sites stay BASELINED in
  // `eslint-suppressions.json`; a NEW site fails on the commit that adds it.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.ts', '**/*.test.tsx'],
    rules: {
      'sovrium/require-sanitized-html': ['error', { recognizeMarkupComponents: true }],
    },
  },
  // ── Outside tables: the authorised-query brand ───────────────────────────
  //
  // An outside table's statement is built only from an `AuthorisedQuery`,
  // branded by the outside permission compiler once its verdict admitted the
  // query. Spelling the brand by hand anywhere else hands the statement
  // builders a query nobody judged, and typechecks. Zero baseline.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      '**/*.test.ts',
      '**/*.test.tsx',
      'src/application/use-cases/tables/outside-query-brand.ts',
    ],
    rules: {
      'sovrium/no-authorised-query-assertion': 'error',
    },
  },
  // ── Socket clients only where a socket is dialled on purpose ─────────────
  //
  // `new SQL` (bun), `new Client` (ssh2, basic-ftp, pg) dial whatever address
  // they are handed, with nothing between the constructor and the socket. The
  // listed modules are the ones that dial on purpose: the app's own database
  // (operator `DATABASE_URL`), the connection sessions and an outside table's
  // client (each judged by `judgeSocketAddress`), and the import of a source
  // database the operator names. A new one elsewhere fails here, and a new one
  // in this list also takes a row in the outbound request census
  // (src/infrastructure/egress/outbound-request-census.test.ts). Zero baseline.
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      '**/*.test.ts',
      '**/*.test.tsx',
      'src/infrastructure/database/**',
      'src/infrastructure/connections/sql-source/sql-source-client.ts',
      'src/infrastructure/connections/sftp-session.ts',
      'src/infrastructure/connections/ftp-session.ts',
      'src/infrastructure/connections/ssh-command-session.ts',
      'src/infrastructure/egress/import/retool-database.ts',
    ],
    rules: {
      'sovrium/no-unsanctioned-socket-client': 'error',
    },
  },
  // ── Route modules decode through the shared decoder ─────────────────────
  //
  // `decodeURIComponent` throws on a broken percent-encoding: in a route, a 500
  // any caller can provoke. `decodeRecordId` answers `undefined` instead. There
  // is no baseline.
  {
    files: ['src/presentation/api/**/*.{ts,tsx}'],
    ignores: ['**/*.test.ts', '**/*.test.tsx'],
    rules: {
      'sovrium/no-bare-uri-decode': 'error',
    },
  },
] satisfies Linter.Config[]
