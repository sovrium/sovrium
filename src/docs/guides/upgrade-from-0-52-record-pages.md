# Upgrade from 0.52: record pages and signatures

> Which record pages the sitemap lists in Sovrium 0.53, how a page prints a value from a linked record, and what signing a record asks of the page and drawing.

Use when the person asks: "my product pages left the sitemap", "the client's city is blank on the page", "signing answers that the statement changed", "my program's signature gets `IMAGE_INVALID`".

## Operation

No operation ships for this yet: declare a lookup for each value a page prints through a link.

```yaml
tables:
  - name: garages
    fields: [{ name: name, type: single-line-text }, { name: city, type: single-line-text }]
    permissions: { read: all }
  - name: cars
    fields:
      - { name: slug, type: single-line-text } # the address of /cars/:slug, read by all
      - { name: garage, type: relationship, relatedTable: garages, relationType: many-to-one }
      - { name: garage_city, type: lookup, relationshipField: garage, relatedField: city }
    permissions: { read: all }
```

A page of `cars` then writes `$record.garage_city`.

## Upgrading from 0.52: the pages of records

- **A record whose address field a visitor may not read is not in the sitemap, and `sovrium build` writes no page for it**, whether the field's `read` is `authenticated` or names roles, such as `[admin]`. For a page meant for visitors, remove the field's entry in `permissions.fields`, or write `read: all` there.
- **`$record.<link>.<field>` prints nothing**, since a link holds the record's id only. Declare a lookup and write `$record.<lookup>`. `sovrium validate` names each such reference, with its page.

## Upgrading from 0.52: signing a record

- **Signing a record checks that the page named in the request draws the pad for that record and that signer**, by the page's data source and its `visibility.record` and `visibility.runtime` conditions. Otherwise the request answers `409 STATEMENT_CHANGED` and stores nothing. Place the `signature-pad` on a page that shows it for each record to sign, and send that page's name.
- Conditions on the page's address (`visibility.query`, `$param`) are not checked. To decide which records may be signed, lock the signature field: **Table Rules**.
- **The statement is kept as its signer reads it**: a field she may not read is blank. Give her role the `read` of each field the `statement` names.
- **A drawn signature is a PNG that opens.** A program of yours that posts an unreadable file to a signing route receives `400 IMAGE_INVALID`. Send a complete PNG of at most 512 KB and 2000 × 800 pixels, as the `signature-pad` does.

## Prove it live

`sovrium validate app.yaml` names no `$record` reference, `/sitemap.xml` lists the records meant for visitors, and a signed record shows "Signed by" with the signer's name.
