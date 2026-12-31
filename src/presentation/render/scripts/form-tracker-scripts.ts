/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { serializeJsonForScript } from '@/domain/kernel/sanitize/json-script-serialization'
import type { DeclaredTracker } from '@/domain/models/app/forms/form-tracker-service'

/**
 * A form's tracking pixels (`analytics.trackers`), each a HELD script: a
 * `<script type="text/plain" data-consent="<purpose>">` the consent banner's
 * runtime turns into a running script only once the visitor has accepted that
 * purpose. Nothing about a tracker runs before: no script, no request, no DNS
 * lookup. A visitor who refuses, who has not chosen, or whose stored choice
 * cannot be read gets nothing (the runtime reads a missing or unreadable choice
 * as no consent).
 *
 * They are drawn on the form's own page only (its address, its `path`, each
 * language): a page placing the form with `formRef` draws none, so a page's
 * address, which the page owns, is never rewritten.
 *
 * Once it runs, each first stops when the browser sends Global Privacy Control
 * or Do Not Track, then takes the query off the address, all but `lang`,
 * before any provider can read it (a prefill or an answer kept from an email
 * may travel there; the form's own scripts keep a copy on the document), then
 * loads the provider's standard loader from the provider. What a provider is
 * told: the page view, and on an accepted submission (`sovrium:form-accepted`
 * naming this form) one conversion: Google Analytics `generate_lead` with the
 * form's name, Meta `Lead`, Google Ads `conversion` to `id/label`. No answer,
 * address or id ever reaches it, and the Meta Pixel is told to configure
 * nothing on its own (`autoConfig` off) before it starts.
 *
 * SECURITY: every value interpolated into the code is a schema-checked id or a
 * form name, written through `serializeJsonForScript` all the same.
 */

/**
 * What every tracker does first: run only in the page's own window (never in a
 * frame, the launcher's included), honour the privacy signals, take the query
 * off the address but its `lang`, which carries no answer.
 */
const PRELUDE =
  'if(window!==window.parent)return;var n=navigator;if(n.globalPrivacyControl===true||n.doNotTrack==="1"||window.doNotTrack==="1")return;' +
  'var h=document.documentElement;if(!h.hasAttribute("data-sovrium-query")){h.setAttribute("data-sovrium-query",location.search);try{var g=new URLSearchParams(location.search).get("lang"),q=g===null?"":"?"+new URLSearchParams({lang:g});if(location.search!==q)history.replaceState(history.state,"",location.pathname+q+location.hash)}catch(e){}}' +
  'var load=function(s){var t=document.createElement("script");t.async=!0;t.src=s;document.head.appendChild(t)};' +
  'var on=function(f){document.addEventListener("sovrium:form-accepted",function(e){if(e.detail&&e.detail.form===F)f()})};'

/** The `gtag` both Google Analytics and Google Ads speak through. */
const GTAG =
  'window.dataLayer=window.dataLayer||[];window.gtag=window.gtag||function(){window.dataLayer.push(arguments)};' +
  'gtag("js",new Date());gtag("config",ID,{page_location:location.origin+location.pathname});' +
  'load("https://www.googletagmanager.com/gtag/js?id="+encodeURIComponent(ID));'

/** Each provider's standard loader and its one conversion. */
const PROVIDER_CODE: Readonly<Record<DeclaredTracker['provider'], string>> = {
  'google-analytics': `${GTAG}on(function(){gtag("event","generate_lead",{form_name:F})});`,
  'google-ads': `${GTAG}on(function(){gtag("event","conversion",{send_to:ID+"/"+LABEL})});`,
  'meta-pixel':
    '!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version="2.0";n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,"script","https://connect.facebook.net/en_US/fbevents.js");' +
    'fbq("set","autoConfig",false,ID);fbq("init",ID);fbq("track","PageView");on(function(){fbq("track","Lead")});',
}

/** One tracker's held code. */
const trackerCode = (formName: string, tracker: DeclaredTracker): string =>
  `!function(){var F=${serializeJsonForScript(formName)},ID=${serializeJsonForScript(tracker.id)},LABEL=${serializeJsonForScript(tracker.conversionLabel ?? '')};${PRELUDE}${PROVIDER_CODE[tracker.provider]}}();`

/** One held tracker: the purpose it waits for, its provider, and its code. */
export interface HeldTracker {
  readonly purpose: string
  readonly provider: DeclaredTracker['provider']
  readonly code: string
}

/** Every tracker of a form, held, one per tracker. A purpose id keeps only id characters. */
export const formHeldTrackers = (
  formName: string,
  trackers: readonly DeclaredTracker[]
): readonly HeldTracker[] =>
  trackers.map((tracker) => ({
    purpose: tracker.consent.replace(/[^A-Za-z0-9_.-]/g, ''),
    provider: tracker.provider,
    code: trackerCode(formName, tracker),
  }))

/**
 * Inside a frame (`?embed=true` on another site, the launcher's frame) the
 * banner is no banner of this site: taken out before it is drawn.
 */
export const FRAMED_CONSENT_BANNER_SCRIPT =
  'if(window!==window.parent){var r=document.querySelector("[data-consent-banner]"),p=document.querySelector("[data-consent-spacer]");if(r)r.remove();if(p)p.remove()}'
