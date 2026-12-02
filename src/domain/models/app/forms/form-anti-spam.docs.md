# Anti-Spam, Attribution & Analytics

> Keeping junk out of a public write endpoint, recording who submitted, and excluding a form from aggregate reporting.

Every form is defended against spam and records who submitted, with no configuration. The one block you write here is `analytics`.

```yaml
forms:
  - id: 1
    name: contact
    title: Contact Sales
    submitTo: { table: leads }
    analytics:
      enabled: false # keep this form out of aggregate reporting
    fields:
      - { kind: table-field, column: email, required: true }
```

## Anti-spam

Every form carries a hidden honeypot field and accepts at most 10 submissions per visitor and 1000 for the whole form, per rolling minute. A visitor who is not signed in is counted by address, so an office behind one address shares the ten. A refused submission counts too.

| Trigger                    | Response                   | Ledger status and reason       |
| -------------------------- | -------------------------- | ------------------------------ |
| Honeypot filled            | `400`, "invalid request"   | `spam` / `honeypot`            |
| Per-visitor limit exceeded | `429` with a `Retry-After` | `spam` / `rate_limit_per_ip`   |
| Per-form limit exceeded    | `429` with a `Retry-After` | `spam` / `rate_limit_per_form` |

A spam-flagged submission writes nothing and fires nothing. Its reason is recorded for a moderator.

:::details When a form refuses submissions

- A test posting more than ten times a minute from one address meets the limit. Spread the posts over a minute or several forms, or run behind `TRUSTED_PROXY_HOPS` and send each post from its own forwarded address.
- A browser running no scripts gets the form back with its `429`, the answers kept and a notice to try again shortly.
- The limits cannot be changed. A config carrying the removed `antiSpam` block is refused at load; delete it.
- A duplicate answered from its idempotency key (see **Form Submissions**) counts against neither limit.

:::

## Attribution

With a session, the submission records the submitter's user id and fills the bound table's created-by column. Without one, that column reads `system`.

For one answer per account or per browser, use `availability.oneResponsePer` (see **Form Availability**). For one registration per email address, put a unique constraint on the bound table's column.

:::details What a submitter sees when a value is already on file

- A submitter who may read that field is told under the field. Anyone else reads the form's generic refusal.
- Set the field's `takenMessage` to tell everyone. It then tells anyone who submits that the value exists.

:::

## Analytics opt-out

<!-- sovrium:options FormAnalyticsSchema -->

`enabled: false` keeps a form out of the console's aggregate charts, for data such as health intake. Its submissions still show one by one.

### Tracking pixels

`trackers` adds pixels from `google-analytics` (id `G-…`), `meta-pixel` (digits) or `google-ads` (`AW-…` with a `conversionLabel`), at most one each. Each names a `consent` purpose the app declares.

```yaml
consent:
  purposes:
    - {
        id: marketing,
        label: Marketing,
        description: Measures which campaigns bring demo requests.,
      }
  policyHref: /privacy
forms:
  - id: 1
    name: demo-request
    title: Request a demo
    submitTo: { table: demo_requests }
    analytics:
      trackers:
        - { provider: google-analytics, id: G-4XK2Q9PL7M, consent: marketing }
        - { provider: meta-pixel, id: '1234567890123456', consent: marketing }
    fields:
      - { kind: table-field, column: work_email, required: true }
```

A tracker loads nothing until the visitor accepts its purpose, and Global Privacy Control or Do Not Track stops it. On an accepted submission it gets one conversion, with no answer, address or record id. Trackers run on the form's own page only.

:::details When trackers are refused or do not run

- A tracker on an app without `consent`, or naming a purpose `consent` does not declare, is refused at load. Declare the purpose.
- Trackers beside `editAfterSubmit` or `saveAndResume` are refused at load, since those links carry a key to someone's answers. Drop one of them.
- Google Tag Manager and your own scripts are not offered here. Use the page's `meta.analytics`.
- Trackers do not run on a page placing the form with `formRef`, at `?embed=true`, in the launcher's frame, nor on the closed, already-answered, draft, password, edit or resume pages. The host page can listen for `sovrium:form-submitted` instead.
- Once a tracker runs, the query leaves the address (except `lang`), so a reload opens the form without its prefill.
- Turn off Meta's automatic advanced matching and Google's automatic detection of user-provided data in your provider accounts. No page can switch them off.

:::
