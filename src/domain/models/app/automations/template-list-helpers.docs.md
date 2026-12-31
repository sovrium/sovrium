# List and Extraction Helpers

> The template helpers that read lists and objects, cut a list into groups, and pull an email, a URL, a number or a pattern out of a text.

Use when the person asks: "list the tags separated by commas", "find the invoice number in the email subject", "get the sender's email from the message", "print labels 21 per sheet".

## Operation

No operation ships for this yet: write the helper in the step's text.

## Config

```yaml
automations:
  - name: file-invoice-mail
    trigger: { type: webhook, method: POST }
    actions:
      - name: note
        type: email
        operator: send
        props:
          to: accounts@riverside.example
          subject: 'Invoice {{regex trigger.data.body.subject "INV-(\d+)"}}'
          body: 'From {{extractEmail trigger.data.body.text}}. Tags: {{join (unique trigger.data.body.tags) ", "}}'
```

## Constraints on lists and objects

- `first v` / `last v`; `at v index` (from 0); `join list separator`; `slice v start [end]`.
- `includes list value` (alias of `contains`); `unique list`; `flatten list` (one level); `reverseArray list`; `count v` (alias of `length`).
- `keys obj` / `values obj`; `pick obj "a" "b" …` / `omit obj "a" …`; `get obj "path"` (`{{get order "lines.0.sku"}}`), empty when the value holds no such field; `json v` (alias `stringify`).
- `chunk list n [pad=true]`: groups of `n`, one per page or row, for a sheet of labels or a grid of cards. With `pad=true` the last group is filled with empty entries (5 labels on a 21-label sheet get 16 empty slots); `{{#if this}}` tells an empty slot apart. A group holds at most 1,000 entries: a larger `n` fails the step, naming `chunk` and the limit.

## Constraints on extraction

- `extractEmail v` / `extractEmails v`: the first address, or all as a list. `extractUrl` / `extractUrls`: `http(s)` addresses. `extractNumber` / `extractNumbers` (`"Total: 42.50 EUR"` → `42.50`).
- `extractDomain v` / `extractPath v`: the host or path of a URL.
- `regex v "pattern" ["flags"]`: the first capture group of the first match, else the whole match. `matchAll v "pattern" ["flags"]`: every match as a list (`{{join (matchAll body "#(\w+)") ", "}}`).
- The pattern must be a quoted string written in the template; one taken from data is refused, and the expression is left as written.
- At most 256 characters: literals, classes, `\d \w \s`, `.`, anchors, groups, alternation, quantifiers. `i` folds case; `u` and `g` change nothing.
- Renders empty (an empty list for `matchAll`): a back-reference, look-around, Unicode property or other flag, a text over 32,768 characters, or a spent time budget.
- The same rules hold for a `matches` condition and a browser step's `extract.pattern`, where an unreadable pattern stops the config from loading.

## Prove it live

`sovrium automations test file-invoice-mail --input run.json` with the subject `Re: INV-2041 overdue` sends `Invoice 2041`.
