# Analytics events the banner does not hold

> The events Sovrium records before any acceptance and after a refusal, what else a consent banner cannot hold back, and what the visitor's browser keeps of their choice.

Use when the person asks: "are short-link clicks counted before consent?", "does my banner block embeds?", "how do I stop form submissions being counted?", "can I prove a visitor accepted?".

## Operation

No operation ships for this yet: edit the config below to stop an event the banner does not hold.

```yaml
tables:
  - { name: leads, fields: [{ id: 1, name: email, type: email }] }
forms:
  - id: 1
    name: contact
    title: Contact us
    submitTo: { table: leads }
    analytics: { enabled: false } # no form-submission event for this form
    fields: [{ kind: table-field, column: email }]
```

## Constraints on events recorded before any acceptance

The server cannot read a choice kept in the browser, so it records these events before any acceptance and after a refusal. Your notice must cover them.

- Short-link click: stopped by GPC or DNT; a per-visitor identifier under `full`. Turn analytics off to stop it.
- QR scan: stopped by GPC or DNT; a per-visitor identifier under `full`. Turn analytics off to stop it.
- Form submission: stopped by GPC or DNT; a per-submitter identifier under `full`. Stop it with `analytics.enabled: false` on the form.
- An automation's `analytics` action: not stopped by GPC or DNT; no identifier, the event has no visitor. Remove the action, or what it sends. It stores whatever properties you send it, on either profile.

## Constraints on what the banner does not hold back

- **What the page loads**: iframes and embeds, images and fonts from another site, a `customHTML` block, `meta.customElements`, and any request an accepted script makes. An embed sends its site the visitor's request whatever your banner says.
- **Pages the engine draws itself**: its not-found page draws no banner and keeps the tracker held. Its error page and a standalone form page (`forms[].path`) draw no banner and carry no tracker.
- **Erasure**: erasing a signed-in person deletes their form submissions and, under `full`, the events that pointed at them. Page views and clicks age out with `retentionDays`.

## Constraints on what the browser keeps

The visitor's choice is written under the `localStorage` key `sovrium.consent` when they answer:

- `v`: the format version.
- `configVersion`: the purposes the choice was made against. When they change, the banner asks again.
- `at`: the day the choice was made, not a time.
- `purposes`: each purpose, `granted` or `denied`.

It holds no identifier and the server keeps no copy, so you cannot prove from your data that a visitor accepted. A choice lasts `expiresAfterDays` days, 180 unless you set another value.

## Prove it live

Submit the contact form, then open the analytics report: no form-submission event is listed for `contact`.

## Related reading

- **Set up analytics and visitor consent**: profiles, signals and the banner.
- **Short Links**: the clicks and scans the server records. **GDPR & Privacy**: export and erasure for signed-in people.
