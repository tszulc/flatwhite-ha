# Dashboard customizations

These additions extend Flatwhite without requiring a particular integration. Entity IDs below are examples; use the entities from your Home Assistant instance.

## Pi-hole and router telemetry

Add this to a Flatwhite Home card, or use the same options on a standalone `custom:flatwhite-network-card`:

```yaml
network:
  pi_hole:
    switch: switch.pi_hole
    queries: sensor.pi_hole_dns_queries
    blocked_percentage: sensor.pi_hole_ads_percentage_blocked
    clients: sensor.pi_hole_seen_clients
  connected_devices: sensor.router_devices_connected
```

Without Speedtest, the three counters show DNS queries, blocked percentage and Pi-hole clients. Missing readings stay unavailable. The router count is not an internet connectivity check. Pause uses Pi-hole's disable action with a five-minute duration; disconnected or unavailable controls are disabled. Existing Ping, Speedtest, Technitium and Tailscale options continue to work.

## Electricity without a whole-home meter

When Energy settings have individual device meters and no grid meter, Flatwhite combines unique top-level device statistics. Meters marked as included in another meter are excluded from the total. The card labels these totals as **monitored devices only**, disables tariff bands and historical comparisons, and does not show a whole-home flow diagram. Missing or invalid readings are not treated as zero.

A configured grid meter still takes precedence, including upstream solar, export and battery flows. Device mode shows the newest partial or zero-use day; delayed grid meters keep the existing complete-day preference.

## Thermostat

Add an explicit climate entity to the Home card:

```yaml
thermostat:
  entity: climate.home
  name: Thermostat
```

The standalone card is `custom:flatwhite-thermostat-card` with the same entity and name options. It shows current temperature and humidity, target temperature controls, and supported HVAC modes, presets and fan modes. Temperature changes respect the entity's step and limits; heat/cool ranges keep both bounds. Unsupported controls hide, and disconnected or unavailable entities cannot send commands. Errors are reported without pretending the device changed. Native details remain available.

The card supports the existing appearance, lighting, ordering and room-placement controls. It appears on Home by default and can be placed in a room with `placement.thermostat`.

## Native camera playback

On a fresh dashboard, the camera card loads Home Assistant’s native player through card helpers. A snapshot remains available while it loads, and playback is released when the card moves off screen. No camera privacy, detection or recording settings are changed.

The camera uses the same Home overview column width as other appliance cards, including Network and TV. Its labelled expand button and picture open Home Assistant’s native camera details. Existing Tapo controls remain available where supported.

## Presence pills

List the people to show first in the existing activity row:

```yaml
people:
  - person.alex
  - person.sam
```

Home shows the entity’s friendly name and Home or Away status. Missing, unknown, unavailable or disconnected tracking shows Unavailable. Tapping a pill opens native person details. Pills retain their position when light, media or other activities change, and remain visible even if there are no other activities. Room pages omit them.

## Test2 configuration

[The Test2 Home card example](../examples/test2-home.yaml) records the instance’s entity mappings and saved ordering: thermostat beside weather, Rooms in the next row, and camera beside Network. Replace the entity IDs and room names when using it elsewhere. The separate Daily controls view uses native Home Assistant cards and is not part of this Home card example.

This port is based on upstream `1.5.0-beta.4` and retains its camera discovery, car selection, and solar/battery energy-flow features. The older locally deployed bundle remains unchanged until a build from this branch is installed. No credentials, camera images, or Home Assistant state exports are needed in the repository.

## Build and release version 1.6.0

The humidifier card is included in fork version `1.6.0`, following `1.5.0`. The release tag must be exactly `v1.6.0`: the release workflow checks it against `package.json` and rejects a mismatch. No dependency versions change.

Build and validate from the repository root with Bun:

```bash
bun install --frozen-lockfile
bun run check
bun run test
bun run build
```

The test script sets `TZ=Europe/Dublin` for upstream daylight-saving tests. The build produces `dist/flatwhite-home.js`, the single dashboard bundle; it is ignored by Git.

After this PR is merged into `main`, release the merged commit:

```bash
git switch main
git pull --ff-only origin main
git tag v1.6.0
git push origin v1.6.0
```

The tag triggers `.github/workflows/release.yml`, which checks the version, runs type-checking, tests and the build, then creates the GitHub release with `flatwhite-home.js` attached. Publishing a GitHub release for the same tag also triggers that workflow. The fork skips npm publishing; the upstream npm package and jsDelivr URL do not contain these fork changes.

For HACS, use the `tszulc/flatwhite-ha` custom dashboard repository and install its `1.6.0` release once available. The fork's HACS validation currently requires valid repository topics and GitHub issues to be enabled; these are repository settings, not bundle build failures.

For a manual install, copy the built or released `flatwhite-home.js` to `config/www/flatwhite-home/flatwhite-home.js`. Set the JavaScript module resource URL to `/local/flatwhite-home/flatwhite-home.js?v=1.6.0` and reload the dashboard so clients fetch the new bundle. Keep the existing dashboard YAML, adding the humidifier entity and its placement as shown in the main README. Building or merging alone does not update the running Home Assistant dashboard.

## Pond

The Pond card discovers `switch.backyard_pond`, shows `sensor.pond_outdoor_temperature` and the read-only `input_boolean.pond_winter_mode` status, and appears on Overview and the Backyard area page. The switch is labelled **De-icer** while winter mode is on and **Pump** otherwise. Only its power button sends a switch command; winter mode is never changed by the card.

For explicit configuration (also recorded in the Test2 example):

```yaml
pond:
  entity: switch.backyard_pond
  temperature: sensor.pond_outdoor_temperature
  winter_mode: input_boolean.pond_winter_mode
placement:
  pond: backyard
```

The standalone card is `custom:flatwhite-pond-card` with the same options. Normal discovery uses the existing Backyard area, falling back to the switch's area if Backyard does not exist. The standard customization controls can move or hide it. Missing readings show a dash; unavailable or disconnected power controls are disabled.

![Pond card with winter mode on and De-icer power](cards/tile-pond.webp)

This tile is rendered from the browser harness with illustrative values, using the same warm background and WebP naming as the other card previews.

## Unavailable room readings

The home header and Rooms list distinguish unavailable or missing lights from lights known to be off. Rooms with no available lights disable their group toggle. A disconnected Home Assistant connection shows Unavailable rather than All quiet; individual light controls retain their existing availability checks.

## Room climate summaries

Visible temperature and humidity sensors with Home Assistant areas appear in room summaries, with one reading per kind. Discovery conservatively skips sensors on devices with appliance controls so a boiler or battery temperature is not presented as room temperature; explicit mappings can include any intended room sensor. The first available sensor is used; missing readings remain unavailable. An available thermostat supplies current temperature/humidity when no room sensor supplies that kind. Heating/cooling activity, humidifier activity and unlocked or unavailable locks also appear in room summaries. Climate entities now discover automatically, with the first visible thermostat and its area used unless YAML overrides it.

Use `exclude` to omit unwanted sensors, or supply an explicit list (`room_sensors: []` disables sensor discovery):

```yaml
room_sensors:
  - {entity: sensor.kitchen_temperature, room: kitchen}
  - {entity: sensor.kitchen_humidity, room: kitchen}
```

## Independent doors, windows and garage doors

Visible door/window/opening/garage-door contact sensors and door/garage/gate covers discover independently of lights. Open contacts appear in Happening now with their open duration when a valid timestamp is available; cover motion has no duration because its timestamp describes motion rather than the full open period. Tap a pill for native details. Room summaries include open/unavailable contacts, and room Security sections list their read-only status. No open/close commands are sent.

Explicit configuration overrides discovery (`contacts: []` hides contacts). `exclude` accepts contact entities and areas:

```yaml
contacts:
  - {entity: binary_sensor.back_door, name: Back door, room: kitchen}
  - {entity: cover.garage, name: Garage door, room: garage}
```

## Needs attention

Needs attention pills appear **after presence and unlocked-lock pills, before routine activity**. Active smoke, carbon monoxide, gas, leak, safety, problem and tamper sensors are discovered automatically, alongside jammed locks, vacuum/print faults and the configured humidifier's empty tank. Each pill opens native details. Cleared conditions disappear; unknown/unavailable values never imply an active hazard, and alerts are suppressed while Home Assistant is disconnected. The existing connection banner remains visible.

Hidden/disabled entities and `exclude` entities/areas are respected. Override discovery with explicit conditions, or use `attention: {entities: []}` to disable attention pills:

```yaml
attention:
  entities:
    - {entity: binary_sensor.kitchen_leak, name: Kitchen leak}
    - {entity: sensor.appliance_status, name: Appliance, active_states: [error, needs_service]}
```

These dashboard indicators do not replace dedicated smoke/CO alarms or leak protection.

Maintenance pills share this row after urgent hazards: percentage battery sensors at **20% or below**, active binary low-battery sensors and configured dishwasher salt/rinse-aid refill events. A device with both numeric and binary battery sensors gets one low-battery pill. Voltage readings are not interpreted as percentages, normal sleeping/offline devices are not maintenance alarms, and resolved warnings disappear. Names and Home Assistant area names identify the device; tap for native details. Existing car low-battery activity is promoted into the attention group without duplicating its battery sensor.

## Camera picker

When discovery finds several cameras, a labelled dropdown switches the existing camera card between them. Each camera keeps its own stream, privacy/PTZ controls and detection sensors; switching releases the previous playback. HD is preferred for Tapo devices and duplicate streams on the same registered device are omitted. Vacuum maps and printer chamber cameras remain on their own cards. Selection survives normal dashboard updates and room navigation; the card stays in its initial discovered room. The picker pauses while a command is in flight.

An explicit `camera` still selects a single camera unless a list is supplied. The same configuration works on the standalone camera card:

```yaml
camera:
  entity: camera.front
  cameras:
    - {entity: camera.front, name: Front door}
    - {entity: camera.garden_hd_stream, name: Garden, prefix: garden, events: [binary_sensor.garden_person]}
```

## Activity destinations

Activity pills first reveal their visible overview card. If that card is hidden, they open its configured room and reveal the control there. When no room destination exists, they open the source entity's native Home Assistant details. A source that has disappeared gives an explicit unavailable message. Needs attention and independent contact pills continue to open their source details directly. Revealed cards receive keyboard focus, and scrolling follows reduced-motion preferences.
