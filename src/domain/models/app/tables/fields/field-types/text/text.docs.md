# Text Fields

> The six text field types: single-line text, long text, rich text, email, URL and phone number.

Use when the person asks: "add a notes field to clients", "keep each client's email", "add the website of each supplier", "store a phone number", "write formatted descriptions with bold and links".

## Operation

`add_field` with `kind` `text` (`single-line-text`), `long-text`, `email`, `phone` (`phone-number`) or `web-address` (`url`):

```bash
sovrium op add_field --json '{"entity": "Clients", "name": "Email", "kind": "email", "required": true}'
```

No operation adds `rich-text`: edit the config below.

## Config

```yaml
- { id: 1, name: title, type: single-line-text, required: true, default: Untitled }
- { id: 2, name: notes, type: long-text } # line breaks kept, no formatting
- {
    id: 3,
    name: content,
    type: rich-text,
    maxLength: 10000,
    toolbar: [bold, italic, link, heading, list],
  }
- { id: 4, name: contact_email, type: email, required: true, unique: true }
- { id: 5, name: website, type: url }
- { id: 6, name: mobile, type: phone-number } # stored as text
```

### `single-line-text`

<!-- sovrium:options SingleLineTextFieldSchema -->

### `long-text`

<!-- sovrium:options LongTextFieldSchema -->

### `rich-text`

<!-- sovrium:options RichTextFieldSchema -->

### `email`

<!-- sovrium:options EmailFieldSchema -->

### `url`

<!-- sovrium:options UrlFieldSchema -->

### `phone-number`

<!-- sovrium:options PhoneNumberFieldSchema -->

## Constraints

- `rich-text` is edited in a WYSIWYG editor and stored as HTML. `toolbar` narrows the formatting offered; without it every action is offered.
- Every write and every read of `rich-text` cleans the HTML: scripts, event handlers and script links are removed, formatting is kept. A value written straight in SQL reads cleaned too.
- Rich-text links get `rel="noopener noreferrer nofollow"` and keep a `target` only as `_blank`.
- A `class` or `id` in a rich-text value is dropped: style the element around the field in the config. A `customHTML` component keeps its classes and ids.
- An image in rich text loads from the address its writer gave: each reader's browser fetches it from that host.
- `email` is checked against RFC 5322. With `unique: true` its index also makes a look-up by email fast.
- Refused by `url`: an address with no scheme (`example.com`; write `https://example.com`), any scheme but `http` and `https` (`javascript:`, `data:`, `mailto:`, `ftp:`), and an address carrying a user name or password.
- `phone-number` keeps a leading `+`, a leading zero and spacing.
- A secret nobody reads back is **Write-Only Text**; one value per language is **Translatable Text**.

## Prove it live

`sovrium validate app.yaml` passes, then saving `example.com` in "Website" is refused and `https://example.com` is kept.
