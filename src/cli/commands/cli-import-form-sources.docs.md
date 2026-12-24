# Migrating Forms From Typeform, Tally, Fillout and Webflow

> Fetch a Typeform, Tally, Fillout or Webflow form and its responses read-only, with what each tool's API gives and keeps back.

Use when the person asks: "import my Typeform", "bring our Tally form across", "move the Fillout form and its submissions", "import the Webflow contact form".

## Operation

```bash
export TALLY_TOKEN=tly-…
sovrium import fetch tally:wMb1aB
export FILLOUT_TOKEN=…
sovrium import fetch fillout:abc123
sovrium import .sovrium-imports/tally-… --config app.yaml --write --apply
```

A form's exported JSON also converts with no token. What every form becomes is on [Migrating Forms](/en/docs/cli-import-forms).

## Typeform

`typeform:<formId>` takes the id from the form's link, with a personal access token in `TYPEFORM_TOKEN` created in your account settings with the `forms:read` and `responses:read` scopes. An EU account names its data centre: `typeform:api.eu.typeform.com/<formId>`. Uploaded files are downloaded with your token, sent only to Typeform's own host.

- Maps questions, pages, logic jumps, hidden fields, the score, thank-you screens and files.
- A conditional score keeps its computed values. Ranking questions and extra thank-you screens are reported.

## Tally

`tally:<formId>` takes the id from the form's link. Create the key under **Settings › API keys**. A Tally key has no scopes, but the fetch only ever reads.

- Maps blocks, pages, hidden and calculated fields, and conditional logic.
- A conditional calculation keeps its computed values. Questions with no Sovrium field are reported.

## Fillout

`fillout:eu/<formId>` reads an account on Fillout's EU servers. The key comes from the **Developer** settings.

- Maps questions, choices, URL parameters and the calculations' results.
- Fillout's API returns no logic or formulas, and the import reads no pages or required answers: the form arrives as one page with no rules, and the report says so. Set the rest by hand.

## Webflow forms

The `webflow:<siteId>` fetch reads a site's forms and submissions when its token has `forms:read`. Without that scope, the rest still imports and the report names the scope to add.

- Fields keep their type: text, email, phone, number. The API gives no required flag, options or logic, so the form is one page.
- A password field and its answers are never imported. Answers to removed fields are reported.
- The redirect after submission becomes `onSuccess`.
- A site's form webhooks become automations: see [Migrating Automations](/en/docs/cli-import-automations).

## Prove it live

The report lists each form with its response count, and what the tool's API did not give.
