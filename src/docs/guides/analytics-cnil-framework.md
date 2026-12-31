# Analytics and the CNIL's audience measurement framework

> How the built-in analytics under `audience-only` lines up with the conditions France's CNIL describes for audience measurement without prior consent, and what each objective leaves to you.

Use when the person asks: "can I skip the cookie banner in France?", "is my analytics CNIL-exempt?", "fill in the CNIL self-assessment for my site".

## Operation

No operation ships for this yet: keep the profile below and answer the CNIL's self-assessment yourself.

```yaml
analytics:
  profile: audience-only # profile: full keeps what these objectives ask to drop
```

France's CNIL describes [conditions under which audience measurement may run without prior consent](https://www.cnil.fr/fr/cookies-et-autres-traceurs/regles/cookies-solutions-pour-les-outils-de-mesure-daudience) and publishes a [self-assessment tool, dated July 2025](https://cnil.fr/sites/default/files/2025-07/outil_d_auto-evaluation_mesure_d_audience.pdf).

## Constraints, objective by objective

- **The only purpose is measuring the site's audience.** The engine limits fields to counting an audience. Left to you: using the figures for that purpose alone, and keeping custom automation events out of it.
- **The tool does not follow a person outside the site.** No cookie; nothing sent to another service by the built-in analytics; UTM values and full referrers dropped. Left to you: third-party scripts, embeds and `meta.analytics` providers, which are separate.
- **The data only produces statistics.** Rounded, daily reports; no listing of page views or clicks. Left to you: judging whether your traffic and your paths can still single someone out.
- **A person's right to object is respected.** `consent-choice`, kept in the visitor's browser. Left to you: placing it, usually on the privacy page.
- **The provider acts as a processor.** You run the engine; analytics data stays on your server and Sovrium does not receive it. Left to you: your own hosting and subcontractor contracts.

## Constraints this framework does not settle

- It is one regulator's framework. Other authorities may see it differently.
- The tool only asks whether measurement can run without prior consent. The conclusion is yours to reach and defend.
- The tool lists criteria this mapping leaves open, such as the kinds of event collected. Check short-link clicks, QR scans, form submissions and custom events against it.
- `profile: full` keeps what these objectives ask to drop, UTM values and full referrers among them.

## Prove it live

The analytics report shows counts rounded to the nearest 10, by the day, and no individual page view.

## Related reading

- **Set up analytics and visitor consent**, **Analytics events the banner does not hold**, **Write your analytics privacy notice**.
