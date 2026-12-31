# Custom HTML

> `customHTML` draws HTML you wrote, inline in `content` or from a file in `htmlSrc`, for markup the component kit does not cover.

Use when the person asks: "paste my own HTML on the page", "show the opening hours block I already have as HTML", "I need markup none of the components draw".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: visit
    path: /visit
    components:
      - type: customHTML
        content: '<p class="text-lg">Open <strong>Tuesday to Saturday</strong>, 10:00 to 18:00.</p>'
      - type: customHTML
        htmlSrc: ./widgets/opening-hours.html # from the folder that holds the config
```

## Constraints

- `content` substitutes `$record.*`, `$vars.*` and `$t:` like any other content.
- `htmlSrc` is a path to an `.html` file, written from the folder that holds the config and inside it.
- Refused: an absolute `htmlSrc`, or one holding a `..` segment. Copy the file into the app.
- An `htmlSrc` that cannot be read, or whose links lead outside the app, draws "External HTML file not available: <path>" in its place; the page still loads.
- An `htmlSrc` below a name starting with a dot (`.drafts/`), at any depth, or in the data directory, links followed, draws the same line. `sovrium validate` names that location when the path is written in full. Move the file to an ordinary folder.
- A path filled by a value (`$param.widget`, `$query.widget`, `$record.slug`) draws only a file whose name ends in `.html` or `.htm`, links followed; any other draws the same line. A path written in full keeps any ending. Begin a filled path with a folder kept for what visitors may read: `htmlSrc: widgets/$param.widget.html`.
- The HTML is sanitized before it is drawn: `<script>`, `<style>`, `<iframe>`, `<object>`, `<embed>` and inline event handlers are removed, a link scheme other than `http`, `https` or `mailto` is dropped, and so are form controls (`<form>`, `<input>`, `<button>`, `<select>`, `<label>`).
- For an embedded page use the `iframe` component; for a form use `form`.
- `customHTML` holds `children` like a container.

## Prove it live

`/visit` shows the opening hours twice; the page source holds `data-component="customHTML"` around each.
