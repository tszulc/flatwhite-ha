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
    await page.clock.install({ time: new Date('2026-12-10T15:00:00Z') });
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
          'sun.sun': { entity_id: 'sun.sun', state: 'above_horizon', attributes: { next_rising: '2026-12-11T12:45:00Z', next_setting: '2026-12-10T21:45:00Z' } },
          'weather.london_forecast': { entity_id: 'weather.london_forecast', state: 'fog', attributes: { temperature: -0.9, temperature_unit: '°C', wind_speed: 4, wind_bearing: 95, wind_speed_unit: 'km/h', humidity: 100 } },
          'sensor.london_uv_index': { entity_id: 'sensor.london_uv_index', state: '1', attributes: {} },
          'sensor.london_wind_chill': { entity_id: 'sensor.london_wind_chill', state: '-3', attributes: { unit_of_measurement: '°C' } },
        };
        const daily = [
          ['partlycloudy', 7, -1, 0, 0], ['snowy-rainy', 4, -2, 3, 60], ['sunny', 6, 3, 0, 0],
          ['rainy', 8, 1, 9, 30], ['rainy', 4, -1, 25, 60], ['snowy-rainy', 1, -4, 0, 30],
        ].map(([condition, temperature, templow, amount, chance], i) => ({ datetime: new Date(Date.UTC(2026, 11, 10 + i, 10)).toISOString(), condition, temperature, templow, ...(probability ? { precipitation_probability: chance } : { precipitation: amount }) }));
        const hourly = Array.from({ length: 10 }, (_, i) => ({ datetime: new Date(Date.UTC(2026, 11, 10, 15 + i)).toISOString(), condition: i < 4 ? 'sunny' : 'partlycloudy', temperature: [1, 3, 4, 6, 6, 7, 7, 6, 4, 3][i], ...(probability ? { precipitation_probability: i > 7 ? 10 : 0 } : { precipitation: 0 }) }));
        document.body.append(card);
        card.hass = { states, entities: { 'weather.london_forecast': { device_id: 'london' }, 'sensor.london_uv_index': { device_id: 'london', translation_key: 'uv_index' }, 'sensor.london_wind_chill': { device_id: 'london', translation_key: 'wind_chill' } }, locale: { language: 'en-CA' }, callService: async () => {}, callWS: async message => ({ response: { 'weather.london_forecast': { forecast: message.service_data.type === 'daily' ? daily : hourly } } }) };
        window.weatherFixture = card.hass;
      }, probability);
      const card = page.locator('flatwhite-weather-card');
      await card.locator('.day').first().waitFor();
      assert.equal(await card.locator('.day').nth(1).locator('.drain').textContent(), probability ? '60%' : '3 mm');
      assert.equal(await card.locator('[title="UV index"]').textContent(), 'UV 1');
      assert.equal(await card.locator('.fact').first().textContent(), 'Feels like -3°C');
      assert.equal(await card.locator('.hglyph ha-icon').nth(6).getAttribute('icon'), 'mdi:weather-partly-cloudy');
      assert.equal(await card.locator('.hglyph ha-icon').nth(7).getAttribute('icon'), 'mdi:weather-night-partly-cloudy');
      await card.screenshot({ path: `${output}/${probability ? 'precipitation-probability' : 'precipitation-amount'}-${width}.png` });
    }
    await page.clock.setSystemTime(new Date('2026-12-10T22:00:00Z'));
    await page.evaluate(() => {
      document.body.replaceChildren();
      const base = window.weatherFixture;
      const card = document.createElement('flatwhite-weather-card');
      card.style.height = innerWidth < 640 ? '760px' : '420px';
      card.setAttribute('appearance', 'dark');
      card.setConfig({ entity: 'weather.london_forecast' });
      document.body.append(card);
      card.hass = { ...base, states: { ...base.states,
        'weather.london_forecast': { ...base.states['weather.london_forecast'], state: 'partlycloudy', attributes: { ...base.states['weather.london_forecast'].attributes, temperature: 7, apparent_temperature: 7 } },
        'sun.sun': { entity_id: 'sun.sun', state: 'below_horizon', attributes: { next_rising: '2026-12-11T12:45:00Z', next_setting: '2026-12-11T21:45:00Z' } },
      }, callWS: async message => {
        const result = await base.callWS(message);
        if (message.service_data.type === 'hourly') result.response['weather.london_forecast'].forecast = result.response['weather.london_forecast'].forecast.map((hour, i) => ({ ...hour, datetime: new Date(Date.now() + i * 3600000).toISOString(), condition: ['clear-night', 'partlycloudy', 'sunny'][i % 3] }));
        return result;
      } };
    });
    const nightCard = page.locator('flatwhite-weather-card');
    await nightCard.locator('.hour').first().waitFor();
    assert.equal(await nightCard.locator('.glyph').evaluate(icon => getComputedStyle(icon).color), 'rgb(183, 196, 255)');
    assert.ok((await nightCard.locator('.hglyph').evaluateAll(icons => icons.map(icon => getComputedStyle(icon).color))).every(colour => colour === 'rgb(183, 196, 255)'), 'All moon variants share the clear-night tint');
    assert.equal(await nightCard.locator('.dglyph').first().evaluate(icon => getComputedStyle(icon).color), 'rgb(255, 179, 64)', 'Daily daytime icons keep their colour');
    await nightCard.screenshot({ path: `${output}/night-colours-${width}.png`, animations: 'disabled' });
    await page.clock.setSystemTime(new Date('2026-12-10T15:00:00Z'));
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
    for (const state of ['below_horizon', 'above_horizon']) {
      await home.evaluate((home, state) => {
        const hass = window.weatherFixture;
        home.hass = { ...hass, states: { ...hass.states, 'sun.sun': { ...hass.states['sun.sun'], state }, 'weather.london_forecast': { ...hass.states['weather.london_forecast'], state: 'partlycloudy' } } };
      }, state);
      assert.equal(await home.locator('.weather-compact ha-icon').getAttribute('icon'), state === 'below_horizon' ? 'mdi:weather-night-partly-cloudy' : 'mdi:weather-partly-cloudy');
      assert.equal(await home.locator('.weather-compact ha-icon').evaluate(icon => getComputedStyle(icon).color), state === 'below_horizon' ? 'rgb(183, 196, 255)' : 'rgb(255, 179, 64)');
    }
    await home.evaluate(home => {
      const base = window.weatherFixture;
      window.alertRequests = 0;
      const titles = { warnings: 'Freezing rain warning', watches: 'Winter storm watch', advisories: 'Weather advisory' };
      const states = { ...base.states };
      const entities = { ...base.entities, 'weather.london_forecast': { ...base.entities['weather.london_forecast'], platform: 'environment_canada', config_entry_id: 'london-entry' } };
      for (const [key, title] of Object.entries(titles)) {
        const id = `sensor.london_${key}`;
        states[id] = { entity_id: id, state: '1', attributes: { alert_1: title, alert_time_1: '2026-12-10T14:30:00Z' } };
        entities[id] = { device_id: 'london', translation_key: key };
      }
      window.alertFixture = { ...base, states, entities, themes: { darkMode: true }, callWS: async message => {
        if (message.domain !== 'environment_canada') return base.callWS(message);
        window.alertRequests++;
        if (message.service_data.config_entry_id !== 'london-entry') throw new Error('Wrong alert location');
        return { response: {
          warnings: [{ title: titles.warnings, text: 'Freezing rain is possible overnight. Surfaces may become icy. Allow extra time for travel.', area: 'London', expiry_time: '2026-12-11T12:00:00Z', url: 'https://weather.gc.ca/warnings/' }],
          watches: [{ title: titles.watches, text: 'Conditions are favourable for a winter storm.' }], advisories: [{ title: titles.advisories }],
        } };
      } };
      home.hass = window.alertFixture;
    });
    await home.getByRole('button', { name: 'Overview', exact: true }).click();
    await home.locator('.dock').evaluate(dock => { dock.style.visibility = 'hidden'; });
    const alertsCard = home.locator('flatwhite-weather-card');
    const panel = alertsCard.locator('.alerts');
    await panel.waitFor({ state: 'visible' });
    assert.equal(await alertsCard.locator('.alert-heading').textContent(), 'Freezing rain warning');
    assert.equal(await alertsCard.locator('.alert-counts').textContent(), '1 warning · 1 watch · 1 advisory');
    assert.equal(await page.evaluate(() => window.alertRequests), 0);
    await alertsCard.screenshot({ path: `${output}/alerts-collapsed-${width}.png`, animations: 'disabled' });
    await alertsCard.locator('.alert-summary').press('Enter');
    await alertsCard.locator('.alert-message').first().waitFor();
    assert.equal(await alertsCard.locator('.alert-item').count(), 3);
    assert.equal(await page.evaluate(() => window.alertRequests), 1);
    assert.equal(await alertsCard.evaluate(card => {
      const root = card.shadowRoot;
      return root.querySelector('.hours').getBoundingClientRect().bottom <= card.getBoundingClientRect().bottom + 1;
    }), true, 'Expanded alerts do not push the hours outside the card');
    await alertsCard.locator('.alert-summary').evaluate(summary => summary.blur());
    await alertsCard.screenshot({ path: `${output}/alerts-expanded-${width}.png`, animations: 'disabled' });
    if (width === 1280) {
      await home.evaluate(home => { home.hass = { ...window.alertFixture, themes: { darkMode: false } }; });
      assert.equal(await alertsCard.locator('.alert-summary ha-icon').first().evaluate(icon => getComputedStyle(icon).color), 'rgb(151, 88, 0)');
      await alertsCard.screenshot({ path: `${output}/alerts-light-${width}.png`, animations: 'disabled' });
    }
    await home.evaluate(home => {
      const states = { ...window.alertFixture.states };
      for (const key of ['warnings', 'watches', 'advisories']) states[`sensor.london_${key}`] = { ...states[`sensor.london_${key}`], state: '0' };
      home.hass = { ...window.alertFixture, states };
    });
    assert.equal(await panel.isVisible(), false, 'Cleared alerts disappear');
    await page.evaluate(() => {
      document.body.replaceChildren();
      window.weatherRequests = 0;
      const card = document.createElement('flatwhite-weather-card');
      card.setConfig({ entity: 'weather.london_forecast' });
      document.body.append(card);
      card.hass = { ...window.weatherFixture, callWS: async message => {
        window.weatherRequests++;
        const forecast = message.service_data.type === 'hourly' ? [
          { datetime: '2026-12-10T14:45:00Z', condition: 'sunny', temperature: 1 },
          { datetime: '2026-12-10T15:45:00Z', condition: 'sunny', temperature: 3 },
        ] : [];
        return { response: { 'weather.london_forecast': { forecast } } };
      } };
    });
    const refreshing = page.locator('flatwhite-weather-card');
    await refreshing.locator('.hour').nth(1).waitFor();
    await page.clock.fastForward(20 * 60000);
    assert.equal(await refreshing.locator('.hour').count(), 1, 'Standalone card refreshes before the old 30-minute interval');
    assert.equal(await page.evaluate(() => window.weatherRequests), 2, 'Rendering does not increase forecast polling');
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('Weather: precipitation, feels-like/UV, solar icons, expandable alerts, room navigation, and five-minute refresh passed at desktop and mobile widths.');
} finally {
  await browser.close();
  await server.close();
}
