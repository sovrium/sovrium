# Calling an Address from a Button

> A `fetch` action calls an address, shows what came back with `$response`, downloads a file with the reader's filters, or opens a link in a new tab.

Use when the person asks: "a button that creates a token and shows it", "export the filtered list", "open the client's spreadsheet in a new tab", "show the result next to the button".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: clients
    fields:
      [
        { id: 1, name: name, type: single-line-text },
        { id: 2, name: sheet_id, type: single-line-text },
      ]
pages:
  - name: client
    path: /clients/:id
    dataSource: { table: clients, mode: single, param: id }
    components:
      - type: button
        content: Create token
        action:
          type: fetch
          url: /api/tokens
          method: POST
          body: { owner: $record.id } # the record of the page
          onSuccess:
            type: toast
            message: Token created
            status: { target: token-status, message: 'Token $response.token created' } # stays on screen
          onError:
            {
              status:
                { target: token-status, message: Could not create a token, retryLabel: Try again },
            }
      - { type: badge, props: { id: token-status } }
      - type: button
        content: Open sheet
        action:
          type: fetch
          mode: navigate
          url: 'https://docs.google.com/spreadsheets/d/$record.sheet_id'
          openInNewTab: true # refused in any other fetch mode
```

## Constraints

- `onSuccess.status` writes a message into the element named by `target`, as a live region.
- `$response.<path>` reads the JSON body; `$record.<field>` fills the address, the body, the file name and the messages with the stored value. A missing `$response` path prints nothing; values print as text.
- A list field alone in a `body` value is sent as an array by a table's row action and an `editSelect` pick, and as one text, `a, b`, by any other button. Those buttons send a list of objects as the token written, `$record.lines`: make it a table's row action.
- A page form posting to an `endpoint` can quote `$response` in its success toast too.
- `bindTo` on a `mode: download` or `mode: navigate` action adds the channel's filter values to the `url`, so an export carries the reader's filters. In `mode: download`, `$response` resolves empty: the answer is a file.
- `openInNewTab: true` opens the address with no handle on the page; addresses from records are checked first.
- Refused at config load: an `onError` with both a toast `message` and `status`.
- Refused at startup, naming the button: `bindTo` on a `fetch` or `oauth` mode button.

## Prove it live

Press Create token: the badge reads "Token … created" and stays after the toast fades.
