/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The inputs `Public Content` must refuse, one per shape of every rule, and the
 * ones it must let through. Run before the tree is read, so a pattern that
 * stopped matching throws instead of passing.
 *
 * Every refused value is invented AND assembled from fragments: this file is in
 * the tree the gate reads. The two public addresses are in blocks IANA took back
 * and assigns to nobody: the retired 6to4 relay block (RFC 7526) and the closed
 * 6bone (RFC 3701), so neither is anybody's machine.
 */

import { imageMetadata } from '../image-metadata'
import { pathRule, RULE_IDS, scanText, type RuleId } from './public-content-rules'
import type { Canary } from './canaries'

export interface ContentProbe {
  /** The rule that must fire; absent when no rule may. */
  readonly rule?: RuleId
  readonly path?: string
  readonly text?: string
  readonly image?: Uint8Array
}

const join = (...parts: readonly string[]): string => parts.join('')
const NEUTRAL_PATH = 'src/canary.md'

const bytes = (...parts: readonly (string | readonly number[])[]): Uint8Array =>
  Uint8Array.from(
    parts.flatMap((part) =>
      typeof part === 'string' ? [...part].map((c) => c.charCodeAt(0)) : [...part]
    )
  )

/** A JPEG whose only segment before the pixels is an EXIF one. */
export const JPEG_WITH_EXIF = bytes([0xff, 0xd8, 0xff, 0xe1, 0, 8], 'Exif', [0, 0, 0xff, 0xda])
/** A JPEG whose pixels happen to spell the marker. */
const JPEG_WITH_THE_LETTERS = bytes([0xff, 0xd8, 0xff, 0xda, 0, 2], 'Exif')

const refused = (
  rule: RuleId,
  name: string,
  probe: Omit<ContentProbe, 'rule'>
): Canary<ContentProbe> => ({
  name: `${rule}: ${name}`,
  input: { rule, ...probe },
  expect: 'flag',
  why: `the ${rule} rule no longer sees ${name}, so the tree reads clean of it whatever it holds.`,
})

const letThrough = (name: string, text: string, path?: string): Canary<ContentProbe> => ({
  name,
  input: { text, ...(path === undefined ? {} : { path }) },
  expect: 'silent',
  why: `the gate now refuses ${name}, which it tells people to write.`,
})

export const PUBLIC_CONTENT_CANARIES: readonly Canary<ContentProbe>[] = [
  refused('private-host', 'a self-hosted forge', {
    text: join('see https://git', '.zz-canary.com/x'),
  }),
  refused('private-host', 'a forge on a deeper domain', {
    text: join('git clone forge', '.dev.zz-canary.fr:a/b'),
  }),
  refused('private-host', 'a numbered machine', { text: join('it ran on builder', '-07 today') }),
  refused('private-repository', 'an issue on a repository', {
    text: join('an issue on `sovrium', '/zz-canary`'),
  }),
  refused('private-repository', 'an issue number', { text: join('see sovrium', '/zz-canary#12') }),
  refused('private-repository', 'a clone address', {
    text: join('git@github.com:sovrium', '/zz-canary.git'),
  }),
  refused('ip-address', 'a public IPv4 address', { text: join('ssh root@192', '.88.99.7') }),
  refused('ip-address', 'a public IPv6 address', { text: join('at 3ffe', ':1900:4545::9 now') }),
  refused('ip-address', 'a private address in a workflow', {
    path: '.github/workflows/canary.yml',
    text: join('tcp://10', '.4.4.9:2375'),
  }),
  refused('incident-id', 'an incident id', { text: join('since INC', '-042') }),
  refused('private-record', 'the id of a record kept elsewhere', {
    text: join('ruled in GD', '-114'),
  }),
  refused('home-path', 'a macOS home', { text: join('/Users/', 'jdupontel/Codes') }),
  refused('home-path', 'a Linux home', { text: join('file:///home/', 'jdupontel/x') }),
  refused('home-path', 'an escaped Windows home', { text: join('C:\\\\Users\\\\', 'jdupontel') }),
  refused('mailbox-provider', 'a consumer mailbox', { text: join('zz.canary@', 'gmail.com') }),
  refused('mailbox-provider', 'a French provider', { text: join('zz.canary@', 'free.fr') }),
  refused('email-domain', 'an ownable domain', { text: join('zz@canary-studio', '.fr') }),
  refused('email-domain', 'a personal address of ours', {
    text: join('zz.canary@', 'sovrium.com'),
  }),
  refused('email-domain', 'an address built in a template literal', {
    text: join('`u$', '{i}@canary-studio', '.fr`'),
  }),
  refused('email-domain', 'an address built in a config expression', {
    text: join('{{record.slug}}@canary-studio', '.fr'),
  }),
  refused('email-domain', 'an address beside the name of a dependency patch', {
    text: join('"css-select@5.2.2": "patches/css-select@5.2.2.patch" zz@canary-studio', '.fr'),
  }),
  refused('email-domain', 'an address on a numeric domain', {
    text: join('zz.canary@', '163.com'),
  }),
  refused('phone-number', 'a French number built in a template literal', {
    text: join('`+3367', '01122$', '{i}`'),
  }),
  refused('email-domain', "an address in a vendor's document", {
    path: 'scripts/library/sources/brevo/openapi.yaml',
    text: join('zz@canary-studio', '.fr'),
  }),
  refused('uk-postcode', 'a postcode', { text: join('Bristol BS8', ' 3HT') }),
  refused('phone-number', 'a French mobile', { text: join('06 7', '0 11 22 33') }),
  refused('phone-number', 'an E.164 French number', { text: join('+3314', '2001122') }),
  refused('phone-number', 'a US number', { text: join('(212) 5', '55-4567') }),
  refused('phone-number', 'a German number', { text: join('+49 4', '0 1234 5678') }),
  refused('phone-number', 'an Irish number beside the reserved range', {
    text: join('+353 2', '0 555 0101'),
  }),
  refused('phone-number', 'an Irish mobile beside the reserved range', {
    text: join('+353 8', '9 011 1234'),
  }),
  refused('agent-memory', 'a memory note', { path: '.claude/agent-memory/a/note.md' }),
  refused('archive-folder', 'a nested review', { path: 'docs/a/reviews/index.md' }),
  refused('archive-folder', 'a study of a template', {
    path: 'docs/user-stories/template-apps/zz-canary/research/study.md',
  }),
  refused('dated-document', 'a dated document', { path: 'docs/plan-2026-01-31.md' }),
  refused('file-type', 'a transcript', { path: 'docs/interview.srt' }),
  refused('file-type', 'a key in a folder allowed for media', { path: 'src/templates/a/id.pem' }),
  refused('advisory-id', 'an unlisted advisory', { text: join('GHSA-', 'zzzz-2222-3333') }),
  refused('media-metadata', 'an EXIF segment', { path: 'a.jpg', image: JPEG_WITH_EXIF }),
  refused('media-metadata', 'a file no reader recognises', {
    path: 'a.png',
    image: bytes('not an image'),
  }),
  refused('private-link', 'an artifact link', {
    text: join('https://claude', '.ai/artifact/', 'ZzCanaryZzCanary12'),
  }),
  refused('private-link', 'a session link', {
    text: join('https://claude', '.ai/code/session_', '01ZzCanaryZzCanary'),
  }),
  refused('private-link', 'a conversation link', {
    text: join('https://claude', '.ai/chat/', '00000000-1111-2222'),
  }),
  refused('mirror-wording', 'a tree described as a copy', {
    text: join('the filtered', ' mirror drops it'),
  }),
  refused('mirror-wording', 'a phrase wrapped inside a comment', {
    text: join(' * a script kept outside', '\n * this repository'),
  }),
  refused('mirror-wording', 'a tree nobody else sees', {
    text: join('it never leaves', ' the monorepo'),
  }),
  refused('company-number', 'a SIREN with its checksum', { text: join('SIREN 100', ' 000 009') }),
  refused('company-number', 'a SIRET with its checksum', {
    text: join('siret: "100', '00000900017"'),
  }),
  refused('company-number', 'a VAT number with its key', { text: join('FR88 1', '00000009') }),
  refused('programme-label', 'a numbered wave', { text: join('it lands in wave', ' 2b') }),
  refused('programme-label', 'a numbered round', { text: join('since canvas round', ' 33') }),
  refused('departed-folder', 'an app that left', { text: join('see `apps/', 'website/app.ts`') }),
  refused('departed-folder', 'an archive that left', { text: join('in docs/', 'archive/x.md') }),
  refused('memory-citation', 'a link to a note', {
    text: join('under SQLite ([[project', '-zz-canary]])'),
  }),
  refused('memory-citation', 'a note id after the word memory, wrapped in a comment', {
    text: join('// (see\n  // memory: project', '_zz_canary for the pattern)'),
  }),
  refused('memory-citation', 'a memory named as the source', {
    text: join('no job-level mutex (project', ' memory), so'),
  }),
  refused('memory-citation', 'a note id on its own', {
    text: join('gated (per `feedback', '_zz_canary_in_env`)'),
  }),
  letThrough(
    'an example forge, a property chain and a one-digit name',
    'https://git.example.com/a gitlab.example.com git.stdout.on() forgejo.calls.map agent-1 server-1 localhost:3000'
  ),
  letThrough(
    'the public repositories, lint rules, statuses and the Homebrew tap',
    'https://github.com/sovrium/sovrium/issues/12 git@github.com:sovrium/homebrew-tap.git sovrium/sovrium#19 ' +
      'https://github.com/sovrium/blog-template gh issue list -R sovrium/scoop-bucket ' +
      'sovrium/no-vendor-import sovrium/e2e-green brew upgrade sovrium/tap/sovrium'
  ),
  letThrough(
    'reserved e-mail domains, role addresses and unit names',
    'a@example.com b@studio.example c@mail.acme.test security@sovrium.com app@crm.service git@github.com'
  ),
  letThrough(
    'credentials inside a URL and SSH algorithm names',
    'postgres://me:secret@db.acme.com/x chacha20-poly1305@openssh.com'
  ),
  letThrough(
    'the file name of a dependency patch, a prerelease included',
    '"patches/css-select@5.2.2.patch" "patches/drizzle-orm@1.0.0-rc.6.patch"',
    'patches/cheerio-select@2.1.0.patch'
  ),
  letThrough(
    'documentation and private addresses, versions and section numbers',
    '192.0.2.1 198.51.100.7 203.0.113.9 10.0.0.5 127.0.0.1 Chrome/155.0.0.0 §3.1.3.7 2001:db8::1'
  ),
  letThrough('a private range in a workflow', 'deny 10.0.0.0/8', '.github/workflows/canary.yml'),
  letThrough(
    'numbers reserved for fiction',
    '01 99 00 12 34, +33 6 39 98 12 34, (415) 555-0142, +44 20 7946 0018, +49 30 23125 001'
  ),
  letThrough(
    'Irish numbers reserved for drama',
    '+353 20 910 1037, +353 (0)20 919 9999, +353 89 011 0123'
  ),
  letThrough('placeholder homes and a /home route', '/Users/me/x /home/default x/home/anybody'),
  letThrough(
    'reserved values built at run time',
    '`u${i}@studio.example` `u${i}@booking.example.com` `+3363998${i}` `https://u:${SECRET}@db.acme.com/x`'
  ),
  letThrough('a column of zeros, which is no subscriber', '01 00000000 +33100000000'),
  letThrough(
    'identifiers shaped like a postcode',
    'bs8 3ht BS83HT T1 2 A1 3MK SHA256 2AB PG16 2MB'
  ),
  letThrough(
    'claude.ai sign-in addresses and OAuth client ids',
    'https://claude.ai/api/mcp/auth_callback https://claude.ai/oauth/mcp-oauth-client-metadata ' +
      'https://claude.ai/oauth/client.json https://claude.ai/design'
  ),
  letThrough(
    'company numbers that fail their checksum',
    'SIREN 100 000 008, SIRET 100 000 009 00018, FR89 100000009'
  ),
  letThrough('nine digits nothing calls a company number', join('100 000', ' 009 rows')),
  letThrough(
    'a template helper, a verb, and a mirror of something else',
    '{{round 2.5 1}} rounds 10 to 59 seconds; round > 0; a wave of 3 changes; the mirror of the grid'
  ),
  letThrough(
    'an invented app in an example, and data that stays on the machine',
    'sovrium start apps/crm/app.yaml; the key never leaves the machine'
  ),
  letThrough(
    'a sentence about the memory of an assistant',
    'No agent keeps project memory (§ No project memory). Flag a `memory:` key, or a path under ' +
      '`.claude/agent-memory/`. The first 200 lines of the auto-memory `MEMORY.md` load.'
  ),
  letThrough(
    "the product's agent memory, RAM, and a key that starts like a note",
    'the facts in the agent memory namespace; one row per user, in memory; user memory: 4 GB; ' +
      '`project_doc_max_bytes` REFERENCE_MIN_HOST_CPUS "feedback_options_status_transitions" **:[[cmdk-group-heading]]:px-2'
  ),
  letThrough('a published advisory', 'GHSA-px8p-9vwx-vf98'),
  letThrough('a demo ticket number', 'INC-2207'),
  letThrough(
    'the ids of records a reader can open',
    'DEC-114 ADR-035 US-FORMS-002 GD-2207 UGD-114'
  ),
  {
    name: 'marker letters in the pixels of an image',
    input: { path: 'a.jpg', image: JPEG_WITH_THE_LETTERS },
    expect: 'silent',
    why: 'the metadata reader searches bytes instead of walking segments, so random pixels fail.',
  },
]

/** Every rule must have a probe that makes it fire; a rule without one is unproven. */
export const rulesWithoutCanary = (
  canaries: readonly Canary<ContentProbe>[] = PUBLIC_CONTENT_CANARIES
): readonly RuleId[] => {
  const proven = new Set(canaries.map((canary) => canary.input.rule))
  return RULE_IDS.filter((rule) => !proven.has(rule))
}

export const imageHasFinding = (image: Uint8Array): boolean => {
  const metadata = imageMetadata(image)
  return metadata.kind === 'unknown-container' || metadata.blocks.length > 0
}

/** The rules one probe fires, through the predicates the real scan uses. */
export const classifyProbe = (probe: ContentProbe): boolean => {
  const path = probe.path ?? NEUTRAL_PATH
  const denied = pathRule(path)
  const fired: readonly RuleId[] = [
    ...(denied === undefined ? [] : [denied]),
    ...(probe.text === undefined ? [] : scanText(path, probe.text).map((finding) => finding.rule)),
    ...(probe.image !== undefined && imageHasFinding(probe.image)
      ? ['media-metadata' as const]
      : []),
  ]
  return probe.rule === undefined ? fired.length > 0 : fired.includes(probe.rule)
}
