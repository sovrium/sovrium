# Set up analytics and visitor consent

> Choose what the built-in analytics stores, whether it waits for a visitor's acceptance, and how visitors object, and see what each choice leaves for you to decide.

Sovrium measures your audience on your own server, with no cookie. You choose what each event keeps, whether measuring waits for acceptance, and how visitors object. This guide is not legal advice.

```yaml
analytics:
  profile: audience-only # the default
```

The option tables are in **Analytics** and **Visitor Consent**.

## 1. Choose a profile

`analytics.profile` decides what each event keeps. The server applies it, whatever the tracker sends.

| Profile                   | A page view keeps                                                                        | Short-link clicks, QR scans, form submissions | Reports                                            |
| ------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------- | -------------------------------------------------- |
| `audience-only` (default) | The path without its query string, the referring host, device, browser, system, language | One identifier shared by every event          | Rounded counts, by the day; individual rows hidden |
| `full`                    | All of that, plus the page title, the full referrer, UTM values, the screen size         | A per-visitor identifier                      | Stored counts, by the hour; events listed          |

:::details How `audience-only` rounds reports

- A count from 1 to 9 reads 10, any other count the nearest 10, and 0 stays 0. Shares use the rounded counts.
- An hourly series is refused.
- `GET /api/analytics/events` lists custom events only, without identifiers.

:::

:::details What switching profiles does to stored events

- **Switching to `audience-only` rewrites stored events** at the next start: the excluded fields are stripped for good. Take a backup first if you may need them.
- **An upgrade can do the same.** With no `profile`, the first start on a database that holds no recorded profile strips existing events.
- **Restoring a backup taken under `full`** sweeps again at the next start.
- **Switching to `full`** touches nothing. Older rows stay minimised.

:::

## 2. Browser signals always stop measuring

A browser sending Do Not Track (`DNT: 1`) or Global Privacy Control (`Sec-GPC: 1`) has no page views, clicks, QR scans or form-submission events recorded. Its forms are still saved. No setting turns either signal off.

What GPC means outside the United States is not settled, so say in your notice how you treat it.

## 3. Choose how visitors decide

- **An opt-out**: the `consent-choice` component. The tracker runs, and a visitor turns it off. Place it on your privacy page. See **Interactive Components**.
- **A banner**: the `consent` key. With an `analytics` purpose, the tracker waits until the visitor accepts. See **Visitor Consent**.

```yaml
consent:
  purposes:
    - id: analytics
      label: Audience measurement
      description: Counts visits to our pages so we can see what people read.
  policyHref: /privacy
```

| Setup                                    | Tracker                                      | Banner                                            |
| ---------------------------------------- | -------------------------------------------- | ------------------------------------------------- |
| `audience-only`, no `analytics` purpose  | Runs unless GPC, DNT or the opt-out stops it | None for analytics; `consent-choice` still needed |
| `full`, no `analytics` purpose           | The same, storing every field                | None; consent may be required                     |
| Any profile, with an `analytics` purpose | Held until accepted                          | Yes                                               |

A banner needs its control too: add a `consent-choice` naming the purpose, so a visitor can change their mind later.

:::details When the banner and the signals disagree

- **A signal beats an acceptance.** Your reports count fewer people than accepted.
- **Signals do not reach what the banner gates.** Page scripts and `meta.analytics` providers follow the banner alone.
- **`consent` with `meta.analytics` providers is refused at validation** without an `analytics` purpose. Declare one.

:::

## 4. Account for what the gate does not hold

The server cannot read a choice kept in the browser, so it records these events before any acceptance and after a refusal. Your notice must cover them.

| Event                              | Stopped by GPC or DNT | Identifier under `full`        | How to stop it                         |
| ---------------------------------- | --------------------- | ------------------------------ | -------------------------------------- |
| Short-link click                   | Yes                   | Per visitor                    | Turn analytics off                     |
| QR scan                            | Yes                   | Per visitor                    | Turn analytics off                     |
| Form submission                    | Yes                   | Per submitter                  | `analytics.enabled: false` on the form |
| An automation's `analytics` action | No                    | None; the event has no visitor | Remove the action, or what it sends    |

An automation's event stores whatever properties you send it, on either profile.

:::details Other things the banner does not hold back

- **What the page loads**: iframes and embeds, images and fonts from another site, a `customHTML` block, `meta.customElements`, and any request an accepted script makes. An embed sends its site the visitor's request whatever your banner says.
- **Pages the engine draws itself**: its not-found page draws no banner and keeps the tracker held. Its error page and a standalone form page (`forms[].path`) draw no banner and carry no tracker.
- **Erasure**: erasing a signed-in person deletes their form submissions and, under `full`, the events that pointed at them. Page views and clicks age out with `retentionDays`.

:::

## What the browser keeps

The visitor's choice, under the `localStorage` key `sovrium.consent`, written when they answer:

| Field           | Holds                                                                              |
| --------------- | ---------------------------------------------------------------------------------- |
| `v`             | The format version.                                                                |
| `configVersion` | The purposes the choice was made against. When they change, the banner asks again. |
| `at`            | The day the choice was made, not a time.                                           |
| `purposes`      | Each purpose, `granted` or `denied`.                                               |

It holds no identifier and the server keeps no copy, so you cannot prove from your data that a visitor accepted. A choice lasts `expiresAfterDays` days, 180 unless you set another value.

## What remains yours

- **The legal basis.** Consent or another basis is your decision. `audience-only` reduces what is stored; it does not decide the question.
- **The notice.** Name what you collect, why, for how long, and how you treat the signals. Start from the draft below.
- **The control's place.** A `consent-choice` nobody can find is not a way to object.
- **No cross-referencing.** Nothing stops an automation or an export from joining analytics to your records. Keep it from happening.
- **Paths that name people.** A path like `/members/alice` is stored as written. List it under `analytics.excludedPaths`, or move the name out of the URL.
- **Retention.** `analytics.retentionDays` defaults to 365. Set the period you can justify.
- **The assessment.** Keep your conclusion, and revisit it when the setup changes.

### A notice to start from

Keep the paragraph for your profile, fill in the brackets, and add your embeds, scripts and `meta.analytics` providers. It is a draft, not legal advice.

```text
Audience measurement. We measure visits to this site with analytics built into the
software that runs it, on our own servers, to see [which pages are read and where
visitors come from]. It sets no cookie and sends nothing to another company. We keep
this data for [365] days.

Each event is stored with its date and time, a visitor identifier that changes every
day and a session identifier.

[audience-only] For a page view we keep the page address without its query string, the
referring site, and your device type, browser, operating system and language. For a
link you follow out of this site, we keep where it went and the page it was on, without
query strings. For a short link or QR code, we keep the link, where it led, and your
device type, browser and operating system. For a form, we keep which form was
submitted. Those last three carry one identifier shared by every visitor. Our reports
show rounded counts by the day.

[full] For a page view we keep the page address, its title, the full address you came
from, campaign values, your screen size, and your device type, browser, operating
system and language. For a link you follow out of this site, we keep the full
addresses. For a short link, a QR code or a form submission, we also keep a per-visitor
identifier, and for a form, the id of your submission. Our reports show counts by the
hour, and our administrators can list individual events.

How to object. Use the control at [link to your consent-choice]. Your choice stays in
your browser and holds no identifier. If your browser sends Global Privacy Control or
Do Not Track, we record no page views, outbound clicks, short-link clicks, QR scans or
form submission events. The control does not reach short-link clicks, QR scans or form
submission events, because our server answers them without reading your choice; [how
to reach us about them].
```

With an `analytics` purpose, add that page views wait until the visitor accepts, and that short-link clicks, QR scans and form submission events do not.

### One regulator's framework: the CNIL

France's CNIL describes [conditions under which audience measurement may run without prior consent](https://www.cnil.fr/fr/cookies-et-autres-traceurs/regles/cookies-solutions-pour-les-outils-de-mesure-daudience) and publishes a [self-assessment tool, dated July 2025](https://cnil.fr/sites/default/files/2025-07/outil_d_auto-evaluation_mesure_d_audience.pdf). Under `audience-only`:

| The CNIL's objective                               | What the engine provides                                                                                    | What is left to you                                                                  |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| The only purpose is measuring the site's audience  | Fields limited to counting an audience                                                                      | Using the figures for that purpose alone; keeping custom automation events out of it |
| The tool does not follow a person outside the site | No cookie; nothing sent to another service by the built-in analytics; UTM values and full referrers dropped | Third-party scripts, embeds and `meta.analytics` providers, which are separate       |
| The data only produces statistics                  | Rounded, daily reports; no listing of page views or clicks                                                  | Judging whether your traffic and your paths can still single someone out             |
| A person's right to object is respected            | `consent-choice`, kept in the visitor's browser                                                             | Placing it, usually on the privacy page                                              |
| The provider acts as a processor                   | You run the engine; analytics data stays on your server and Sovrium does not receive it                     | Your own hosting and subcontractor contracts                                         |

:::details What this table does not settle

- It is one regulator's framework. Other authorities may see it differently.
- The tool only asks whether measurement can run without prior consent. The conclusion is yours to reach and defend.
- The tool lists criteria this table leaves open, such as the kinds of event collected. Check short-link clicks, QR scans, form submissions and custom events against it.
- `profile: full` keeps what these objectives ask to drop, UTM values and full referrers among them.

:::

## Related reading

- **Analytics**: every option, what a row holds, the read endpoints.
- **Visitor Consent**: the `consent` key, the banner, how a stored choice expires.
- **Interactive Components**: the `consent-choice` control.
- **Short Links**: the clicks and scans the server records.
- **GDPR & Privacy**: export and erasure for signed-in people.
