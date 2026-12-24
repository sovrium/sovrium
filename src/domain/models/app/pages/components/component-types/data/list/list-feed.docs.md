# A List as a Feed

> `itemTemplate.body`: a field drawn whole under each row of a `list`, as a news feed or a journal does.

Use when the person asks: "show each post in full, like a feed", "put the whole update under its title", "a journal page with every entry's text".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: updates
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: content, type: rich-text }
      - { id: 3, name: posted_at, type: datetime }
pages:
  - name: news
    path: /news
    components:
      - type: list
        dataSource:
          table: updates
          sort: [{ field: posted_at, direction: desc }]
        listDisplay:
          itemTemplate:
            title: $record.title
            body: $record.content # the whole field under the title
```

## Constraints

- A `rich-text` body keeps its formatting; a `long-text` body keeps its line breaks.
- Headings in a body drop two levels, so an `h1` reads as an `h3`.
- A body over 16,384 characters is cut near its 1,000th character, followed by `…`. Open the record for the whole value.
- Refused when the config is read: a body naming a field the table does not declare.
- A reader who may not read the field gets the list without bodies.

## Prove it live

Open `/news`: each update shows its title, then its full formatted text, newest first.
