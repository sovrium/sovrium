# Maps

> The `map` component: the records of a table drawn as pins at their location, with a list twin that a keyboard and a screen reader can use.

Use when the person asks: "show our stores on a map", "put the clients on a map coloured by status", "open the store page from its pin", "center the map on Paris".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: stores
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: address, type: geolocation }
      - { id: 3, name: status, type: single-select, options: [Open, Closed] }
pages:
  - name: stores
    path: /stores
    components:
      - type: map
        dataSource: { table: stores }
        locationField: address # a geolocation field
        labelField: name
        colorField: status # each pin in its option colour
        onPinClick: { type: navigate, path: '/stores/$record.id' }
        center: { lat: 48.8566, lng: 2.3522 } # left out, the map fits its pins
        zoom: 12
        height: 520
```

<!-- sovrium:options type:map -->

## Constraints

- Beside the map, a list of the same pins opens the same cards, for a keyboard or a screen reader.
- Clicking a pin opens its card. With `onPinClick`, the card carries an **Open** button that runs `navigate` or `openSheet`.
- Nearby pins merge into one marker with their count unless `cluster: false`.
- The map opens fitted to its pins; `center` and `zoom` open it on a fixed view. `height` is in pixels, 400 by default.
- The operator names the tile server in the `MAP_TILES_URL` environment variable. The app config cannot name one.
- With `MAP_TILES_URL` unset, the map draws a neutral grid under its pins and requests no tiles.
- A record with an empty location appears in the list and draws no pin.
- Reference: shadcn/ui Button Group.

## Prove it live

Open `/stores`: one pin per store with an address, a click shows its card with **Open**, and the list beside it names every store.
