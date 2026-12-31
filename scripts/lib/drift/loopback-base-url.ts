/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The deploy-example trap: a fenced example that publishes the app port on
 * every interface AND sets a loopback `BASE_URL`.
 *
 * Sovrium decides its security posture from `BASE_URL`, not from the address
 * it listens on: a loopback `BASE_URL` turns off the cross-site request origin
 * check and the `Secure` cookie attribute. Paired with `-p 3000:3000` (or a
 * compose `ports:` entry with no host address), that is a public app running
 * with its local-development posture — and readers copy deploy examples
 * verbatim. The published deploy guides were rewritten to avoid it; this rule
 * keeps any published example from reintroducing it.
 *
 * One fence is one example, so the pair is judged per fence. A fence that
 * only sets a loopback `BASE_URL` (a local run) or only publishes a port (with
 * a public `BASE_URL`) is fine.
 *
 * Imported by `scripts/drift/check-docs-config-fences.ts`, which owns the
 * corpus walk and reports these findings beside its decode findings.
 */

import { runCanaries, type Canary } from './canaries'
import { assertFloors } from './floors'

/** `http(s)://` + a loopback or unspecified host. */
const LOOPBACK_URL_RE =
  /^https?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:\/|$)/i

/** `BASE_URL=…`, `BASE_URL: …`, `-e BASE_URL=…` — never `OLLAMA_BASE_URL`. */
const BASE_URL_ASSIGNMENT_RE = /(?<![A-Za-z0-9_])BASE_URL\s*[:=]\s*["']?([^\s"',}]+)/g

/** `-p <spec>` / `--publish <spec>` / `--publish=<spec>` in a shell example. */
const PUBLISH_FLAG_RE = /(?:^|\s)(?:-p|--publish)(?:\s+|=)["']?([^\s"']+)/g

/** Host addresses that keep a published port off the network. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])

/** True when a port spec (`3000`, `3000:3000`, `0.0.0.0:3000:3000`) listens beyond loopback. */
export const publishesBeyondLoopback = (spec: string): boolean => {
  const parts = spec.replace(/\/(?:tcp|udp)$/, '').split(':')
  // `CONTAINER` or `HOST:CONTAINER` → every interface. `IP:HOST:CONTAINER` → that IP.
  if (parts.length < 3) return true
  const host = spec.startsWith('[') ? spec.slice(0, spec.indexOf(']') + 1) : (parts[0] ?? '')
  return !LOOPBACK_HOSTS.has(host)
}

/** The loopback `BASE_URL` values a fence sets. */
const loopbackBaseUrls = (body: string): readonly string[] =>
  [...body.matchAll(BASE_URL_ASSIGNMENT_RE)]
    .map((match) => match[1] ?? '')
    .filter((value) => LOOPBACK_URL_RE.test(value))

/** Port specs a compose `ports:` block (inline or list) publishes. */
const composePortSpecs = (body: string): readonly string[] => {
  const lines = body.split('\n')
  return lines.flatMap((line, index) => {
    const header = /^(\s*)ports:\s*(.*)$/.exec(line)
    if (header === null) return []
    const inline = header[2] ?? ''
    if (inline.startsWith('[')) {
      return [...inline.matchAll(/["']?([^\s"',[\]]+)["']?/g)].map((m) => m[1] ?? '')
    }
    const indent = (header[1] ?? '').length
    const items: string[] = []
    for (const next of lines.slice(index + 1)) {
      const item = /^(\s*)-\s*["']?([^\s"']+)["']?/.exec(next)
      if (item === null || (item[1] ?? '').length <= indent) break
      items.push(item[2] ?? '')
    }
    return items
  })
}

/** Every port spec a fence publishes, shell flags and compose blocks together. */
export const publishedPortSpecs = (body: string): readonly string[] => [
  ...[...body.matchAll(PUBLISH_FLAG_RE)].map((match) => match[1] ?? ''),
  ...composePortSpecs(body),
]

/** The finding for one fence, or `undefined` when it does not carry the trap. */
export const loopbackPairing = (body: string): string | undefined => {
  const loopback = loopbackBaseUrls(body)
  const exposed = publishedPortSpecs(body).filter(publishesBeyondLoopback)
  if (loopback.length === 0 || exposed.length === 0) return undefined
  return `publishes ${exposed.join(', ')} beyond loopback with BASE_URL=${loopback.join(', ')}`
}

/** One located finding. */
export interface LoopbackPairingFinding {
  readonly source: string
  readonly line: number
  readonly detail: string
}

/** Every fence in `markdown` that pairs a public port with a loopback `BASE_URL`. */
export const findLoopbackPairings = (
  source: string,
  markdown: string
): readonly LoopbackPairingFinding[] =>
  [...markdown.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].flatMap((match) => {
    const detail = loopbackPairing(match[1] ?? '')
    if (detail === undefined) return []
    const line = markdown.slice(0, match.index).split('\n').length
    return [{ source, line, detail }]
  })

const CANARIES: readonly Canary<string>[] = [
  {
    name: 'docker run publishing every interface with a localhost BASE_URL',
    input: 'docker run -p 3000:3000 -e BASE_URL=http://localhost:3000 sovrium',
    expect: 'flag',
    why: 'The shell form of the trap is no longer recognised, so a deploy guide can teach it again.',
  },
  {
    name: 'compose list entry with no host address and a 127.0.0.1 BASE_URL',
    input:
      'services:\n  app:\n    ports:\n      - "3000:3000"\n    environment:\n      BASE_URL: http://127.0.0.1:3000\n',
    expect: 'flag',
    why: 'The compose form of the trap is no longer recognised.',
  },
  {
    name: 'compose port bound to loopback behind a proxy',
    input: "ports: ['127.0.0.1:3000:3000']\nenvironment:\n  BASE_URL: http://localhost:3000\n",
    expect: 'silent',
    why: 'A loopback-bound port is flagged, so the safe pattern the guides teach reads as the trap.',
  },
  {
    name: 'public BASE_URL with a published port',
    input: 'docker run -p 3000:3000 -e BASE_URL=https://app.example.com sovrium',
    expect: 'silent',
    why: 'Every published port is flagged regardless of BASE_URL, so no deploy example can pass.',
  },
  {
    name: 'another service’s *_BASE_URL',
    input: 'docker run -p 3000:3000 -e OLLAMA_BASE_URL=http://localhost:11434 sovrium',
    expect: 'silent',
    why: 'A suffix match reads OLLAMA_BASE_URL as the app address.',
  },
]

/** Prove the classifier in both directions before the corpus is read. */
export const runLoopbackPairingCanaries = (): void =>
  runCanaries('loopback-base-url', CANARIES, (body) => loopbackPairing(body) !== undefined)

/** Fences carrying a `BASE_URL` assignment the corpus must hold, or the walk is blind. */
const MIN_BASE_URL_FENCES = 4

/**
 * Run the canaries, read every published doc, and return the findings.
 * THROWS (via the floor) when fewer than {@link MIN_BASE_URL_FENCES} fences set
 * a `BASE_URL` at all: that is a broken walk, not a corpus with no deploy examples.
 */
export const scanLoopbackPairings = async (
  root: string,
  files: readonly string[]
): Promise<readonly LoopbackPairingFinding[]> => {
  runLoopbackPairingCanaries()
  const markdowns = await Promise.all(
    files.map(async (source) => ({ source, text: await Bun.file(`${root}/${source}`).text() }))
  )
  const fencesWithBaseUrl = markdowns
    .flatMap(({ text }) => [...text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)])
    .filter((match) => /(?<![A-Za-z0-9_])BASE_URL\s*[:=]/.test(match[1] ?? '')).length
  assertFloors([
    {
      check: 'check-docs-config-fences',
      name: 'fenced example(s) setting BASE_URL',
      actual: fencesWithBaseUrl,
      min: MIN_BASE_URL_FENCES,
      why: 'The deploy guides set BASE_URL in their examples; reading none means the loopback-pairing rule judged nothing.',
    },
  ])
  return markdowns.flatMap(({ source, text }) => findLoopbackPairings(source, text))
}

/** The report section for the findings, or `''` when there are none. */
export const formatLoopbackPairings = (findings: readonly LoopbackPairingFinding[]): string =>
  findings.length === 0
    ? ''
    : [
        `Published examples that pair a public port with a loopback BASE_URL: ${findings.length}.`,
        'A loopback BASE_URL turns off the CSRF origin check and Secure cookies; with the port',
        'published on every interface, a reader who copies it runs a public app that way. Bind',
        'the port to 127.0.0.1 behind a proxy, or set BASE_URL to the public https:// address.',
        '',
        ...findings.map((f) => `  ${f.source}:${f.line}   ${f.detail}`),
      ].join('\n')
