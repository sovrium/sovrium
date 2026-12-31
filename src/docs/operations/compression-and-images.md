# Compression, Images and Frugal Defaults

> What Sovrium already does to keep pages small with no switch: gzip answers, WebP image transforms, server rendering and one binary.

Use when the person asks: "is my site compressed", "why are my images WebP", "can I get AVIF images", "my proxy compresses twice".

## Operation

No operation ships for this: there is nothing to configure.

## Check it

```bash
curl -sI -H 'Accept-Encoding: gzip' https://app.example.com/ | grep -i content-encoding
# content-encoding: gzip
```

## Constraints on compressed answers

- Sovrium gzips pages, data, scripts and stylesheets over 1 KB for any browser that accepts it. Event streams, small answers, fonts and images go as they are.
- A proxy that compresses too (Caddy's `encode`, nginx's `gzip`) leaves an already-encoded answer alone. A proxy that removes `Accept-Encoding` gets plain answers and compresses them itself.
- Cached pages still revalidate: `If-None-Match` answers `304`, with the same `Vary` header as the full answer.
- A background or framed request started by another site gets an uncompressed answer. A visitor who follows a link from elsewhere still gets the compressed page.

## Constraints on images

- Server-side image transforms encode to WebP, about a quarter to a third smaller than JPEG at the same quality, with transparency kept.
- There is no instance setting. An automation that needs another format passes it on the action.
- AVIF is not offered as a transform output, because the Linux runtime has no AV1 encoder.

## What frugal by default already means

Before any `ECO_*` variable, Sovrium:

- ships one binary with no separate runtime;
- runs on SQLite and local storage, with no managed database required;
- renders on the server and sends only the scripts a page uses, loading heavy editors on demand;
- loads the form runtime once per page, however many forms it draws;
- compiles CSS per theme and caches it, with no large static stylesheet;
- can answer AI calls from a local model.

## Prove it live

The command above prints `content-encoding: gzip` for any page over 1 KB.

## Next

- **Ecoconception**: the opt-in `ECO_*` levers.
- **GDPR & Privacy**: data minimisation as a privacy-and-frugality twin.
- **Analytics**: bounded retention and cookie-free tracking.
