# Environment Variables: Maps, Search and Video

> Draw real map tiles, suggest addresses as people type, give automations a web search, and add call links with your own video service.

Use when the person asks: "show a real map instead of a grid", "suggest addresses in my form", "let the agent search the web", "add a video call link to bookings".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
MAP_TILES_URL=https://tiles.example.com/{z}/{x}/{y}.png
MAP_TILES_ATTRIBUTION=© OpenStreetMap contributors
GEOCODER_URL=https://geocode.example.com/search
SOVRIUM_SEARCH_URL=https://search.example.com
VIDEO_ROOM_URL=https://meet.example.com
```

## Constraints on maps and addresses

- With nothing set, a `map` draws a neutral grid and requests no tiles, and address questions with `address.autocomplete` ask no geocoder.
- `MAP_TILES_URL`: a tile address template over `https://`, containing `{z}`, `{x}` and `{y}`. `MAP_TILES_ATTRIBUTION`: the line drawn in the corner of every map, as the provider's licence asks.
- `GEOCODER_URL`: a Nominatim-compatible search endpoint the server asks for address suggestions, with the typed text, the form's language and countries, nothing identifying the respondent. Lookups are limited to 30 a minute per form and client address, per server process, and wait 3 seconds at most. A failing geocoder is answered with fixed words, never its own.
- The public OpenStreetMap Nominatim service does not allow suggestions as a person types: use your own or one whose terms allow it.
- Refused by `sovrium start` and `sovrium build`: a `MAP_TILES_URL` that is not `https://` or lacks `{z}`, `{x}` or `{y}` (an empty value means unset); a `GEOCODER_URL` that is not `https://` (or `http://` on `localhost`, `127.0.0.1` or `[::1]`), or carries a query, fragment, user name or password, never printing a password. A private address needs its host and port in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`.

## Constraints on search and video

- `SOVRIUM_SEARCH_URL`: the base URL of a SearXNG-compatible service, queried as `<url>/search?q=…&format=json`. Unset, a search step fails naming it; a value that is not an `http` or `https` URL without a query refuses to start. An app may read it, so write no user or password in it. A service on this machine is reached only once its host is listed in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`.
- `VIDEO_ROOM_URL`: the video service's address (a Jitsi Meet server, for instance); a room is this address, a slash and the room's name. Unset, no call link is drawn. An address that is not `https`, an `http` address off this host, or a user, password, query or fragment in it refuses to start.

## Prove it live

A page with a `map` shows tiles from `MAP_TILES_URL` with the attribution line, and typing in an address question lists suggestions.
