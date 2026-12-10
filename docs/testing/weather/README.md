# Weather review screenshots

Generated with `bun run build` and `node tools/e2e/weather.mjs` at 1280px and 390px viewport widths using the standalone Home Assistant harness and real MDI paths.

The fixed fixtures illustrate the existing `precipitation` amounts (3, 9 and 25 mm) and the new `precipitation_probability` fallback (60%, 30% and 60%). Temperatures and probabilities follow the London Environment Canada example from December 10, 2026; amounts illustrate the original card format and are not Environment Canada predictions. Both variants include UV 1 from the related sensor.

The compact screenshots show the corrected grey fog icon after switching rooms. These are browser fixtures, not screenshots of a deployed Home Assistant instance.
