import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { serve } from './server.mjs';

const output = 'docs/testing/weather';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const server = await serve();
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 1000 }, timezoneId: 'America/Toronto', locale: 'en-CA' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.setFixedTime(new Date('2026-12-10T15:00:00Z'));
    await page.goto(`${server.url}/?nolens`);
    await page.waitForFunction(() => window.harness?.ready);
    for (const probability of [false, true]) {
      await page.evaluate(probability => {
        document.body.replaceChildren();
        document.body.style.cssText = 'margin:24px;background:linear-gradient(135deg,#466d8c,#403f61);color:white';
        const card = document.createElement('flatwhite-weather-card');
        card.style.height = innerWidth < 640 ? '760px' : '420px';
        card.setAttribute('appearance', 'dark');
        card.setConfig({ entity: 'weather.london_forecast' });
        const states = {
          'weather.london_forecast': { entity_id: 'weather.london_forecast', state: 'fog', attributes: { temperature: -0.9, temperature_unit: '°C', wind_speed: 4, wind_bearing: 95, wind_speed_unit: 'km/h', humidity: 100 } },
          'sensor.london_uv_index': { entity_id: 'sensor.london_uv_index', state: '1', attributes: {} },
        };
        const daily = [
          ['partlycloudy', 7, -1, 0, 0], ['snowy-rainy', 4, -2, 3, 60], ['sunny', 6, 3, 0, 0],
          ['rainy', 8, 1, 9, 30], ['rainy', 4, -1, 25, 60], ['snowy-rainy', 1, -4, 0, 30],
        ].map(([condition, temperature, templow, amount, chance], i) => ({ datetime: new Date(Date.UTC(2026, 11, 10 + i, 10)).toISOString(), condition, temperature, templow, ...(probability ? { precipitation_probability: chance } : { precipitation: amount }) }));
        const hourly = Array.from({ length: 10 }, (_, i) => ({ datetime: new Date(Date.UTC(2026, 11, 10, 15 + i)).toISOString(), condition: i < 4 ? 'sunny' : 'partlycloudy', temperature: [1, 3, 4, 6, 6, 7, 7, 6, 4, 3][i], ...(probability ? { precipitation_probability: i > 7 ? 10 : 0 } : { precipitation: 0 }) }));
        document.body.append(card);
        card.hass = { states, entities: { 'weather.london_forecast': { device_id: 'london' }, 'sensor.london_uv_index': { device_id: 'london', translation_key: 'uv_index' } }, locale: { language: 'en-CA' }, callService: async () => {}, callWS: async message => ({ response: { 'weather.london_forecast': { forecast: message.service_data.type === 'daily' ? daily : hourly } } }) };
        window.weatherFixture = card.hass;
      }, probability);
      const card = page.locator('flatwhite-weather-card');
      await card.locator('.day').first().waitFor();
      assert.equal(await card.locator('.day').nth(1).locator('.drain').textContent(), probability ? '60%' : '3 mm');
      assert.equal(await card.locator('[title="UV index"]').textContent(), 'UV 1');
      await card.screenshot({ path: `${output}/${probability ? 'precipitation-probability' : 'precipitation-amount'}-${width}.png` });
    }
    await page.evaluate(() => {
      document.body.replaceChildren();
      const home = document.createElement('flatwhite-home-card');
      home.setConfig({ discover: false, weather: 'weather.london_forecast', rooms: [{ id: 'kitchen', name: 'Kitchen' }, { id: 'living', name: 'Living room' }] });
      document.body.append(home);
      home.hass = { ...window.weatherFixture, themes: { darkMode: true }, user: { name: 'Sam' } };
    });
    const home = page.locator('flatwhite-home-card');
    for (const room of ['Kitchen', 'Living room']) {
      await home.getByRole('button', { name: room, exact: true }).click();
      assert.equal(await home.locator('.weather-compact ha-icon').getAttribute('icon'), 'mdi:weather-fog');
      assert.equal(await home.locator('.weather-compact ha-icon').evaluate(icon => getComputedStyle(icon).color), 'rgb(154, 167, 185)');
    }
    await home.locator('.weather-compact').screenshot({ path: `${output}/compact-fog-${width}.png`, animations: 'disabled' });
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('Weather: amount, probability, related UV, and compact fog icon/tint passed at desktop and mobile widths.');
} finally {
  await browser.close();
  await server.close();
}
