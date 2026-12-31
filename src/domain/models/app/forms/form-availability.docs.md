# Form Availability

> When a form accepts answers: an opening date, a closing date, a submission cap, one answer per person, and the page a closed form shows.

Use when the person asks: "close registrations on 20 March", "only 40 places", "one answer per person", "say the waiting list is open when the form is closed".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
forms:
  - id: 1
    name: workshop-signup
    title: Spring Workshop
    submitTo: { storeSubmission: true }
    availability:
      opensAt: '2026-03-01T09:00:00Z'
      closesAt: '2026-03-20T23:59:59Z'
      maxSubmissions: 40 # the 41st submission is refused
      oneResponsePer: browser # or account, with access.require
      closedPage:
        title: Registration has closed
        message: Spring places are full. The autumn cohort opens in July.
        cta: { label: Join the waiting list, href: /waiting-list }
    fields: [{ kind: standalone, name: email, inputType: email, required: true }]
```

<!-- sovrium:options FormAvailabilitySchema -->

## Constraints

- Without `availability`, a form stays open with no cap.
- Opening a closed form shows a page explaining why; posting answers `403` with an `error` slug and stores and fires nothing: `form not yet open` (plus `opensAt`), `form closed` (plus `closedAt`), `submission limit reached` (plus `maxSubmissions`, `currentCount`; the form still renders).
- Spam and failed submissions never use a slot.
- Refused at load, naming the form and both timestamps: `opensAt` on or after `closesAt`.
- The default closed page shows the form's title and "This form is closed.", or the opening date. One `closedPage` serves all three states; its text accepts a `$t:` key.
- `cta.label` without `cta.href`, or the reverse, draws no link.
- The built-in sentence ships in English and French only; elsewhere write `message` as a `$t:` key.
- `oneResponsePer`: a second attempt sees an "already answered" notice, or `403` with `error: "already answered"`. Only an accepted submission counts. Clearing browser data removes the `browser` mark: use `account` when it must hold.
- Drafts and time limits: **Form Drafts & Time Limits**.

## Prove it live

Post the form before 1 March: it answers `403` with `"error": "form not yet open"` and `opensAt`.
