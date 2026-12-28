# Form Drafts & Time Limits

> Keep a form offline while it is written with `draft`, and give each respondent a set time to answer with `timeLimit`.

Use when the person asks: "don't publish the quiz yet", "preview the form before it goes live", "give candidates 20 minutes for the test".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
forms:
  - id: 1
    name: skills-test
    title: Skills test
    access: { require: authenticated } # so the clock holds across reloads
    availability:
      draft: true # remove the key to publish
      timeLimit: 20m # from 1m to 24h
    submitTo: { storeSubmission: true }
    fields: [{ kind: standalone, name: answer, inputType: long-text, required: true }]
```

## Constraints on drafts

- To visitors, a draft answers every address exactly as an unknown form does.
- A signed-in admin previews it: every check runs, then nothing is kept, and the page says so. Other gates, such as a password, still apply. With `auth.passkeys.requireForAdmin` on, the preview needs a session opened with a passkey.
- An edit or resume link issued while the form was published answers `404`, and works again once it is published.
- A page placing a draft with `formRef` draws nothing of it.

## Constraints on time limits

- The form states the time and counts down. When it runs out, it sends what it holds, empty required questions included.
- A signed-in respondent keeps one clock across reloads and devices; a signed-out visitor gets a new clock on each load.
- A submission more than 30 seconds past the limit answers `403` with `error: "time is up"` and stores nothing.
- A timed form needs JavaScript; without it the submission is refused.
- A clock opened signed out cannot be sent signed in: sign in first.
- Once a respondent's clock has run out, the form stays closed to her. Removing `timeLimit` and restarting gives everyone a fresh start.
- During a rolling deploy, an instance started without the limit forgets that form's clocks.
- Refused at load: `timeLimit` beside `saveAndResume.enabled` or `editAfterSubmit`.

## Prove it live

Open `/forms/skills-test` signed in as an admin: the preview runs every check and says nothing was kept.
