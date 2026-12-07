import { afterAll, afterEach, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import type { Hass } from '../src/types';
GlobalRegistrator.register({ url: 'http://localhost/' });
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => document.body.replaceChildren());
const { FlatwhitePondCard, POND_DEFAULTS } = await import('../src/pond');
const { discover } = await import('../src/discover');
customElements.define('fw-pond-test', FlatwhitePondCard);
function setup() {
  const calls: unknown[][] = [];
  const hass: Hass = {
    states: {
      [POND_DEFAULTS.entity]: { entity_id: POND_DEFAULTS.entity, state: 'on', attributes: {} },
      [POND_DEFAULTS.temperature]: { entity_id: POND_DEFAULTS.temperature, state: '-2.4', attributes: { unit_of_measurement: '°C' } },
      [POND_DEFAULTS.winter_mode]: { entity_id: POND_DEFAULTS.winter_mode, state: 'on', attributes: {} },
    },
    entities: {}, areas: { backyard: { area_id: 'backyard', name: 'Backyard' } },
    callService: async (...args) => { calls.push(args); },
  };
  const card = document.createElement('fw-pond-test') as FlatwhitePondCard;
  card.setConfig(POND_DEFAULTS); card.hass = hass; document.body.append(card);
  return { card, root: card.shadowRoot!, hass, calls };
}
test('discovers Pond in Backyard even when its switch has no area; honours exclusions and hidden switches', () => {
  const { hass } = setup();
  expect(discover(hass).pond).toEqual({ entity: POND_DEFAULTS.entity });
  expect(discover(hass).placement?.pond).toBe('backyard');
  expect(discover(hass).rooms?.[0].id).toBe('backyard');
  expect(discover(hass, [POND_DEFAULTS.entity]).pond).toBeUndefined();
  expect(discover(hass, ['backyard']).placement?.pond).toBeUndefined();
  hass.entities = { [POND_DEFAULTS.entity]: { hidden: true } };
  expect(discover(hass).pond).toBeUndefined();
});
test('temperature and winter mode update live; seasonal power calls only the pond switch', async () => {
  const { card, root, hass, calls } = setup();
  expect(root.querySelector('.reading')?.textContent).toBe('-2.4°C');
  expect(root.querySelector('.status')?.textContent).toBe('Winter mode · On');
  expect(root.querySelector('.equipment')?.textContent).toBe('De-icer');
  root.querySelector('button')!.click(); await Promise.resolve();
  hass.states[POND_DEFAULTS.entity].state = 'off';
  hass.states[POND_DEFAULTS.winter_mode].state = 'off'; card.hass = hass;
  expect(root.querySelector('.status')?.textContent).toBe('Winter mode · Off');
  expect(root.querySelector('.equipment')?.textContent).toBe('Pump');
  expect(root.querySelector('button')?.getAttribute('aria-label')).toBe('Turn on pump');
  root.querySelector('button')!.click(); await Promise.resolve();
  expect(calls).toEqual([
    ['switch', 'turn_off', { entity_id: POND_DEFAULTS.entity }],
    ['switch', 'turn_on', { entity_id: POND_DEFAULTS.entity }],
  ]);
});
test('missing or invalid readings stay unavailable; disconnected and missing switches cannot send commands', () => {
  const { card, root, hass, calls } = setup();
  for (const state of ['', 'unknown', 'unavailable', 'NaN', 'Infinity']) {
    hass.states[POND_DEFAULTS.temperature].state = state; card.hass = hass;
    expect(root.querySelector('.reading')?.textContent).toBe('—');
  }
  delete hass.states[POND_DEFAULTS.temperature]; delete hass.states[POND_DEFAULTS.winter_mode];
  hass.states[POND_DEFAULTS.entity].state = 'unavailable'; card.hass = hass;
  expect(root.querySelector('.status')?.textContent).toBe('Winter mode · Unavailable');
  expect(root.querySelector('button')!.disabled).toBe(true);
  root.querySelector('button')!.click();
  delete hass.states[POND_DEFAULTS.entity]; card.hass = hass;
  expect(root.querySelector('button')!.disabled).toBe(true);
  hass.connection = { connected: false }; card.hass = hass;
  expect(root.querySelector('.state')?.textContent).toBe('Unavailable');
  expect(calls).toEqual([]);
});
test('busy commands cannot duplicate; service failure is visible and allows retry', async () => {
  const { card, root, hass } = setup();
  let reject!: (error: Error) => void;
  let calls = 0;
  hass.callService = () => { calls++; return new Promise((_, fail) => { reject = fail; }); }; card.hass = hass;
  root.querySelector('button')!.click(); root.querySelector('button')!.click();
  expect(calls).toBe(1);
  expect(root.querySelector('button')!.disabled).toBe(true);
  reject(new Error('Device offline')); await Promise.resolve();
  expect(root.querySelector('.error')?.textContent).toContain('Device offline');
  expect(root.querySelector('button')!.disabled).toBe(false);
});
test('stable updates preserve nodes; dark mode and configuration validation work', () => {
  const { card, root, hass } = setup();
  const node = root.querySelector('.equipment'); card.hass = { ...hass };
  expect(root.querySelector('.equipment')).toBe(node);
  card.setAttribute('appearance', 'dark'); expect(root.querySelector('article')?.classList.contains('dark')).toBe(true);
  expect(() => card.setConfig({ entity: 'light.pond' })).toThrow();
});
