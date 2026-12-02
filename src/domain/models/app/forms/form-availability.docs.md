# Form Availability

> When a form accepts answers: an opening date, a closing date, a submission cap, and the page a closed form shows.

`availability` sets when a form accepts answers: an opening date, a closing date and a cap. Without it, a form stays open with no cap.

```yaml
forms:
  - id: 1
    name: workshop-signup
    title: Spring Workshop
    submitTo: { table: registrations }
    availability:
      opensAt: '2026-03-01T09:00:00Z'
      closesAt: '2026-03-20T23:59:59Z'
      maxSubmissions: 40 # the 41st submission is refused
    fields:
      - { kind: table-field, column: email, required: true }
```

## Properties

<!-- sovrium:options FormAvailabilitySchema -->

## What a closed form answers

Opening a closed form shows a page explaining why. Posting to it is refused `403`, with an `error` slug that tells the three cases apart. A refused submission writes nothing and fires nothing.

| State           | Opening the form   | Posting | `error` slug               | Extra keys                       |
| --------------- | ------------------ | ------- | -------------------------- | -------------------------------- |
| Before it opens | Closed page        | `403`   | `form not yet open`        | `opensAt`                        |
| After it closes | Closed page        | `403`   | `form closed`              | `closedAt`                       |
| At the cap      | Form still renders | `403`   | `submission limit reached` | `maxSubmissions`, `currentCount` |

```json
{
  "success": false,
  "error": "form not yet open",
  "message": "This form is not accepting submissions yet",
  "code": "FORBIDDEN",
  "opensAt": "2026-04-01T09:00:00Z"
}
```

Spam and failed submissions never use a slot.

:::details When the window is refused

- `opensAt` on or after `closesAt` is refused at load, naming the form and both timestamps. Put the opening first.

:::

## The closed page

By default the page shows the form's title and "This form is closed.", or the opening date. `closedPage` replaces it with your own copy and an optional link.

```yaml
availability:
  closesAt: '2026-03-20T23:59:59Z'
  closedPage:
    title: Registration has closed
    message: Spring places are full. The autumn cohort opens in July.
    cta:
      label: Join the waiting list
      href: /waiting-list
```

One page serves all three closed states. Its text accepts a `$t:` key.

:::details When the closed page reads wrong

- `cta.label` without `cta.href`, or the reverse, draws no link. Set both.
- The built-in sentence ships in English and French only. In another language, write your own `message` as a `$t:` key.

:::

## One answer per respondent

`oneResponsePer: account` (with `access.require`) or `browser` accepts one answer each. A second attempt sees an "already answered" notice, or `403` with `error: "already answered"`.

:::details When one answer per browser does not hold

- Clearing the browser's data removes the mark. Use `account` when one answer per person must hold.
- Only an accepted submission counts. A refused one leaves the respondent free to answer.

:::

## A draft form

`draft: true` keeps a form offline while you write it. Remove the key to publish it.

```yaml
availability:
  draft: true
```

To visitors, a draft answers every address exactly as an unknown form does. A signed-in admin previews it: every check runs, then nothing is kept, and the page says so.

:::details What a draft does to links and gates

- An edit or resume link issued while the form was published answers `404`, and works again once the form is published.
- A page placing a draft with `formRef` draws nothing of it.
- The form's other gates, such as a password, still apply in a preview.

:::

## A time limit

`timeLimit` gives each respondent a set time, from `1m` to `24h`. The form states the time and counts down. When time runs out, it sends what it holds, empty required questions included.

```yaml
availability:
  timeLimit: 20m
```

A signed-in respondent keeps one clock across reloads and devices. A visitor who is not signed in gets a new clock on each load, so add `access.require` when the limit must hold.

:::details When a timed form refuses or restarts

- A submission arriving more than 30 seconds past the limit is refused `403` with `error: "time is up"` and stores nothing.
- A timed form needs JavaScript. Without it, the form shows its time and its submission is refused.
- A clock opened signed out cannot be sent signed in. Sign in before opening the form.
- Once a respondent's clock has run out, the form stays closed to them. Removing `timeLimit` and restarting gives everyone a fresh start.
- During a rolling deploy, an instance started without the limit forgets that form's clocks.
- `timeLimit` beside `saveAndResume.enabled` or `editAfterSubmit` is refused at load. A saved draft would stop the clock, and an edit would give the time back.

:::
