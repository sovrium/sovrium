/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The content half of the Committed Secrets gate: the pattern catalogue, the
 * placeholder rule, and the pure scanners. `check-env-secrets.ts` owns the I/O
 * (which files, how they are read, what is printed).
 *
 * Three rules hold everywhere in this file:
 *
 * 1. **A finding never carries the matched text.** It names the file, the line
 *    and the pattern id, nothing else, so a real hit printed into a CI log does not leak the secret a second time.
 * 2. **A provider-prefixed shape is a finding wherever it appears.** Context only
 *    gates the shapes that are ambiguous on their own: a Scaleway secret key is a
 *    bare UUID, a Forgejo token is 40 hex like a git SHA, a password is any string.
 *    Those three need the assignment that names them.
 * 3. **Identifiers are not secrets, so no pattern matches them.** A Scaleway
 *    ACCESS-key ID (`SCW` + 17 characters) or an AWS documentation key ending in
 *    `EXAMPLE` identifies a key without granting anything. The known Scaleway IDs
 *    in the infra docs are allowlisted BY CONSTRUCTION — there is
 *    no access-key-ID pattern to trip — rather than by a literal list, which would
 *    have to copy those IDs into this file.
 *
 * Test fixtures for these patterns are assembled from fragments at runtime (see
 * the co-located test). A literal secret shape in the test source would be a
 * finding of this very gate, and exempting the test file would be a hole.
 */

/** Where a {@link SecretPattern.readOn} walk stopped, and whether it found the secret. */
interface ReadOn {
  readonly found: boolean
  readonly end: number
}

/** One content pattern. `regex` is matched line by line, unless `readOn` is set. */
export interface SecretPattern {
  readonly id: string
  readonly description: string
  readonly regex: RegExp
  /**
   * For a secret that spans lines — a PEM header and its key material sit on
   * different lines. `regex` is matched against the whole file and finds where
   * the secret may open; `readOn` reads from there. The finding reports the line
   * the match STARTS on.
   *
   * A walk that finds nothing must have ruled out every opening before its
   * `end`: the scan resumes there and reads no text twice.
   */
  readonly readOn?: (content: string, from: number) => ReadOn
}

/** One hit. Deliberately carries no matched text — see rule 1 above. */
export interface ContentFinding {
  readonly file: string
  readonly line: number
  readonly patternId: string
  /** The assigned variable's name, for the rules that read an assignment. */
  readonly key?: string
}

const UUID = String.raw`[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}`
/** `KEY = "value"`, `KEY: value`, `"key": "value"` — the assignment shapes of env, YAML, JSON and TS. */
const ASSIGN = String.raw`["']?\s*[:=]\s*["']?`

/** Whitespace, raw or as an escaped `\n`. */
const KEY_SEPARATORS = /(?:\\n|\s)*/y
/** The name of an optional header line: `Proc-Type: `, `Version: `. */
const KEY_HEADER_NAME = /[A-Za-z0-9-]+: /y
/** The base64 characters that make a PEM header a key: at one position, or anywhere. */
const KEY_MATERIAL_HERE = /[A-Za-z0-9+/=]{40,}/y
const KEY_MATERIAL = /[A-Za-z0-9+/=]{40,}/

/** Where the sticky `pattern` stops when it matches at `at`. */
const endAt = (pattern: RegExp, content: string, at: number): number | undefined => {
  pattern.lastIndex = at
  return pattern.test(content) ? pattern.lastIndex : undefined
}

/**
 * From the end of a `BEGIN … PRIVATE KEY` line: header lines, if any, then the
 * key material. The material may also follow a header on the SAME physical line,
 * where the line breaks are escaped. Each line is read once, so the walk takes
 * linear time on long text.
 *
 * A second `BEGIN` before `end` can only sit in the value of a header line this
 * walk has read, and reading on from it meets the same lines: nothing is lost
 * when the scan resumes at `end`.
 */
const readKeyMaterial = (content: string, from: number): ReadOn => {
  let at = from
  for (;;) {
    at = endAt(KEY_SEPARATORS, content, at) ?? at
    const material = endAt(KEY_MATERIAL_HERE, content, at)
    if (material !== undefined) return { found: true, end: material }
    const value = endAt(KEY_HEADER_NAME, content, at)
    if (value === undefined) return { found: false, end: at }
    const newline = content.indexOf('\n', value)
    const lineEnd = newline === -1 ? content.length : newline
    const inline = KEY_MATERIAL.exec(content.slice(value, lineEnd))
    if (inline !== null) return { found: true, end: value + inline.index + inline[0].length }
    at = lineEnd
  }
}

export const SECRET_CONTENT_PATTERNS: readonly SecretPattern[] = [
  {
    id: 'private-key-block',
    description: 'PEM / OpenSSH / PGP private key block (header followed by key material)',
    // The header alone is legitimate in code that BUILDS or detects a PEM; a key
    // is the header plus base64 material, raw or behind an escaped `\n`.
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----/,
    readOn: readKeyMaterial,
  },
  {
    id: 'jwt',
    description: 'JSON Web Token (three base64url segments, JSON header and payload)',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  },
  {
    id: 'stripe-key',
    description: 'Stripe secret / restricted key or webhook signing secret',
    regex: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|\bwhsec_[A-Za-z0-9]{24,}/,
  },
  {
    id: 'aws-access-key-id',
    description: 'AWS access key ID (AKIA/ASIA), except the documentation keys ending in EXAMPLE',
    regex: /\b(?:AKIA|ASIA)(?![0-9A-Z]{9}EXAMPLE\b)[0-9A-Z]{16}\b/,
  },
  {
    id: 'aws-secret-access-key',
    description: 'AWS secret access key (40 characters) assigned to its conventional name',
    regex: new RegExp(String.raw`aws_?secret_?access_?key${ASSIGN}[A-Za-z0-9/+]{40}\b`, 'i'),
  },
  {
    id: 'scaleway-secret-key',
    description: 'Scaleway secret key (a UUID) assigned to a secret-key name',
    // A bare UUID is a row id, a request id, a fixture. It is a secret only when
    // the assignment names it one. The ACCESS-key ID is an identifier and has no
    // pattern at all (see the file header).
    regex: new RegExp(
      String.raw`(?:SCW_SECRET_KEY|scw_?secret|secret_?key)${ASSIGN}${UUID}\b`,
      'i'
    ),
  },
  {
    id: 'github-token',
    description:
      'GitHub personal access / OAuth / app token (ghp_, gho_, ghu_, ghs_, ghr_, github_pat_)',
    regex: /\bgh[pousr]_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{50,}/,
  },
  {
    id: 'forgejo-token',
    description:
      'Forgejo / Gitea access token (40 hex) assigned to a token name or sent as `token` auth',
    // 40 hex is also every git SHA, so the shape alone is never enough.
    regex: new RegExp(
      String.raw`(?:(?:FORGEJO|GITEA)[A-Z_]*TOKEN${ASSIGN}|Authorization:\s*token\s+)[0-9a-f]{40}\b`,
      'i'
    ),
  },
  {
    id: 'gitlab-token',
    description: 'GitLab personal access token',
    regex: /\bglpat-[A-Za-z0-9_-]{20,}/,
  },
  {
    id: 'anthropic-key',
    description: 'Anthropic API key',
    regex: /\bsk-ant-(?:api|admin)\d{2}-[A-Za-z0-9_-]{40,}/,
  },
  {
    id: 'openai-key',
    description: 'OpenAI API key (project key, or the legacy T3BlbkFJ-infixed shape)',
    regex:
      /\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{40,}|\bsk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}\b/,
  },
  {
    id: 'slack-token',
    description: 'Slack bot / user / app token, or an incoming-webhook URL',
    regex:
      /\bxox[abposr]-[0-9A-Za-z]{10,}-[0-9A-Za-z-]{10,}|https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]{6,}\/B[A-Z0-9]{6,}\/[A-Za-z0-9]{20,}/,
  },
  {
    id: 'sendgrid-key',
    description: 'SendGrid API key',
    regex: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/,
  },
  {
    id: 'resend-key',
    description: 'Resend API key',
    regex: /\bre_[A-Za-z0-9]{8}_[A-Za-z0-9]{20,}\b/,
  },
  {
    id: 'brevo-key',
    description: 'Brevo (ex-Sendinblue) API or SMTP key',
    regex: /\bx(?:keysib|smtpsib)-[a-f0-9]{64}-[A-Za-z0-9]{16}\b/,
  },
]

// ---------------------------------------------------------------------------
// Placeholder rule (whole-token)
// ---------------------------------------------------------------------------

/**
 * Words that make a value a placeholder when they appear as a WHOLE segment
 * (segments are split on any non-alphanumeric character). Whole-segment rather
 * than substring, because a real credential or hostname can contain such a
 * word.
 *
 * `test`, `local`, `dev` and `preview` are NOT here on purpose: each is a word
 * a real credential or a real hostname contains.
 */
const PLACEHOLDER_WORDS: ReadonlySet<string> = new Set([
  'changeme',
  'placeholder',
  'dummy',
  'example',
  'sample',
  'fake',
  'redacted',
  'replace',
  'replaceme',
  'todo',
  'tbd',
  'none',
  'null',
  'undefined',
])

/** Whole-value shapes that are placeholders by construction. */
const PLACEHOLDER_SHAPES: readonly RegExp[] = [
  // `<generate with: sovrium secret generate>`, `<your-password>`
  /^<[^>]*>$/,
  // A reference to another variable is not a value: `${SECRET}`, `$SECRET`,
  // `${{ secrets.X }}` (Actions), `{{ .Values.x }}` (templating).
  // `${VAR:?set it in .env}` (compose), and `$(openssl rand -base64 24)` — a value
  // computed at run time is not a committed value.
  /^\$[A-Za-z_][A-Za-z0-9_]*$/,
  /^\$\{.*\}$/,
  /^\$\(.*\)$/,
  /^\{\{.*\}\}$/,
  // `your-…`, `your_…`
  /^your[-_]/i,
  // An instruction rather than a value: `choose-a-password`, `set-me`, `generate-one`
  /^(?:choose|pick|set|enter|generate|insert)[-_]/i,
  // A masked value: `xxx`, `SCWxxxxxxxxxxxxxxxxx`, `****`, `…`, `...`
  /x{3,}/i,
  /\*{3,}/,
  /^(?:\.\.\.|…)$/,
]

/** Boolean / switch values that are never secrets (`SOVRIUM_ALLOW_INSECURE=1`). */
const FLAG_VALUES: ReadonlySet<string> = new Set(['true', 'false', 'on', 'off', 'yes', 'no'])

const segmentsOf = (lower: string): readonly string[] =>
  lower.split(/[^a-z0-9]+/).filter((segment) => segment !== '')

/** `change-me`, `change_me`, `CHANGE-ME` — two adjacent segments. */
const hasChangeMe = (segments: readonly string[]): boolean =>
  segments.some((segment, index) => segment === 'change' && segments[index + 1] === 'me')

/**
 * True when a MATCHED secret shape announces itself as fake: a placeholder word
 * as a whole segment (`…eyJ9.signature-placeholder`, `sk_test_example_…`) or a
 * `xxxx` mask. The same whole-token rule as {@link isPlaceholderValue}, applied
 * to the match itself rather than to an assigned value.
 */
export const hasPlaceholderSegment = (matched: string): boolean => {
  const segments = segmentsOf(matched.toLowerCase())
  return (
    /x{4,}/i.test(matched) ||
    hasChangeMe(segments) ||
    segments.some((segment) => PLACEHOLDER_WORDS.has(segment))
  )
}

/** Strip one pair of surrounding quotes and a trailing ` # comment`. */
export const normaliseValue = (raw: string): string => {
  const trimmed = raw.trim()
  const quoted = /^(["'])(.*?)\1/.exec(trimmed)
  if (quoted) return (quoted[2] ?? '').trim()
  // Unquoted: a comment (leading or trailing) is not part of the value, and in a
  // shell line `KEY=value command args` only the first word is assigned. A
  // command substitution and a `<placeholder with spaces>` are kept whole so
  // their shapes can recognise them.
  const uncommented = trimmed.replace(/(?:^|\s+)#.*$/, '').trim()
  if (uncommented.startsWith('$(') || uncommented.startsWith('${')) return uncommented
  const bracketed = /^<[^>]*>/.exec(uncommented)
  if (bracketed) return bracketed[0]
  return uncommented.split(/\s+/)[0] ?? ''
}

/**
 * True for a DATABASE_URL-style value that carries no credential worth
 * leaking: a loopback / sqlite / in-memory target, or a URL whose password
 * segment is itself a placeholder (`postgresql://user:CHANGE-ME@host/db`).
 */
const isHarmlessConnectionString = (value: string): boolean => {
  const lower = value.toLowerCase()
  if (/^(?:sqlite:|file:|:memory:)/.test(lower)) return true
  const url = /^[a-z][a-z0-9+.-]*:\/\/(?:([^:@/]*)(?::([^@/]*))?@)?([^/:?#]+)/.exec(value)
  if (!url) return false
  const [, , password, host] = url
  if (password === undefined || password === '') return true
  if (['localhost', '127.0.0.1', '::1'].includes((host ?? '').toLowerCase())) return true
  return isPlaceholderValue(decodeURIComponent(password))
}

/**
 * True when `value` is a safe placeholder (whole-token rule): empty, a flag or
 * bare integer, a recognised placeholder shape (`<…>`, `${…}`, `your-…`, a
 * `xxx` mask), a placeholder WORD as a whole segment (`change-me`, `dummy`,
 * `example`, `__REPLACE_WITH_SECRET_KEY__`), or a credential-free connection
 * string.
 */
export const isPlaceholderValue = (value: string): boolean => {
  const normalised = normaliseValue(value)
  if (normalised === '') return true
  const lower = normalised.toLowerCase()
  if (FLAG_VALUES.has(lower) || /^\d+$/.test(normalised)) return true
  if (PLACEHOLDER_SHAPES.some((shape) => shape.test(normalised))) return true
  const segments = segmentsOf(lower)
  if (hasChangeMe(segments) || segments.some((segment) => PLACEHOLDER_WORDS.has(segment))) {
    return true
  }
  return isHarmlessConnectionString(normalised)
}

// ---------------------------------------------------------------------------
// Scope
// ---------------------------------------------------------------------------

/** Lockfiles: integrity hashes and registry URLs, never authored, never a secret. */
const LOCKFILE_NAMES: ReadonlySet<string> = new Set([
  'bun.lock',
  'bun.lockb',
  'Cargo.lock',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
])

/** Binary formats the content pass cannot read meaningfully. */
const BINARY_EXTENSIONS: ReadonlySet<string> = new Set([
  'avif',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'ico',
  'icns',
  'pdf',
  'gz',
  'zip',
  'woff',
  'woff2',
  'ttf',
  'otf',
  'mp3',
  'mp4',
  'wav',
  'aifc',
  'mov',
  'webm',
  'wasm',
  'sqlite',
  'db',
  'bin',
])

/** Directory segments never scanned when walking an arbitrary tree. */
const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set(['.git', 'node_modules'])

/** The upstream reading copy (ADR-031). At the root only: a `vendor/` deeper down is ours. */
const VENDORED_ROOT = 'vendor'

/**
 * True when the content pass reads `file` (a repo-relative path). Excludes
 * the root `vendor/` (upstream bytes this repo cannot fix — see check-env-secrets.ts),
 * lockfiles, binary formats, and `node_modules` / `.git` when walking a tree.
 *
 * `.claude/**` is deliberately IN scope: instructions are written as a side
 * effect of other work, so their diff is the one least likely to be read.
 */
export const isScannablePath = (file: string): boolean => {
  const segments = file.replaceAll('\\', '/').split('/')
  if (segments[0] === VENDORED_ROOT) return false
  if (segments.some((segment) => SKIPPED_DIRECTORIES.has(segment))) return false
  const base = segments.at(-1) ?? ''
  if (LOCKFILE_NAMES.has(base)) return false
  const extension = base.includes('.') ? (base.split('.').at(-1) ?? '').toLowerCase() : ''
  return !BINARY_EXTENSIONS.has(extension)
}

/** True for a `.env`, `.env.*` or `*.env` file. */
export const isEnvFilePath = (file: string): boolean => {
  const base = file.replaceAll('\\', '/').split('/').at(-1) ?? ''
  return /^\.env(?:\..+)?$|\.env$|\.env\./i.test(base)
}

/**
 * Files where a `*_PASSWORD=` line is configuration a reader copies: env
 * templates, Markdown (READMEs, docs, skills) and YAML (workflows,
 * compose files). Source code is out of scope for this one pattern — a test
 * fixture's `const ADMIN_PASSWORD = '…'` is a fixture, and the prefixed
 * patterns above still read every source file.
 */
export const isPasswordScopePath = (file: string): boolean =>
  isEnvFilePath(file) || /\.(?:md|ya?ml|txt|example|template)$/i.test(file)

// ---------------------------------------------------------------------------
// Scanners (pure)
// ---------------------------------------------------------------------------

/** Fail-closed canary: a scan with no pattern would report a clean tree forever. */
const assertPatterns = (patterns: readonly SecretPattern[]): void => {
  if (patterns.length === 0) {
    throw new Error('check-env-secrets-patterns: refusing to scan with an empty pattern list')
  }
}

/** 1-based line number of a character offset. */
const lineAt = (content: string, offset: number): number =>
  content.slice(0, offset).split('\n').length

/** Every secret of a pattern that spans lines, as findings on the line each one starts. */
const scanAcrossLines = (
  file: string,
  content: string,
  { id, regex, readOn }: SecretPattern
): readonly ContentFinding[] => {
  if (readOn === undefined) return []
  const opening = new RegExp(regex.source, `${regex.flags}g`)
  const findings: ContentFinding[] = []
  for (let match = opening.exec(content); match !== null; match = opening.exec(content)) {
    const { found, end } = readOn(content, opening.lastIndex)
    if (found && !hasPlaceholderSegment(content.slice(match.index, end))) {
      findings.push({ file, line: lineAt(content, match.index), patternId: id })
    }
    opening.lastIndex = end
  }
  return findings
}

/** One finding per (line, pattern) for the line-scoped patterns. */
const scanLineByLine = (
  file: string,
  content: string,
  patterns: readonly SecretPattern[]
): readonly ContentFinding[] =>
  content.split('\n').flatMap((text, index) =>
    patterns
      .filter((pattern) => {
        const match = pattern.regex.exec(text)
        return match !== null && !hasPlaceholderSegment(match[0])
      })
      .map((pattern) => ({ file, line: index + 1, patternId: pattern.id }))
  )

/** Run every prefixed/contextual pattern over `content`. */
export const scanContent = (
  file: string,
  content: string,
  patterns: readonly SecretPattern[] = SECRET_CONTENT_PATTERNS
): readonly ContentFinding[] => {
  assertPatterns(patterns)
  return [
    ...scanLineByLine(
      file,
      content,
      patterns.filter((pattern) => pattern.readOn === undefined)
    ),
    ...patterns.flatMap((pattern) => scanAcrossLines(file, content, pattern)),
  ]
}

/**
 * A password assignment, commented or not: `AUTH_ADMIN_PASSWORD=…`,
 * `# AUTH_ADMIN_PASSWORD=…` (a commented line in an `.env.example` is as public
 * as a live one), `SOVRIUM_SEED_PASSWORD: …` in YAML.
 */
const PASSWORD_ASSIGNMENT =
  /^\s*(?:#+\s*)?(?:export\s+)?(?:[-*]\s+)?`?([A-Z][A-Z0-9_]*(?:PASSWORD|PASSWD|_PASS))`?\s*[=:]\s*(.*)$/

export const PASSWORD_PATTERN_ID = 'password-assignment'

/** `*_PASSWORD=<value>` lines whose value is not a placeholder. */
export const scanPasswordAssignments = (file: string, content: string): readonly ContentFinding[] =>
  content.split('\n').flatMap((text, index) => {
    const match = PASSWORD_ASSIGNMENT.exec(text)
    if (!match) return []
    const value = match[2] ?? ''
    if (isPlaceholderValue(value)) return []
    return [{ file, line: index + 1, patternId: PASSWORD_PATTERN_ID, key: match[1] ?? '' }]
  })

/**
 * Every content finding for one file: the pattern catalogue everywhere, plus
 * the password-assignment rule where {@link isPasswordScopePath} holds.
 */
export const scanFileContent = (
  file: string,
  content: string,
  patterns: readonly SecretPattern[] = SECRET_CONTENT_PATTERNS
): readonly ContentFinding[] => [
  ...scanContent(file, content, patterns),
  ...(isPasswordScopePath(file) ? scanPasswordAssignments(file, content) : []),
]
