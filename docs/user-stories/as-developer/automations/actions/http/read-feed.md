# HTTP Operator: readFeed

> **Feature Area**: Automations - HTTP Action
> **Schema**: `src/domain/models/app/automations/actions/http/read-feed.ts`
> **E2E Specs**: `specs/automations/actions/http/read-feed.spec.ts`

## US-AUTOMATIONS-ACTIONS-HTTP-READ-FEED: Read an RSS or Atom Feed

**As a** developer,
**I want to** read a news feed in a workflow and get its posts in one shape, whatever the feed's format,
**so that** "every hour, file each new post of our members' blogs" is a schedule, a feed read and a filter on new items, without my parsing XML by hand.

### Overview

Zapier's RSS by Zapier starts a Zap for each new item of a feed, beside its Storage and Digest tools; Make and n8n have an RSS read module of the same kind. Sovrium holds values between runs (`state`), releases digests on a schedule (`digest`) and keeps only the items an automation has not seen (`state/filterNew`). `http/readFeed` is the reader: it fetches an RSS 2.0, RSS 1.0 (RDF) or Atom feed and answers its posts in one shape (DEC-1449). With a `cron` trigger and `filterNew` keyed on the item `id`, it is a feed trigger in three steps.

### Configuration

```yaml
automations:
  - name: file-member-posts
    trigger: { type: cron, expression: 'every hour' }
    actions:
      - name: readNews
        type: http
        operator: readFeed
        props:
          url: https://lefort.example/feed.xml
          maxItems: 50
      - name: newPosts
        type: state
        operator: filterNew
        props: { input: '{{readNews.items}}', key: id, namespace: members }
      - name: filePosts
        type: loop
        operator: each
        props:
          items: '{{newPosts.items}}'
          actions:
            - name: filePost
              type: record
              operator: create
              props:
                { table: posts, data: { title: '{{loop.item.title}}', link: '{{loop.item.link}}' } }
```

### Step Output

`{ url, title, link, items, count }`, plus `truncated: true` when the feed listed more than `maxItems`. `url` is the address the feed was finally read from after redirects; `title` and `link` are the feed's own, read as an item's are. Each item is:

| Key         | RSS 2.0                                        | Atom                                                                           |
| ----------- | ---------------------------------------------- | ------------------------------------------------------------------------------ |
| `id`        | `guid`, else `link`, else null                 | `id`, else the alternate link, else null                                       |
| `title`     | `title`, read as HTML into text                | `title`, as text whatever its `type`                                           |
| `link`      | `link`, if http or https, else null            | the `alternate` link (or the first without `rel`), if http or https, else null |
| `published` | `pubDate`, ISO 8601 in UTC, null if unreadable | `published`, else `updated`                                                    |
| `updated`   | null                                           | `updated`                                                                      |
| `summary`   | `description`, as text                         | `summary`, else `content`, as text (`xhtml` too)                               |
| `author`    | `author` or `dc:creator`, as written           | the first `author`'s `name`                                                    |

Items keep the order the feed lists them in. Text fields are text: markup removed (script, style and their content included), entities decoded, whitespace collapsed; a summary is cut at 2000 characters. Titles, the feed's and each item's, are read like summaries, as HTML once (DEC-1452 point 10): a title written `Portes &lt;b&gt;ouvertes&lt;/b&gt;` reads `Portes ouvertes`. Reading happens once only: a summary escaped twice (`&amp;lt;b&amp;gt;`) reads as the literal text of its first decoding (`<b>`), never as markup. An Atom `title`, `summary` or `content` of type `xhtml` reads as the text of its markup.

**RSS dates are RFC 822** (DEC-1639): a `pubDate` is read with a numeric offset or one of the zone names RFC 822 defines (`UT`, `GMT`, `EST`, `EDT`, `CST`, `CDT`, `MST`, `MDT`, `PST`, `PDT`), at that name's fixed offset. Any other zone name (`IST`, `CET`) is not guessed: the date reads as `null`.

**Links are web addresses or null** (DEC-1452 point 11): the feed's link and each item's link are kept only when they are absolute `http:` or `https:` addresses, and answered `null` otherwise, so no template can carry a `javascript:` or `data:` address into a page's `href`. An item with neither a guid nor such a link has a `null` id.

### Bounds and refusals

- **The outbound guard applies to every hop, as for `readPage`**: the egress allow-list and proxy; a private, loopback or link-local address refused unless its host and port are listed in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` (`SOVRIUM_ALLOW_PRIVATE_OUTBOUND` does not lift it); at most five redirects, each judged before it is followed; `timeout` one deadline for the whole read; a value from run data inside a written `url` encoded for its position; one message for a host it could not reach, naming the host.
- **A feed is untrusted XML**: a document holding a DOCTYPE is refused whatever it declares, nothing is expanded or fetched from inside it, and a document deeper than 100 levels or holding more than 100000 elements and attributes is refused (the rules of `data/parseXml`).
- **What is read**: `application/rss+xml`, `application/atom+xml`, `application/rdf+xml`, `application/xml` and `text/xml`; any other type fails the step naming it, and a document of those types whose root is not `rss`, `feed` or `RDF` fails naming the root. A feed past `maxBytes` (default 1 MiB, at most 5 MiB) fails before it is parsed. A status outside 2xx fails naming it.
- **`maxItems`** (default 100, 1 to 1000) keeps the first items; the output says `truncated: true` and `count` how many it kept.
- **Refusals name the step and the bound or the type** and never quote the feed.
- **Combinations**: each read counts against the run's step ceiling; its output against `SOVRIUM_AUTOMATION_MAX_STEP_OUTPUT_BYTES`. In a confidential automation neither the URL nor the items reach the run's rows. `SOVRIUM_AUTOMATION_DISABLED_ACTIONS=http.readFeed` switches it off. An AI agent may name it in `tools.actions` like any http step.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                          | Status |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-HTTP-READ-FEED-001 | An RSS feed is answered as its title, link and items, each with an id from its guid, a title, a link, a publication date in UTC and a summary as text without markup                                                                               | ✅     |
| APP-AUTOMATION-ACTION-HTTP-READ-FEED-002 | An Atom feed is answered in the same shape as RSS, its id, alternate link, dates, text title, summary and author name read from the entry                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-HTTP-READ-FEED-003 | A feed read followed by a filterNew step on the item id files only the posts that appeared since the last run                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-HTTP-READ-FEED-004 | A feed holding a DOCTYPE, an HTML page and a feed past maxBytes each fail the step by name, expanding nothing, and a feed longer than maxItems answers its first items and says it was cut                                                         | ✅     |
| APP-AUTOMATION-ACTION-HTTP-READ-FEED-005 | A feed on an unlisted private address, a redirect to one and a feed that never answers fail the step, the first two with the same words naming the host, the last at its timeout, while a confidential automation keeps no feed content in its run | ✅     |
| APP-AUTOMATION-ACTION-HTTP-READ-FEED-006 | The feed's title and each item's title are read as HTML once into text like summaries, a summary escaped twice reads as its literal text and an Atom content of type xhtml reads as its text                                                       | ✅     |
| APP-AUTOMATION-ACTION-HTTP-READ-FEED-007 | A feed's link and an item's link that are not http or https addresses are answered as null, and an item with no guid and no such link has a null id                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-HTTP-READ-FEED-008 | An RSS date written with a zone name RFC 822 defines (EST, PDT, UT) is read as that instant in UTC, and one written with another zone name reads as null                                                                                           | ✅     |

**Unit contracts** (the feed reader's test, which an E2E cannot measure): at the default bounds, a 1 MiB feed of one-character items is read in linear time and memory, and the text extraction of a 2000-character summary of nested markup is linear in its length.

### Out of Scope

- A feed trigger of its own: a `cron` trigger, `readFeed` and `filterNew` are the trigger, and a feed polled on a schedule needs nothing new to remember.
- JSON Feed, podcast fields (`enclosure`, iTunes tags) and media: the item's `link` is the post.
- Following links inside a feed or fetching a full article: `readPage` reads the page an item links to.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/http/read-feed.ts`
- **Outbound guard**: the one `readPage` uses, with `listedPrivateHostsOnly`
- **XML**: `fast-xml-parser` (ADR-061), with the guards of `data/parseXml`
- **Decision**: DEC-1449, amended by DEC-1452 points 10 and 11
- **E2E Spec**: `specs/automations/actions/http/read-feed.spec.ts`
