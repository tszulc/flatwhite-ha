# Weather review screenshots

Generated with `bun run build` and `node tools/e2e/weather.mjs` at 1280px and 390px viewport widths using the standalone Home Assistant harness and real MDI paths.

The fixed fixtures illustrate the existing `precipitation` amounts (3, 9 and 25 mm) and the new `precipitation_probability` fallback (60%, 30% and 60%). Temperatures and probabilities follow the London Environment Canada example from December 10, 2026; amounts illustrate the original card format and are not Environment Canada predictions. Both variants include UV 1 from the related sensor.

The compact screenshots show the corrected grey fog icon after switching rooms. These are browser fixtures, not screenshots of a deployed Home Assistant instance.

The sun fixture uses a 16:45 local sunset and 07:45 next sunrise. Hourly icons switch to night after sunset, including the 17:00 and 18:00 forecasts that previously used daytime icons. Current icons follow `sun.sun`; daily forecasts retain daytime icons. Without usable sun data, the previous 07:00–19:00 rule remains a fallback. Standalone cards render every five minutes while forecast requests retain their 30-minute cache.

`night-colours-*` shows clear-night, partly-cloudy and sunny forecasts using the same lavender moon tint at night, including the current icon. Daytime icons and the rain/snow/fog condition colours stay unchanged. The browser checks the computed colours in the hourly strip and compact room status as well.

Feels like is the first fact pill. It prefers the weather entity's apparent temperature, then a wind-chill or humidex sensor on the same device, and otherwise uses the actual temperature. Sensor temperatures are converted to the weather entity's Celsius/Fahrenheit unit. These screenshots use a sample wind chill of -3°C.

The approved below-facts alert summary is implemented. Related warning, watch, advisory, and statement sensors provide counts and titles; ended alerts are excluded. Opening the summary loads the selected integration's `environment_canada.get_alerts` response for text, area, expiry and source links where supplied. Closed summaries do not request details. Open details refresh at most every five minutes and retain the sensor titles on failure, with a retry button.

`alerts-collapsed-*`, `alerts-expanded-*` and `alerts-light-*` show the actual Home card with illustrative alerts. The browser checks keyboard expansion, source selection, bounded scrolling, light/dark contrast, and removal when alerts clear. Unit tests also cover failed requests, unsafe text/URLs, station isolation, unavailable sensors, and late-response invalidation. The original A/B/C placement study remains on `codex/weather-alerts-prototype`; variant A was selected.
