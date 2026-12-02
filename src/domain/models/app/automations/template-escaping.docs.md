# Template Escaping

> How a value a template inserts is encoded for the place it lands: an HTML body, an SVG or Word file, a URL, a JSON body or plain text.

What a template expression inserts is encoded for the place it lands, so `Dupont & Fils <SARL>` prints as written and never breaks the file. The place decides the mode; you never set it.

```yaml
props:
  url: 'https://api.example.com/repos/{{urlPath trigger.data.repo}}' # each segment encoded
  body: '{"name": "{{trigger.data.name}}", "items": {{json steps.fetch.result}} }'
```

| Where the template is used                                                               | Mode   | A value from an expression is…                                                               | Helpers whose output is kept as is                        |
| ---------------------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| An HTML template (PDF, HTML image), an email `template`, the `body` of `email/send`      | `html` | HTML-escaped: `&`, `<`, `>`, `"` and `'`                                                     | `escapeHtml`, `safeHtml`, `pageBreak`, `image`, `qrcode`  |
| An SVG template, a Word (`.docx`) template                                               | `xml`  | XML-escaped, and characters XML cannot hold (control characters) are removed                 | none                                                      |
| The plain-text part of an email (`text`), a plain-text template, every other action prop | `text` | inserted unchanged                                                                           | —                                                         |
| The `url` of an `http` or `webhook/send` step                                            | `url`  | percent-encoded as one path segment or one query value; a `.` or `..` segment fails the step | `urlEncode`, `encodeUri`, `encodeUriComponent`, `urlPath` |
| A string `body` sent as JSON by an `http` or `webhook/send` step                         | `json` | escaped as the content of a JSON string, only when the expression sits inside quotes         | none                                                      |

`{{{triple braces}}}` change nothing. `safeHtml` is the only way to keep markup, in `html` only:

```handlebars
<p>{{client.name}}</p>
{{! prints Dupont &amp; Fils &lt;SARL&gt; }}
{{{safeHtml record.note}}}
{{! bold, lists and links kept; scripts removed }}
{{$env.SUPPORT_EMAIL}}
{{! a bare env reference is inserted as written }}
```

:::details Escaping surprises

- In an SVG or Word template, `{{escapeHtml name}}` escapes twice: `Dupont & Fils` prints `Dupont &amp; Fils`. Drop the helper.
- In a `text` output, `{{escapeHtml value}}` is the way to hand HTML-safe text to another system.
- A `url` that is exactly one expression is sent as given. For a path of several segments, use `{{urlPath value}}`: it encodes each segment and fails the step on `..`.
- In a JSON body, an expression outside quotes is inserted unencoded, so `"items": {{json steps.fetch.result}}` places a structure. Put values from data inside quotes, or use an object `body`.
- Leave a space before a JSON closing brace (`{{json list}} }`). `}}}` ends a triple-brace expression, and the body is sent as written.

:::

## Related reading

- **Template Helpers**: every helper, with `escapeHtml`, `safeHtml`, `urlEncode` and `urlPath`.
