# Text Fields

> The six text field types: single-line text, long text, rich text, email, URL and phone number.

Six field types store text, from short labels to formatted rich text. Each also takes the properties every field shares.

```yaml
- { id: 1, name: title, type: single-line-text, required: true, default: Untitled }
```

| Type               | Stores                                                           |
| ------------------ | ---------------------------------------------------------------- |
| `single-line-text` | Short, single-line text (names, titles, labels).                 |
| `long-text`        | Multi-line plain text (descriptions, notes, comments).           |
| `rich-text`        | Formatted HTML rendered with a WYSIWYG editor.                   |
| `email`            | Email address validated against RFC 5322.                        |
| `url`              | Web address validated as an absolute `http` or `https` URL.      |
| `phone-number`     | Phone number stored as text; preserves international formatting. |

A `single-line-text` or `long-text` field can also hold a secret nobody reads back (see **Write-Only Text**), or one value per language (see **Translatable Text**).

## `single-line-text`

Short text on one line, stored as written.

<!-- sovrium:options SingleLineTextFieldSchema -->

## `long-text`

Multi-line plain text. Line breaks are kept; there is no formatting.

<!-- sovrium:options LongTextFieldSchema -->

```yaml
- { id: 2, name: description, type: long-text, default: 'Enter description here...' }
```

## `rich-text`

Formatted text (bold, italic, links, lists, headings), edited in a WYSIWYG editor and stored as HTML. `toolbar` narrows the formatting offered; without it every action is offered.

```yaml
- id: 3
  name: article_content
  type: rich-text
  required: true
  maxLength: 10000
  toolbar: [bold, italic, link, heading, list]
  placeholder: 'Write your article...'
```

<!-- sovrium:options RichTextFieldSchema -->

:::details What rich text keeps and removes

- Every write and every read cleans the HTML: scripts, event handlers and script links are removed, formatting is kept. A value written straight in SQL reads cleaned too.
- Links get `rel="noopener noreferrer nofollow"` and keep a `target` only as `_blank`.
- A `class` or `id` in the value is dropped. Style the element around the field in the config instead. A `customHTML` component keeps its classes and ids.
- An image loads from the address its writer gave, so each reader's browser fetches it from that host.

:::

## `email`

Text validated as an email address (RFC 5322). Pair it with `unique` for sign-in; its index also makes a look-up by email fast.

<!-- sovrium:options EmailFieldSchema -->

```yaml
- { id: 4, name: contact_email, type: email, required: true, unique: true }
```

## `url`

Text validated as an absolute `http` or `https` address, so a stored value is always safe to put in a link.

<!-- sovrium:options UrlFieldSchema -->

```yaml
- { id: 5, name: website, type: url }
```

:::details Which addresses are refused

- An address with no scheme (`example.com`). Write `https://example.com`.
- Any other scheme (`javascript:`, `data:`, `mailto:`, `ftp:`).
- An address carrying a user name or password.

:::

## `phone-number`

A phone number stored as text, so a leading `+`, a leading zero and spacing are kept.

<!-- sovrium:options PhoneNumberFieldSchema -->

```yaml
- { id: 6, name: mobile, type: phone-number }
```
