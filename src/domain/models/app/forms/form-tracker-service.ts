/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The tracking pixels a form names (`analytics.trackers`), read from the
 * config alone: the hosts each provider needs, by the security policy's
 * directive, the consent purposes they name, and which serves draw them.
 */

/** A provider of the closed list. */
export type TrackerProvider = 'google-analytics' | 'meta-pixel' | 'google-ads'

/** One declared tracker, as this reading needs it. */
export interface DeclaredTracker {
  readonly provider: TrackerProvider
  readonly id: string
  readonly consent: string
  readonly conversionLabel?: string
}

/**
 * The hosts a provider's standard loader reaches, by security-policy directive:
 * its scripts and its connections. Images are not listed: a tracked form's
 * policy restricts none, so a picture the form draws from another site loads.
 */
interface ProviderHosts {
  readonly script: readonly string[]
  readonly connect: readonly string[]
}

const GOOGLE_TAG = 'https://www.googletagmanager.com'

/** Exactly the hosts each provider's standard snippet loads from and sends to. */
export const TRACKER_HOSTS: Readonly<Record<TrackerProvider, ProviderHosts>> = {
  'google-analytics': {
    script: [GOOGLE_TAG],
    connect: [GOOGLE_TAG, 'https://*.google-analytics.com', 'https://*.analytics.google.com'],
  },
  'meta-pixel': {
    script: ['https://connect.facebook.net'],
    connect: ['https://connect.facebook.net', 'https://www.facebook.com'],
  },
  'google-ads': {
    script: [GOOGLE_TAG, 'https://www.googleadservices.com', 'https://googleads.g.doubleclick.net'],
    connect: ['https://googleads.g.doubleclick.net', 'https://www.google.com'],
  },
}

/** The hosts a set of trackers needs, by directive, each listed once, in a stable order. */
export const trackerHosts = (trackers: readonly DeclaredTracker[]): ProviderHosts => {
  const union = (pick: (hosts: ProviderHosts) => readonly string[]): readonly string[] =>
    [...new Set(trackers.flatMap((tracker) => pick(TRACKER_HOSTS[tracker.provider])))].toSorted()
  return {
    script: union((hosts) => hosts.script),
    connect: union((hosts) => hosts.connect),
  }
}

/** The app's trackers on a form, as declared, or none. */
export const trackersOf = (form: {
  readonly analytics?: { readonly trackers?: readonly DeclaredTracker[] | undefined } | undefined
}): readonly DeclaredTracker[] => form.analytics?.trackers ?? []

/** What one serve of a form's own page is, as far as its trackers go. */
export interface TrackerServe {
  /** Served for a frame (`?embed=true`): no banner, no tracker. */
  readonly framed: boolean
  /** A draft, which only its admin previews. */
  readonly draft: boolean
  /**
   * The serve carries a key to someone's answers: an edit link, a resume link
   * (`?resume`, spent or not), or a draft kept for the visitor.
   */
  readonly carriesToken: boolean
}

/**
 * The trackers one serve of the form's own page draws, and names the hosts of
 * in its policy: the form's, unless the page is framed, a draft's preview, or
 * carries a key to someone's answers, whatever the config says.
 */
export const trackersServed = (
  form: Parameters<typeof trackersOf>[0],
  serve: TrackerServe
): readonly DeclaredTracker[] =>
  serve.framed || serve.draft || serve.carriesToken ? [] : trackersOf(form)

/** The node at `segments` of the parsed config, or `undefined`. */
const nodeAt = (document: unknown, segments: readonly (string | number)[]): unknown =>
  segments.reduce<unknown>(
    (node, segment) =>
      typeof node === 'object' && node !== null
        ? (node as Record<string | number, unknown>)[segment]
        : undefined,
    document
  )

/**
 * Why a tracker provider the list no longer offers is refused, naming the form
 * that declares it, or `undefined` for any other value. Google Tag Manager is
 * not offered: a container runs code its owner writes elsewhere, so it belongs
 * on a page's `meta.analytics`, never beside a form's answers.
 */
export const retiredTrackerProviderHint = (
  discriminant: string,
  value: string,
  segments: readonly (string | number)[],
  document: unknown
): string | undefined => {
  if (discriminant !== 'provider' || value !== 'google-tag-manager') return undefined
  const [root, index, analytics, trackers] = segments
  if (root !== 'forms' || analytics !== 'analytics' || trackers !== 'trackers') return undefined
  const name = nodeAt(document, ['forms', index ?? -1, 'name'])
  const form = typeof name === 'string' ? `Form "${name}"` : 'A form'
  return `${form}: google-tag-manager is not offered as a tracker, since a container runs code written elsewhere; put Tag Manager on a page's meta.analytics instead`
}
