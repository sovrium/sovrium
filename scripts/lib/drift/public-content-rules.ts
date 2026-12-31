/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rules of the `Public Content` gate (`scripts/drift/check-public-content.ts`):
 * what may not be in a repository anybody can read, and the exceptions, each
 * with its reason.
 *
 * Pure: a path and its text in, findings out. A finding never carries the text
 * it matched, because the gate's output is a public CI log and quoting a private
 * value there publishes it a second time.
 *
 * Every pattern describes a SHAPE, and every list names what is PUBLIC. A name
 * only an insider knows is never written here, split or not: the maintainer
 * passes those from outside with `SOVRIUM_PUBLIC_CONTENT_PATTERNS_FILE`.
 */

import publishedAdvisories from '../../baselines/published-advisories.json'
import { FORGE_HOST } from '../internal-reference'
import { PROGRAMME_LABEL_ALLOWANCES, WORDING_RULES, wordingMatches } from './public-content-wording'

export interface RuleSpec {
  /** What the rule refuses. */
  readonly refuses: string
  /** The fix, in one sentence. */
  readonly fix: string
  /** What the rule lets through, and why. Printed by `--explain`. */
  readonly allows: readonly string[]
}

export type RuleId = keyof typeof PUBLIC_CONTENT_RULES

export interface Finding {
  readonly rule: RuleId
  /** 1-based; 0 is the path itself or a whole-file finding. */
  readonly line: number
}

// ---------------------------------------------------------------------------
// Exceptions, each with its reason
// ---------------------------------------------------------------------------

export interface PathAllowance {
  readonly prefix: string
  readonly reason: string
}

export interface FileTypeAllowance extends PathAllowance {
  readonly extensions: readonly string[]
}

/** Media and documents the product ships, or its tests read. By folder, never by file. */
export const FILE_TYPE_ALLOWANCES: readonly FileTypeAllowance[] = [
  {
    prefix: 'src/templates/',
    extensions: ['pdf', 'vtt', 'webm', 'xlsx'],
    reason: 'a shipped template carries its own sample media, captions and documents',
  },
  {
    prefix: 'scripts/build/template-sources/overlays/',
    extensions: ['pdf', 'vtt', 'webm', 'xlsx'],
    reason: 'the source of the shipped templates, copied into src/templates by the build',
  },
  {
    prefix: 'src/admin/assets/samples/',
    extensions: ['mp3', 'webm'],
    reason: 'the console previews an audio and a video component with these samples',
  },
  {
    prefix: 'specs/fixtures/audio/',
    extensions: ['mov', 'mp4', 'wav', 'webm'],
    reason: 'synthetic recordings the transcription specs upload',
  },
  {
    prefix: 'specs/fixtures/pdf-corpus/',
    extensions: ['pdf'],
    reason: 'generated PDFs, malformed on purpose, the signing specs read',
  },
  {
    prefix: 'scripts/harness/console-capture/behaviour/',
    extensions: ['pdf'],
    reason: 'the invented documents seeded into the console comparison apps',
  },
]

/** Files whose e-mail addresses a licence requires us to reproduce. */
export const NOTICE_ALLOWANCES: readonly PathAllowance[] = [
  {
    prefix: 'licenses/',
    reason: 'third-party notices reproduced verbatim, as their licences require',
  },
  {
    prefix: 'src/infrastructure/assets/embedded-licenses.generated.json',
    reason: 'the same notices, as `sovrium licenses` prints them',
  },
  {
    prefix: 'scripts/library/sources/brevo/LICENSE.txt',
    reason: "the MIT notice of a vendor's document, naming its publisher as the document does",
  },
]

/** Tests of the address classifier, which need public addresses on each side of a reserved range. */
export const ADDRESS_ALLOWANCES: readonly PathAllowance[] = [
  {
    prefix: 'src/domain/kernel/url/',
    reason: 'the outbound-host and client-address classifiers and their boundary tests',
  },
  {
    prefix: 'src/infrastructure/egress/',
    reason: 'the outbound request guard and its boundary tests',
  },
  {
    prefix: 'specs/security/',
    reason: 'the specs of the same guard, over public, mapped and translated addresses',
  },
  {
    prefix: 'docs/user-stories/as-developer/security/',
    reason: 'the criteria those specs prove, which list the same addresses',
  },
]

export const PATH_ALLOWANCES: readonly PathAllowance[] = [
  ...FILE_TYPE_ALLOWANCES,
  ...NOTICE_ALLOWANCES,
  ...ADDRESS_ALLOWANCES,
  ...PROGRAMME_LABEL_ALLOWANCES,
]

const allowed = (path: string, rows: readonly PathAllowance[]): boolean =>
  rows.some((row) => path.startsWith(row.prefix))

/**
 * Home directories of nobody: generic words, invented first names the fixtures
 * use, and the accounts a base image or a CI runner creates.
 */
export const PLACEHOLDER_HOMES: ReadonlySet<string> = new Set(
  (
    'me you user someone studio demo dev ops op ci name username ' + // generic words
    'ada ana ann ann2 camille claire kofi marie ' + // invented people in fixtures
    'a c o t u x ' + // one letter
    'documents default runner vscode linuxbrew oai'
  ) // a path without a user; image, runner and package accounts
    .split(' ')
)

/** The only mailboxes of ours a reader is meant to write to. */
export const ROLE_MAILBOXES: ReadonlySet<string> = new Set(
  ['security', 'license', 'privacy', 'contribute', 'noreply'].map((name) =>
    [name, 'sovrium.com'].join('@')
  )
)

/**
 * The public repositories of the organisation. A template is published as
 * `<slug>-template` or `<tool>-alternative`, so those go by their suffix.
 */
export const PUBLIC_REPOSITORIES: ReadonlySet<string> = new Set([
  'sovrium',
  'homebrew-tap',
  'scoop-bucket',
  'scalingo-buildpack',
])
const PUBLIC_TEMPLATE_REPOSITORY = /-(?:template|alternative)$/

/** Domains nobody can own: RFC 2606 and 6761, `.local` (RFC 6762), `.internal` (ICANN). */
const RESERVED_DOMAIN =
  /(?:^|\.)(?:example\.(?:com|net|org)|example|test|invalid|localhost|local|internal)$/

/**
 * Last labels that are no public top-level domain, so `a@b.<label>` is a
 * systemd unit, a file name or a made-up address, never a mailbox.
 */
const NOT_A_TOP_LEVEL_DOMAIN = /\.(?:service|socket|json|png|db|corp|tld|typo|sovrium)$/

/** `name@openssh.com` and `name@libssh.org` are how SSH spells its algorithm names. */
const SSH_ALGORITHM_DOMAIN = /^(?:openssh\.com|libssh\.org)$/

/**
 * `name@1.2.3.patch`: a package, its version and the extension of the dependency
 * patch written for it (`patches/`), which `package.json` and the lockfile name too.
 * Three numbers and that one extension: a mail domain that is a number stays refused.
 */
const PACKAGE_PATCH_FILE = /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?\.patch$/

/** Consumer mail providers, where an invented name may be a stranger's real mailbox. */
const MAILBOX_PROVIDER = new RegExp(
  String.raw`^(?:(?:gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|aol|gmx|protonmail)\.[a-z.]+` +
    String.raw`|(?:proton|icloud|me|mac)\.(?:me|com)|pm\.me|(?:free|orange|wanadoo|sfr|neuf|bbox)\.fr` +
    String.raw`|laposte\.net|(?:web|t-online)\.de)$`
)

/** Public addresses that name no machine of ours. */
const WELL_KNOWN_ADDRESSES: Readonly<Record<string, string>> = {
  '1.1.1.1': 'a public resolver',
  '8.8.8.8': 'a public resolver',
  '8.8.4.4': 'a public resolver',
  '1.2.3.4': 'the usual placeholder',
  '93.184.215.14': 'example.com',
  '93.184.216.34': 'example.com',
  '93.184.216.35': 'the neighbour of example.com, in the same documentation use',
  '128.0.0.1': 'the first address past loopback, in the lookalike tests',
  '2.5.4.3': 'the object identifier of a certificate common name, not an address',
  '18.3.1.32': 'a section number of ECMA-376, in the pinned spreadsheet facts',
}

/** Trees that describe the machines the project runs on, where a private address is a real one. */
const OPERATIONS_TREE = /^(?:\.github|\.claude|docs\/architecture|docs\/infrastructure)\//

// ---------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------

const allowanceLines = (rows: readonly PathAllowance[]): readonly string[] =>
  rows.map((row) => `${row.prefix} (${row.reason})`)

export const PUBLIC_CONTENT_RULES = {
  'private-host': {
    refuses: 'the host of a self-hosted forge, or the numbered name of a machine',
    fix: 'link the public repository, or say "the CI runner" without naming the machine.',
    allows: ['a forge on a reserved domain (git.example.com)'],
  },
  'private-repository': {
    refuses: 'a repository of the organisation that is not one of its public ones',
    fix:
      'say what the reader needs without the name ("a separate repository"), or cut the sentence; ' +
      'a repository that became public is added to PUBLIC_REPOSITORIES.',
    allows: [
      `the public repositories: ${[...PUBLIC_REPOSITORIES].join(', ')}, *-template, *-alternative`,
    ],
  },
  'ip-address': {
    refuses:
      'a public IP address; and a private one where the text describes real machines (CI, .claude, architecture and infrastructure docs)',
    fix: 'use a documentation address: 192.0.2.x, 198.51.100.x, 203.0.113.x, or 2001:db8::/32.',
    allows: [
      'every reserved range, and a private address outside the trees that describe real machines',
      ...Object.entries(WELL_KNOWN_ADDRESSES).map(([ip, reason]) => `${ip} (${reason})`),
      ...allowanceLines(ADDRESS_ALLOWANCES),
    ],
  },
  'incident-id': {
    refuses: 'the id of an internal incident report (three digits)',
    fix: 'say what happened and why the rule exists; the report is not public.',
    allows: ['a longer number, which is demo data of a ticket table'],
  },
  'private-record': {
    refuses: 'the id of a record this repository does not hold (`GD-` and two or three digits)',
    fix: 'state the fact the record decided, or cite the DEC or ADR that carries it here.',
    allows: ['the ids a reader can open: DEC-, ADR-, US- and the spec ids'],
  },
  'home-path': {
    refuses: 'the home directory of a real-looking user',
    fix: 'derive the path at run time, or write /Users/me.',
    allows: [`the placeholder names: ${[...PLACEHOLDER_HOMES].join(', ')}`],
  },
  'mailbox-provider': {
    refuses: 'an e-mail address on a consumer mail provider',
    fix: 'use a reserved domain: name@studio.example, name@example.com.',
    allows: allowanceLines(NOTICE_ALLOWANCES),
  },
  'email-domain': {
    refuses: 'an e-mail address on a domain somebody can own, sovrium.com included',
    fix: 'use a reserved domain (.example, example.com), or a role address of sovrium.com.',
    allows: [
      `the role addresses: ${[...ROLE_MAILBOXES].join(', ')}`,
      'reserved domains, SSH algorithm names, git@host, credentials inside a URL, systemd unit and file names',
      'the file name of a dependency patch, <package>@<version>.patch',
      ...allowanceLines(NOTICE_ALLOWANCES),
    ],
  },
  'phone-number': {
    refuses: 'a phone number that may be assigned to somebody',
    fix:
      'use a number a regulator reserves for fiction: 01 99 00 xx xx, 06 39 98 xx xx (France), ' +
      '555-01xx (US), 020 7946 0xxx, 07700 900xxx (UK), 030 23125 xxx (Germany), ' +
      '020 91x xxxx, 089 011 0xxx (Ireland).',
    allows: ['the ranges the French, US, UK, German and Irish regulators reserve for fiction'],
  },
  'uk-postcode': {
    refuses: 'a UK postcode, which names a handful of real doors',
    fix: 'keep the street and the town, and drop the code: an invented address has none.',
    allows: ['the code in lower case or without its space, which reads as an identifier'],
  },
  'agent-memory': {
    refuses: 'agent memory',
    fix: 'turn a lasting note into a rule, a skill or a doc, and delete the rest.',
    allows: [],
  },
  'archive-folder': {
    refuses: 'a reviews/, research/, audits/, programmes/ or archive/ folder',
    fix: 'the repository holds the product as it is: move the record out, or delete it.',
    allows: [],
  },
  'dated-document': {
    refuses: 'a Markdown file with a date in its name',
    fix: 'rename it to what it says if it describes the product today; otherwise move it out.',
    allows: [],
  },
  'file-type': {
    refuses: 'a recording, a transcript, a log, a database, a key, a spreadsheet or a PDF',
    fix: 'remove the file; product media goes in a folder already allowed, with its reason.',
    allows: FILE_TYPE_ALLOWANCES.map(
      (row) => `${row.prefix} ${row.extensions.map((e) => `.${e}`).join(' ')} (${row.reason})`
    ),
  },
  'advisory-id': {
    refuses: 'a security advisory id that is not known to be published',
    fix:
      'remove it. Once the advisory is PUBLISHED, add the id to ' +
      'scripts/baselines/published-advisories.json; never add a draft, which would disclose it.',
    allows: ['the ids listed in scripts/baselines/published-advisories.json'],
  },
  'media-metadata': {
    refuses: 'an image carrying EXIF, XMP, IPTC or text metadata, or that no reader recognises',
    fix: 'strip it (`exiftool -all= <file>`), then look at what the picture shows.',
    allows: ['an ICC colour profile'],
  },
  ...WORDING_RULES,
} as const satisfies Readonly<Record<string, RuleSpec>>

export const RULE_IDS = Object.keys(PUBLIC_CONTENT_RULES) as readonly RuleId[]

/** The exceptions `--explain` prints for a rule. */
export const allowsOf = (rule: RuleId): readonly string[] => PUBLIC_CONTENT_RULES[rule].allows

export const isRuleId = (value: string): value is RuleId => value in PUBLIC_CONTENT_RULES

// ---------------------------------------------------------------------------
// Path rules: the whole file has to go, so its content is not read
// ---------------------------------------------------------------------------

const DENIED_EXTENSION = /\.(srt|vtt|mp3|wav|mov|mp4|webm|har|log|sqlite|db|pem|key|p12|xlsx|pdf)$/i

/** The rule that refuses this path outright, if any. At most one: the first that applies. */
export const pathRule = (path: string): RuleId | undefined => {
  if (/^\.claude\/agent-memory/.test(path)) return 'agent-memory'
  if (/(?:^|\/)(?:reviews|research|audits|programmes|archive)\//.test(path)) return 'archive-folder'
  if (/\d{4}-\d{2}-\d{2}[^/]*\.mdx?$/i.test(path)) return 'dated-document'
  const extension = DENIED_EXTENSION.exec(path)?.[1]?.toLowerCase()
  if (extension === undefined) return undefined
  const shipped = FILE_TYPE_ALLOWANCES.some(
    (row) => path.startsWith(row.prefix) && row.extensions.includes(extension)
  )
  return shipped ? undefined : 'file-type'
}

export const isRasterImage = (path: string): boolean =>
  /\.(?:png|jpe?g|avif|heic|heif|webp)$/i.test(path)

// ---------------------------------------------------------------------------
// Text rules
// ---------------------------------------------------------------------------

type Match = { readonly rule: RuleId; readonly index: number }

/** Two digits, as machines are numbered: `agent-1` and `server-1` are names in our own examples. */
const MACHINE_NAME = String.raw`(?<![\w-])(?:runner|builder|worker|node|host|server|vps|bastion)-\d{2}(?![\w-])`
const PRIVATE_HOST = new RegExp(`${FORGE_HOST.source}|${MACHINE_NAME}`, 'g')
/**
 * `sovrium/<name>` where the text says it is a repository: a forge URL, an
 * argument of a forge client, an issue on it. On its own the form is also a lint
 * rule, a commit status or a package.
 */
const REPOSITORY_REFERENCE =
  /(?:github\.com[/:]|repos\/|--repo[ =]|-R |uses: |\bissues? (?:on|in|to) `?)sovrium\/([\w-]+)|(?<![\w.@/-])sovrium\/([\w-]+)(?=#\d)/g
const INCIDENT_ID = /\bINC-\d{3}\b/g
const PRIVATE_RECORD = /\bGD-\d{2,3}\b/g
const ADVISORY_ID = /\bGHSA(?:-[0-9a-z]{4}){3}\b/gi
// `route/home/x` and `$ROOT/Users/x` are not the root of a disk.
const HOME_PATH = /(?<![\w.}>)])\/(?:Users|home)\/([\w.-]+)|\b[A-Za-z]:\\+Users\\+([\w.-]+)/g

const PUBLISHED: ReadonlySet<string> = new Set(
  Object.values(publishedAdvisories).flatMap((group) => Object.keys(group))
)

const all = (rule: RuleId, text: string, pattern: RegExp): readonly Match[] =>
  [...text.matchAll(pattern)].map((match) => ({ rule, index: match.index }))

const repositoryMatches = (text: string): readonly Match[] =>
  [...text.matchAll(REPOSITORY_REFERENCE)]
    .filter((match) => {
      const name = match[1] ?? match[2] ?? ''
      return !PUBLIC_REPOSITORIES.has(name) && !PUBLIC_TEMPLATE_REPOSITORY.test(name)
    })
    .map((match) => ({ rule: 'private-repository', index: match.index }))

const homeMatches = (text: string): readonly Match[] =>
  [...text.matchAll(HOME_PATH)]
    .filter((match) => {
      const name = (match[1] ?? match[2] ?? '').toLowerCase().replace(/[.-]+$/, '')
      return name !== '' && !PLACEHOLDER_HOMES.has(name)
    })
    .map((match) => ({ rule: 'home-path', index: match.index }))

const AT_DOMAIN = /@((?:[a-z0-9-]+\.)+[a-z]{2,})/gi
/** Text, or text built at run time: `u${i}` in a template literal, `{{record.slug}}` in a config. */
const LOCAL_PART = /(?:[\w.%+-]|\$\{[^{}]*\}|\{\{[^{}]*\}\})+$/
const INSIDE_URL_CREDENTIALS = /:\/\/[^\s/"'`<>]*$/

/** How far back an address or a URL may start. */
const LOOKBACK = 120

const emailMatches = (path: string, text: string): readonly Match[] => {
  if (allowed(path, NOTICE_ALLOWANCES)) return []
  return [...text.matchAll(AT_DOMAIN)].flatMap((match): readonly Match[] => {
    const before = text.slice(Math.max(0, match.index - LOOKBACK), match.index)
    const local = LOCAL_PART.exec(before)?.[0]
    if (local === undefined || local === 'git' || INSIDE_URL_CREDENTIALS.test(before)) return []
    const domain = (match[1] ?? '').toLowerCase()
    if (
      RESERVED_DOMAIN.test(domain) ||
      NOT_A_TOP_LEVEL_DOMAIN.test(domain) ||
      SSH_ALGORITHM_DOMAIN.test(domain) ||
      PACKAGE_PATCH_FILE.test(domain) ||
      ROLE_MAILBOXES.has(`${local.toLowerCase()}@${domain}`)
    )
      return []
    return [
      {
        rule: MAILBOX_PROVIDER.test(domain) ? 'mailbox-provider' : 'email-domain',
        index: match.index,
      },
    ]
  })
}

// `Chrome/155.0.0.0` is a version and `§3.1.3.3` a section, so a word plus `/` or a `§` excludes.
const IPV4 = /(?<![\w.§-]|[A-Za-z]\/)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\w-]|\.\d)/g
const IPV6_GLOBAL = /(?<![\w:.])[23][0-9a-f]{3}:[0-9a-f:]*[0-9a-f:](?![\w:])/gi

/** An outward code, a space, an inward code: the last two letters are never C, I, K, M, O or V. */
const UK_POSTCODE = /\b[A-Z]{1,2}\d[A-Z\d]? \d[ABD-HJLNP-UW-Z]{2}\b/g

const isPrivateAddress = (a: number, b: number): boolean =>
  a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)

/** Loopback, link-local, shared, benchmark, documentation, multicast and reserved blocks. */
const isReservedAddress = (a: number, b: number, c: number): boolean =>
  a === 0 ||
  a === 127 ||
  a >= 224 ||
  (a === 169 && b === 254) ||
  (a === 100 && b >= 64 && b <= 127) ||
  (a === 198 && (b === 18 || b === 19)) ||
  (a === 192 && b === 0 && (c === 0 || c === 2)) ||
  (a === 198 && b === 51 && c === 100) ||
  (a === 203 && b === 0 && c === 113)

/** Documentation (2001:db8, 3fff), protocol assignments (2001:0-1ff) and 6to4 (2002). */
const RESERVED_IPV6 = /^(?:2001:0?db8:|2001:[01]?[0-9a-f]{0,2}:|2002:|3fff:)/i

const addressMatches = (path: string, text: string): readonly Match[] => {
  if (allowed(path, ADDRESS_ALLOWANCES)) return []
  const v4 = [...text.matchAll(IPV4)].filter((match) => {
    const [a = 0, b = 0, c = 0, d = 0] = match.slice(1).map(Number)
    if ([a, b, c, d].some((octet) => octet > 255)) return false
    if (match[0] in WELL_KNOWN_ADDRESSES || isReservedAddress(a, b, c)) return false
    if (!isPrivateAddress(a, b)) return true
    // A private range (`10.0.0.0/8`) names no machine; a single address in our own docs does.
    return OPERATIONS_TREE.test(path) && text[match.index + match[0].length] !== '/'
  })
  const v6 = [...text.matchAll(IPV6_GLOBAL)].filter(
    ([value]) =>
      (value.includes('::') || value.split(':').length === 8) && !RESERVED_IPV6.test(value)
  )
  return [...v4, ...v6].map((match) => ({ rule: 'ip-address', index: match.index }))
}

const SEPARATOR = String.raw`[ .\u00a0\u202f-]?`
const FRENCH_PHONE = new RegExp(
  String.raw`(?<![\w+.-])(?:(?:\+|00)33${SEPARATOR}(?:\(0\))?${SEPARATOR}[1-9]|0[1-9])(?:${SEPARATOR}\d{2}){4}(?![\w-]|\.\d)`,
  'g'
)
const US_PHONE =
  /(?<![\w.+-])(?:\+1[ .-]?(?:\([2-9]\d{2}\)|[2-9]\d{2})[ .-]?|(?:\([2-9]\d{2}\) ?|[2-9]\d{2}[.-]))[2-9]\d{2}[ .-]?\d{4}(?![\w-]|\.\d)/g
/** Every other country code; France and +1 have their own patterns. */
const OTHER_PHONE = new RegExp(
  String.raw`(?<![\w+./-])\+(?:2(?:0|7|[1-69]\d)|3(?:[0-24-69]|[578]\d)|4(?:[013-9]|2\d)|5(?:[1-8]|[09]\d)|6(?:[0-6]|[789]\d)|7|8(?:[1246]|[0578]\d)|9(?:[0-58]|[679]\d))(?:[ .\u00a0-]?(?:\(0\))?\d){7,12}(?![\w]|[.-]\d)`,
  'g'
)

/** The fixed start of a French number built at run time by an expression after its last digit. */
const FRENCH_PHONE_START = new RegExp(
  String.raw`(?<![\w+.-])(?:(?:\+|00)33${SEPARATOR}[1-9]|0[1-9])(?:${SEPARATOR}\d){4,7}${SEPARATOR}(?=\$\{)`,
  'g'
)

const RESERVED_FRENCH = /^(?:19900|26191|35301|46571|53649|63998)/
/**
 * The UK, German and Irish ranges. Ireland's are 020 91x xxxx (ComReg 08/04, "reserved for
 * filming") and 089 011 0xxx (ComReg 15/136R3, "reserved for drama use", 020 as a whole too).
 */
const RESERVED_OTHER = new RegExp(
  String.raw`^\+(?:44(?:2079460|1632960|1(?:1[3-8]|[2-6]1)4960|1914980|2920180|2896496|7700900|808157|9098790|3069990)` +
    String.raw`|49(?:3023125|6990009|4066969|2214710|8999998)|353(?:2091|890110))`
)

const digits = (value: string): string => value.replace('(0)', '').replace(/[^\d+]/g, '')

const phoneMatches = (text: string): readonly Match[] => {
  const french = [...text.matchAll(FRENCH_PHONE), ...text.matchAll(FRENCH_PHONE_START)].filter(
    ([value]) => {
      const national = digits(value).replace(/^(?:\+33|0033|0)/, '')
      // `0123456789` is the ten digits in order, as a font sample or a character class prints them,
      // and `01 00000000` a hexadecimal column of a system table: neither is a subscriber.
      return (
        !RESERVED_FRENCH.test(national) && national !== '123456789' && !/^\d0{8}$/.test(national)
      )
    }
  )
  const us = [...text.matchAll(US_PHONE)].filter(([value]) => !/55501\d{2}$/.test(digits(value)))
  const other = [...text.matchAll(OTHER_PHONE)].filter(
    ([value]) => !RESERVED_OTHER.test(digits(value))
  )
  return [...french, ...us, ...other].map((match) => ({ rule: 'phone-number', index: match.index }))
}

const matchesIn = (path: string, text: string): readonly Match[] => [
  ...all('private-host', text, PRIVATE_HOST),
  ...(text.includes('sovrium/') ? repositoryMatches(text) : []),
  ...(text.includes('INC-') ? all('incident-id', text, INCIDENT_ID) : []),
  ...(text.includes('GD-') ? all('private-record', text, PRIVATE_RECORD) : []),
  ...(/ghsa-/i.test(text)
    ? [...text.matchAll(ADVISORY_ID)]
        .filter(([id]) => !PUBLISHED.has(`GHSA${id.slice(4).toLowerCase()}`))
        .map((match): Match => ({ rule: 'advisory-id', index: match.index }))
    : []),
  ...(text.includes('Users') || text.includes('/home/') ? homeMatches(text) : []),
  ...(text.includes('@') ? emailMatches(path, text) : []),
  ...addressMatches(path, text),
  ...phoneMatches(text),
  ...all('uk-postcode', text, UK_POSTCODE),
  ...wordingMatches(path, text),
]

/** Every finding in one file: its text, then its own path (line 0). Pure. */
export const scanText = (path: string, text: string): readonly Finding[] => {
  const inText = matchesIn(path, text).toSorted((a, b) => a.index - b.index)
  let line = 1
  let at = 0
  const located = inText.map(({ rule, index }): Finding => {
    for (let next = text.indexOf('\n', at); next !== -1 && next < index;) {
      line += 1
      at = next + 1
      next = text.indexOf('\n', at)
    }
    return { rule, line }
  })
  return [...matchesIn(path, path).map(({ rule }): Finding => ({ rule, line: 0 })), ...located]
}
