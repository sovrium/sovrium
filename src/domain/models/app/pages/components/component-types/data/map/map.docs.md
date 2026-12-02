# Maps

> The `map` component: the records of a table drawn as pins at their location, with a list twin that a keyboard and a screen reader can use.

A `map` places one pin per record at the value of a `geolocation` field. Beside it, a list of the same pins opens the same cards, for a keyboard or a screen reader.

```yaml
- type: map
  dataSource: { table: stores }
  locationField: address # a geolocation field
  labelField: name
  colorField: status # each pin in its option colour
  onPinClick: { type: navigate, path: '/stores/$record.id' }
```

Clicking a pin opens its card. With `onPinClick`, the card carries an **Open** button that runs `navigate` or `openSheet`. Nearby pins merge into one marker with their count unless `cluster: false`. Reference: shadcn/ui Button Group, Item, Popover.

## Fixing the view

The map opens fitted to its pins. `center` and `zoom` open it on a fixed view instead, and `height` sets its height in pixels (400 by default).

```yaml
- type: map
  dataSource: { table: stores }
  locationField: address
  labelField: name
  center: { lat: 48.8566, lng: 2.3522 }
  zoom: 12
  height: 520
```

:::details Where the map tiles come from

- The operator names the tile server in the `MAP_TILES_URL` environment variable. The app config cannot name one.
- With the variable unset, the map draws a neutral grid under its pins and requests no tiles.
- A record with an empty location appears in the list and draws no pin.

:::

<!-- sovrium:options type:map -->
