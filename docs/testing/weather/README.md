# Weather review screenshots

Generated with `bun run build` and `node tools/e2e/weather.mjs` at 1280px and 390px viewport widths using the standalone Home Assistant harness and real MDI paths.

The fixed fixtures illustrate the existing `precipitation` amounts (3, 9 and 25 mm) and the new `precipitation_probability` fallback (60%, 30% and 60%). Temperatures and probabilities follow the London Environment Canada example from December 10, 2026; amounts illustrate the original card format and are not Environment Canada predictions. Both variants include UV 1 from the related sensor.

The compact screenshots show the corrected grey fog icon after switching rooms. These are browser fixtures, not screenshots of a deployed Home Assistant instance.

The sun fixture uses a 16:45 local sunset and 07:45 next sunrise. Hourly icons switch to night after sunset, including the 17:00 and 18:00 forecasts that previously used daytime icons. Current icons follow `sun.sun`; daily forecasts retain daytime icons. Without usable sun data, the previous 07:00–19:00 rule remains a fallback. Standalone cards render every five minutes while forecast requests retain their 30-minute cache.

Feels like is the first fact pill. It prefers the weather entity's apparent temperature, then a wind-chill or humidex sensor on the same device, and otherwise uses the actual temperature. Sensor temperatures are converted to the weather entity's Celsius/Fahrenheit unit. These screenshots use a sample wind chill of -3°C.
