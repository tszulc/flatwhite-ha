import { afterAll, afterEach, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
GlobalRegistrator.register({ url: 'http://localhost/' });
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => document.body.replaceChildren());
const { FlatwhiteThermostatCard } = await import('../src/thermostat');
customElements.define('flatwhite-thermostat-card', FlatwhiteThermostatCard);
const entity = 'climate.thermostat_nativezone';
const attributes = { temperature_unit: '°C', min_temp: 13, max_temp: 37, target_temp_step: 0.5, supported_features: 415,
  hvac_modes: ['off', 'auto', 'heat_cool', 'heat', 'cool'], current_temperature: 21, temperature: 17,
  current_humidity: 53, hvac_action: 'idle', fan_modes: ['Auto', 'On', 'Circulate'], fan_mode: 'Auto',
  preset_modes: ['None', 'Home', 'Away', 'Sleep'], preset_mode: 'None' };
function setup(attrs = {}, state = 'heat', online = true, service?: (...args: any[]) => Promise<unknown>) {
  const calls: unknown[][] = [];
  const hass = { states: { [entity]: { entity_id: entity, state, attributes: { ...attributes, ...attrs } } }, connection: { connected: online },
    callService: service || (async (...args: unknown[]) => { calls.push(args); }) };
  const card = document.createElement('flatwhite-thermostat-card') as FlatwhiteThermostatCard;
  card.setConfig({ entity }); document.body.append(card); card.hass = hass;
  const root = card.shadowRoot!;
  const q = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const choose = (key: string, value: string) => { const select = q<HTMLSelectElement>('[aria-label="' + key + '"]'); select.value = value; select.dispatchEvent(new Event('change')); };
  return { card, root, q, hass, calls, choose };
}
const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

test('shows actual temperature, humidity and target with native mode options', () => {
  const { q } = setup();
  expect(q('.current').textContent).toBe('21°C'); expect(q('.humidity').textContent).toBe('53% humidity');
  expect(q('.status').textContent).toBe('Idle · Heat');
  expect(q('.target strong').textContent).toBe('17°C');
  expect(q<HTMLSelectElement>('[aria-label="Fan"]').value).toBe('Auto');
  expect(q<HTMLSelectElement>('[aria-label="Mode"]').options.length).toBe(5);
});
test('half-degree buttons send climate.set_temperature, without changing the displayed state prematurely', async () => {
  const { q, calls, hass, card } = setup();
  q('[aria-label="Increase target temperature"]').click(); await settle();
  expect(calls).toEqual([['climate', 'set_temperature', { entity_id: entity, temperature: 17.5 }]]);
  expect(q('.target strong').textContent).toBe('17°C');
  hass.states[entity].attributes.temperature = 17.5; card.hass = hass;
  expect(q('.target strong').textContent).toBe('17.5°C');
});
test('enforces minimum and maximum limits and missing target values', () => {
  const low = setup({ temperature: 13 }); expect(low.q<HTMLButtonElement>('[aria-label="Decrease target temperature"]').disabled).toBe(true);
  const high = setup({ temperature: 37 }); expect(high.q<HTMLButtonElement>('[aria-label="Increase target temperature"]').disabled).toBe(true);
  const missing = setup({ temperature: null, current_temperature: null });
  expect(missing.q('.current').textContent).toBe('—');
  expect(missing.q<HTMLButtonElement>('[aria-label="Increase target temperature"]').disabled).toBe(true);
});
test('heat/cool mode sends both range bounds and prevents crossed setpoints', async () => {
  const { q, calls } = setup({ temperature: null, target_temp_low: 18, target_temp_high: 23 }, 'heat_cool');
  expect(q('.target').hidden).toBe(true);
  q('[aria-label="Increase heat to temperature"]').click(); await settle();
  expect(calls).toEqual([['climate', 'set_temperature', { entity_id: entity, target_temp_low: 18.5, target_temp_high: 23 }]]);
  const equal = setup({ temperature: null, target_temp_low: 20, target_temp_high: 20 }, 'heat_cool');
  expect(equal.q<HTMLButtonElement>('[aria-label="Increase heat to temperature"]').disabled).toBe(true);
  expect(equal.q<HTMLButtonElement>('[aria-label="Decrease cool to temperature"]').disabled).toBe(true);
});
test('mode, preset and fan selectors use supported services and exact option values', async () => {
  const { choose, calls } = setup();
  choose('Mode', 'cool'); await settle(); choose('Preset', 'Sleep'); await settle(); choose('Fan', 'Circulate'); await settle();
  expect(calls).toEqual([
    ['climate', 'set_hvac_mode', { entity_id: entity, hvac_mode: 'cool' }],
    ['climate', 'set_preset_mode', { entity_id: entity, preset_mode: 'Sleep' }],
    ['climate', 'set_fan_mode', { entity_id: entity, fan_mode: 'Circulate' }],
  ]);
});
test('unavailable, unknown, disconnected and missing entities disable all controls', () => {
  for (const [state, online] of [['unavailable', true], ['unknown', true], ['heat', false]] as const) {
    const { q, root, calls, choose } = setup({}, state, online);
    expect([...root.querySelectorAll<HTMLSelectElement>('select')].every(s => s.disabled)).toBe(true);
    q('[aria-label="Increase target temperature"]').click(); choose('Mode', 'heat'); expect(calls.length).toBe(0);
    expect(q('.current').textContent).toBe('—');
  }
  const { card, q } = setup(); card.hass = { states: {}, callService: async () => {} };
  expect(q('.status').textContent).toBe('Unavailable');
});
test('off leaves mode available to turn the system back on and hides targets', () => {
  const { q } = setup({}, 'off');
  expect(q('.targets').hidden).toBe(true); expect(q<HTMLSelectElement>('[aria-label="Mode"]').disabled).toBe(false);
});
test('busy state blocks duplicate requests and reports rejected services', async () => {
  let reject!: (e: Error) => void;
  const { q } = setup({}, 'heat', true, () => new Promise((_, r) => { reject = r; }));
  q('[aria-label="Increase target temperature"]').click();
  expect(q<HTMLButtonElement>('[aria-label="Increase target temperature"]').disabled).toBe(true);
  reject(new Error('offline')); await settle();
  expect(q('.error').hidden).toBe(false); expect(q('.error').textContent).toContain('offline');
  expect(q('.target strong').textContent).toBe('17°C');
  expect(q<HTMLButtonElement>('[aria-label="Increase target temperature"]').disabled).toBe(false);
});
test('opens native details, follows appearance and hides unsupported controls', () => {
  const { card, q } = setup({ supported_features: 1 });
  let id = ''; card.addEventListener('hass-more-info', (e: any) => { id = e.detail.entityId; });
  q('[aria-label="Open thermostat details"]').click(); expect(id).toBe(entity);
  card.setAttribute('appearance', 'dark'); expect(q('article').classList.contains('dark')).toBe(true);
  expect(q('[aria-label="Fan"]').parentElement!.hidden).toBe(true);
  expect(q('[aria-label="Preset"]').parentElement!.hidden).toBe(true);
});
test('rejects invalid entity configuration', () => {
  const { card } = setup(); expect(() => card.setConfig({ entity: 'sensor.temperature' })).toThrow('climate');
});

test('Home embeds the thermostat, propagates state and appearance, and omits it from other rooms', async () => {
  const { FlatwhiteHomeCard } = await import('../src/home');
  customElements.define('fw-home-thermostat-test', FlatwhiteHomeCard);
  const { hass } = setup();
  const home = document.createElement('fw-home-thermostat-test') as FlatwhiteHomeCard;
  home.setConfig({ discover: false, thermostat: { entity }, rooms: [{ id: 'garage', name: 'Garage', icon: 'mdi:garage' }] });
  document.body.append(home); home.hass = hass;
  const sub = home.shadowRoot!.querySelector('flatwhite-thermostat-card') as FlatwhiteThermostatCard;
  expect(sub).not.toBeNull(); expect(sub.shadowRoot!.querySelector('.current')!.textContent).toBe('21°C');
  expect(sub.hasAttribute('appearance')).toBe(true);
  hass.states[entity].attributes.current_temperature = 21.5; home.hass = hass;
  expect(sub.shadowRoot!.querySelector('.current')!.textContent).toBe('21.5°C');
  (home.shadowRoot!.querySelector('[aria-label="Open Garage"]') as HTMLElement).click();
  expect(home.shadowRoot!.querySelector('flatwhite-thermostat-card')).toBeNull();
});
