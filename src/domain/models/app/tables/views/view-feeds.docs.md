# View Feeds for Spreadsheets

> Publish a view as a CSV or Excel file a spreadsheet links to and refreshes on its own schedule, read as one account you choose.

Use when the person asks: "pull the registrations into Google Sheets", "keep an Excel file in sync with this table", "IMPORTDATA from the app", "a live CSV link of this view".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: REGISTRATIONS_FEED_KEY }]
tables:
  - name: registrations
    fields:
      [{ id: 1, name: full_name, type: single-line-text }, { id: 2, name: email, type: email }]
    views:
      - id: everyone
        name: Everyone
        feed: { readAs: feeds@acme.example, key: $env.REGISTRATIONS_FEED_KEY, formats: [csv, xlsx] }
```

In Google Sheets: `=IMPORTDATA("https://app.example.org/api/tables/registrations/views/everyone/feed.csv?key=…")`. In Excel use Power Query "From Web"; in LibreOffice, "Link to External Data". `feed.xlsx` answers a one-sheet workbook when `formats` lists `xlsx`.

## Constraints on what a feed holds

- The feed holds what the `readAs` account's export of the view holds. Give it an account of its own.
- The address is a secret. Change the key when someone who had it leaves; after a restart the old address answers `404`. A key under 32 characters refuses the boot, naming the variable.
- Sovrium does not push to the spreadsheet, and it cannot write back.
- Anyone with the address reads what `readAs` reads, and the spreadsheet's vendor sees it.
- The table in the address may be its id, name, or database name (`workshop_registrations`), which needs no space in a formula.
- A signed-in browser's cookies change nothing, and the request log writes `key=[redacted]`.

## Constraints on refusals and limits

- Every refusal is the same `404`: an unknown view, no feed, an unlisted format, a wrong or missing key, an unset variable, and a `readAs` account that is missing, banned, unverified, without a declared role, off an allowed domain, held for two-factor enrolment, or not admitted by the table's `export` permission.
- Refusals share one budget per client address, 60 a minute, then `429`.
- A feed answers one read at a time (a second gets `429` with `Retry-After: 1`) and 60 reads a minute, then `429`. A wrong key never spends them.
- An answer holds at most `SOVRIUM_FEED_MAX_ROWS` rows (50,000 by default, 1 to 200,000). A cut answer carries `X-Sovrium-Feed-Truncated: true`, which a spreadsheet cannot read, so keep the view narrower.

## Prove it live

`curl "<BASE_URL>/api/tables/registrations/views/everyone/feed.csv?key=<key>"` prints the CSV with a header row; the same address with a wrong key answers `404`.

<!-- sovrium:options ViewFeedSchema -->
