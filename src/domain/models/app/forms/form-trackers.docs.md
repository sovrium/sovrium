# Form Tracking Pixels

> Count a form's conversions in Google Analytics, Meta or Google Ads with `analytics.trackers`, only after the visitor accepts the purpose.

Use when the person asks: "count demo requests in Google Analytics", "add the Meta pixel to the form", "track conversions from our ads".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
consent:
  purposes:
    [
      {
        id: marketing,
        label: Marketing,
        description: Measures which campaigns bring demo requests.,
      },
    ]
  policyHref: /privacy
tables:
  - name: demo_requests
    fields: [{ id: 1, name: work_email, type: email }]
forms:
  - id: 1
    name: demo-request
    title: Request a demo
    submitTo: { table: demo_requests }
    analytics:
      trackers:
        - { provider: google-analytics, id: G-4XK2Q9PL7M, consent: marketing }
        - { provider: meta-pixel, id: '1234567890123456', consent: marketing }
    fields: [{ kind: table-field, column: work_email, required: true }]
```

## Constraints

- Providers: `google-analytics` (id `G-…`), `meta-pixel` (digits), `google-ads` (`AW-…` with a `conversionLabel`), at most one each. Each names a `consent` purpose the app declares.
- A tracker loads nothing until the visitor accepts its purpose; Global Privacy Control or Do Not Track stops it. On an accepted submission it gets one conversion, with no answer, address or record id.
- Refused at load: a tracker on an app without `consent`, or naming an undeclared purpose; trackers beside `editAfterSubmit` or `saveAndResume`, whose links carry a key to someone's answers.
- Google Tag Manager and your own scripts are not offered here: use the page's `meta.analytics`.
- Trackers run on the form's own page only: not on a page placing it with `formRef`, at `?embed=true`, in the launcher's frame, nor on the closed, already-answered, draft, password, edit or resume pages. The host page can listen for `sovrium:form-submitted` instead.
- Once a tracker runs, the query leaves the address (except `lang`), so a reload opens the form without its prefill.
- Turn off Meta's automatic advanced matching and Google's automatic detection of user-provided data in the provider accounts; no page can switch them off.

## Prove it live

Accept Marketing on `/forms/demo-request` and submit: one conversion reaches the Google Analytics property, with no answer.
