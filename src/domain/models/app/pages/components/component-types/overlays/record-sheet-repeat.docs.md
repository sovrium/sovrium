# Repeated Content in a Record Sheet

> Content after a record sheet's fields, and a `container` with `repeat` that draws its children once per element of a list the record carries.

Use when the person asks: "show each leg of the trip in the booking panel", "list every stop under its leg", "add a heading under the fields of the panel".

## Operation

No operation ships for this yet: edit the config below.

## Config

`children` renders after the fields and before the footer. `$record.<field>` inside it reads the open record.

```yaml
tables:
  - name: trips
    fields: [{ id: 1, name: legs, type: json }] # [{ from, to, stops: [{ city, minutes }] }]
pages:
  - name: trips
    path: /trips
    components:
      - type: sheet
        id: trip-detail
        dataSource: { table: trips }
        children:
          - type: container
            element: section
            props: { aria-label: Legs }
            repeat: { record: legs, as: leg } # $leg reads the element, $record the record
            children:
              - { type: text, element: h2, content: '$leg.from → $leg.to' }
              - type: container
                repeat: { record: stops, as: stop } # a second level reads the enclosing element
                children: [{ type: text, element: h3, content: '$stop.city ($stop.minutes min)' }]
```

## Constraints on what a copy draws

- An empty or missing array draws nothing.
- A key holding an object or a list prints as its literal token, so you can see which binding did not resolve.
- Inside a copy, a click destination filled from the element opens only a page of your app, a stored file or a web address. Any other value leaves the button with nowhere to go.
- A value filled into a tooltip or another island reads as text.
- A value filled into a button's request address fills one part of it, as it does on a page, so the request still goes where the button says.

## Constraints on where `repeat` is refused

- Beside a list `dataSource` on the same container, or inside a `dataSource` row template.
- Outside a record sheet's `children` and outside one record read on the server (a page bound to one record, a `collection` page, a component bound with `mode: single`).
- An `as` naming `record`, `param`, `query` or another built-in, an `as` an enclosing repeat already uses, or an `as` that is not a plain identifier.
- A repeat inside a repeat with no `as`, or more than two levels deep.
- `$<as>.<key>` outside its repeat, and `visibility.record` on or under a repeat.

## Prove it live

Open a trip on `/trips`: one heading per leg, such as "Lyon → Paris", with its stops listed under it.
