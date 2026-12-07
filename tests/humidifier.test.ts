import { afterAll, afterEach, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import type { Hass } from '../src/types';
GlobalRegistrator.register({ url: 'http://localhost/' });
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => document.body.replaceChildren());
const { FlatwhiteHumidifierCard } = await import('../src/humidifier');
const { discover } = await import('../src/discover');
customElements.define('fw-humidifier-test', FlatwhiteHumidifierCard);
const id = 'humidifier.master_bedroom_master_bedroom_humidifier';
function setup(state = 'on', attributes = {}) {
  const calls: unknown[][] = [];
  const hass: Hass = {
    states: { [id]: { entity_id: id, state, attributes: { friendly_name: 'Master bedroom humidifier', current_humidity: 41, humidity: 50, min_humidity: 30, max_humidity: 80, supported_features: 1, available_modes: ['auto', 'sleep'], mode: 'auto', ...attributes } } },
    entities: { [id]: { device_id: 'humidifier' } }, devices: { humidifier: { area_id: 'master_bedroom' } },
    areas: { master_bedroom: { area_id: 'master_bedroom', name: 'Master bedroom' } },
    callService: async (...args) => { calls.push(args); },
  };
  const card = document.createElement('fw-humidifier-test') as FlatwhiteHumidifierCard;
  card.setConfig({ entity: id }); card.hass = hass; document.body.append(card);
  return { card, root: card.shadowRoot!, hass, calls };
}
test('discovers the humidifier and its bedroom; honours exclusions and hidden entities', () => {
  const { hass } = setup();
  expect(discover(hass).humidifier).toEqual({ entity: id });
  expect(discover(hass).placement?.humidifier).toBe('master_bedroom');
  expect(discover(hass).rooms?.[0].id).toBe('master_bedroom');
  expect(discover(hass, [id]).humidifier).toBeUndefined();
  expect(discover(hass, ['master_bedroom']).placement?.humidifier).toBeUndefined();
  hass.entities = { [id]: { hidden: true } };
  expect(discover(hass).humidifier).toBeUndefined();
});
test('power, target and mode call the humidifier services', async () => {
  const { root, calls } = setup();
  expect(root.querySelector('.reading')?.textContent).toBe('41%');
  root.querySelector('button')!.click(); await Promise.resolve();
  const range = root.querySelector('input')!;
  expect([range.min, range.max]).toEqual(['30', '80']);
  range.value = '55'; range.dispatchEvent(new Event('change')); await Promise.resolve();
  const mode = root.querySelector('select')!;
  mode.value = 'sleep'; mode.dispatchEvent(new Event('change')); await Promise.resolve();
  expect(calls).toEqual([
    ['humidifier', 'turn_off', { entity_id: id }],
    ['humidifier', 'set_humidity', { entity_id: id, humidity: 55 }],
    ['humidifier', 'set_mode', { entity_id: id, mode: 'sleep' }],
  ]);
});
test('off can turn on; unavailable and disconnected controls are disabled', async () => {
  const { card, root, calls, hass } = setup('off');
  root.querySelector('button')!.click(); await Promise.resolve();
  expect(calls[0]?.[1]).toBe('turn_on');
  hass.states[id].state = 'unavailable'; card.hass = hass;
  expect(root.querySelector('button')!.disabled).toBe(true);
  expect(root.querySelector('input')!.disabled).toBe(true);
  hass.states[id].state = 'on'; hass.connection = { connected: false }; card.hass = hass;
  expect(root.querySelector('select')!.disabled).toBe(true);
});
test('missing readings and modes do not invent values; updates keep nodes stable', () => {
  const { card, root, hass } = setup('on', { humidity: null, current_humidity: null, supported_features: 0 });
  expect(root.querySelector('.reading')?.textContent).toBe('—');
  expect((root.querySelector('input')!.parentElement!).hidden).toBe(true);
  expect((root.querySelector('select')!.parentElement!).hidden).toBe(true);
  const node = root.querySelector('h2'); card.hass = { ...hass };
  expect(root.querySelector('h2')).toBe(node);
});
test('service failure is visible and allows retry', async () => {
  const { card, root, hass } = setup();
  hass.callService = async () => { throw new Error('Device offline'); }; card.hass = hass;
  root.querySelector('button')!.click(); await Promise.resolve();
  expect(root.querySelector('.error')?.textContent).toContain('Device offline');
  expect(root.querySelector('button')!.disabled).toBe(false);
});
test('optional mist and tank states update while the humidifier is off', () => {
  const { card, root, hass } = setup('off', { current_humidity: null });
  const output = 'select.humidifier_mist_output';
  const temperature = 'select.humidifier_mist_temperature';
  const tank = 'binary_sensor.humidifier_water_tank_empty';
  card.setConfig({ entity: id, mist_output: output, mist_temperature: temperature, water_tank_empty: tank });
  for (const [entity_id, state] of [[output, 'Low'], [temperature, 'Warm'], [tank, 'off']]) hass.states[entity_id] = { entity_id, state, attributes: { options: ['Low', 'Medium', 'High', 'Warm', 'Cool'] } };
  card.hass = hass;
  expect(Array.from(root.querySelectorAll<HTMLSelectElement>('.details .mist select'), node => node.value)).toEqual(['Low', 'Warm']);
  expect(Array.from(root.querySelectorAll('.details .field > span'), label => label.textContent)).toEqual(['Mode', 'Output', 'Temperature']);
  expect(root.querySelector('.status')?.textContent).toBe('Off · Full');
  expect((root.querySelector('.reading') as HTMLElement).hidden).toBe(true);
  hass.states[output].state = 'High'; hass.states[tank].state = 'on'; card.hass = hass;
  expect(Array.from(root.querySelectorAll<HTMLSelectElement>('.details .mist select'), node => node.value)).toEqual(['High', 'Warm']);
  expect(root.querySelector('.status.empty')?.textContent).toBe('Off · Empty');
  for (const state of ['unknown', 'unavailable']) {
    hass.states[tank].state = state; card.hass = hass;
    expect(root.querySelector('.status')?.textContent).toBe('Off');
    expect(root.querySelector('.status.empty')).toBeNull();
  }
  hass.states[output].state = 'unknown'; hass.states[temperature].state = 'unavailable'; delete hass.states[tank]; card.hass = hass;
  expect(Array.from(root.querySelectorAll<HTMLSelectElement>('.details .mist select'), node => node.selectedOptions[0]?.textContent)).toEqual(['Unknown', 'Unavailable']);
  expect(root.querySelector('.status')?.textContent).toBe('Off');
  expect(root.querySelector('.empty')).toBeNull();
  hass.connection = { connected: false }; card.hass = hass;
  expect(Array.from(root.querySelectorAll<HTMLSelectElement>('.details .mist select'), node => node.disabled)).toEqual([true, true]);
  expect(root.querySelector('.status')?.textContent).toBe('Unavailable');
});
test('unconfigured state rows are hidden and entity domains are validated', () => {
  const { card, root } = setup('on', { supported_features: 0 });
  expect((root.querySelector('.details') as HTMLElement).hidden).toBe(true);
  expect(() => card.setConfig({ entity: id, mist_output: 'switch.mist' })).toThrow('select entity');
  expect(() => card.setConfig({ entity: id, water_tank_empty: 'select.tank' })).toThrow('binary_sensor entity');
});
test('discovers only matching, enabled entities on the selected device', () => {
  const { card, root, hass } = setup();
  const output = 'select.bedroom_mist_output', temperature = 'select.renamed_temperature', tank = 'binary_sensor.bedroom_water_tank_empty';
  hass.entities = {
    [id]: { device_id: 'bedroom' },
    [output]: { device_id: 'bedroom' },
    [temperature]: { device_id: 'bedroom', translation_key: 'mist_temperature' },
    [tank]: { device_id: 'bedroom' },
    'select.other_mist_output': { device_id: 'living_room' },
    'select.disabled_mist_output': { device_id: 'bedroom', disabled_by: 'user' },
  };
  for (const [entity_id, state] of [[output, 'Low'], [temperature, 'Warm'], [tank, 'on']]) hass.states[entity_id] = { entity_id, state, attributes: { options: ['Low', 'Medium', 'High', 'Warm', 'Cool'] } };
  card.hass = hass;
  expect(Array.from(root.querySelectorAll<HTMLSelectElement>('.details .mist select'), node => node.value)).toEqual(['Low', 'Warm']);
  hass.entities['select.duplicate_mist_output'] = { device_id: 'bedroom' }; card.hass = hass;
  expect((root.querySelector('.details > .mist') as HTMLElement).hidden).toBe(true);
  card.setConfig({ entity: id, mist_output: output, water_tank_empty: '' });
  expect((root.querySelector('.details > .mist') as HTMLElement).hidden).toBe(false);
  expect(root.querySelector('.status')?.textContent).toBe('On');
  card.setConfig({ entity: 'humidifier.other' });
  expect(Array.from(root.querySelectorAll<HTMLElement>('.details .mist'), row => row.hidden)).toEqual([true, true]);
});
test('full registry discovers renamed NOMA iQ entities and refreshes when registry metadata changes', async () => {
  const { card, root, hass } = setup();
  const rows = [
    { entity_id: id, device_id: 'bedroom' },
    ...[['select.output', 'vapour_setting'], ['select.temperature', 'mist_setting'], ['binary_sensor.tank', 'water_runout']].map(([entity_id, key]) => ({ entity_id, device_id: 'bedroom', platform: 'nomaiq', unique_id: `nomaiq_${key}_SERIAL` })),
  ];
  for (const [entity_id, state] of [['select.output', 'High'], ['select.temperature', 'Cool'], ['binary_sensor.tank', 'off']]) hass.states[entity_id] = { entity_id, state, attributes: { options: ['Low', 'Medium', 'High', 'Warm', 'Cool'] } };
  const requests: unknown[] = [];
  hass.callWS = async message => { requests.push(message); return rows; };
  card.hass = hass; await Promise.resolve();
  expect(Array.from(root.querySelectorAll<HTMLSelectElement>('.details .mist select'), node => node.value)).toEqual(['High', 'Cool']);
  card.hass = hass; await Promise.resolve();
  expect(requests).toEqual([{ type: 'config/entity_registry/list' }]);
  hass.entities = { [id]: { device_id: 'bedroom' } }; card.hass = hass; await Promise.resolve();
  expect(requests).toHaveLength(2);
});
test('registry lookup failure preserves explicit mappings and frontend discovery', async () => {
  const { card, root, hass } = setup();
  const output = 'select.bedroom_mist_output';
  hass.entities = { [id]: { device_id: 'bedroom' }, [output]: { device_id: 'bedroom' } };
  hass.states[output] = { entity_id: output, state: 'Medium', attributes: { options: ['Low', 'Medium', 'High', 'Warm', 'Cool'] } };
  hass.callWS = async () => { throw new Error('Registry unavailable'); };
  card.hass = hass; await Promise.resolve();
  expect(root.querySelector<HTMLSelectElement>('.details .mist select')?.value).toBe('Medium');
  card.setConfig({ entity: id, mist_output: output });
  expect(root.querySelector<HTMLSelectElement>('.details .mist select')?.value).toBe('Medium');
});


test('thermostat sensor supplies current humidity, including zero and unavailable states', () => {
  const { card, root, hass } = setup();
  const sensor = 'sensor.thermostat_humidity';
  hass.states[sensor] = { entity_id: sensor, state: '46.5', attributes: {} };
  card.hass = hass;
  expect(root.querySelector('.reading')?.textContent).toBe('46.5%');
  hass.states[id].state = 'unavailable'; card.hass = hass;
  expect(root.querySelector('.reading')?.textContent).toBe('46.5%');
  for (const state of ['0', 'unknown', 'unavailable', '', 'bad']) {
    hass.states[sensor].state = state; card.hass = hass;
    expect(root.querySelector('.reading')?.textContent).toBe(state === '0' ? '0%' : '—');
  }
  hass.states[sensor].state = '48'; hass.connection = { connected: false }; card.hass = hass;
  expect(root.querySelector('.reading')?.textContent).toBe('—');
});

test('mist dropdowns use select options and services, guard unavailable controls, and report errors', async () => {
  const { card, root, hass, calls } = setup('off');
  const output = 'select.mist_output', temperature = 'select.mist_temperature';
  card.setConfig({ entity: id, mist_output: output, mist_temperature: temperature });
  for (const entity_id of [output, temperature]) hass.states[entity_id] = { entity_id, state: 'low', attributes: { options: ['low', 'high'] } };
  card.hass = hass;
  const selects = root.querySelectorAll<HTMLSelectElement>('.details .mist select');
  expect(Array.from(selects[0].options, o => o.textContent)).toEqual(['Low', 'High']);
  for (const select of selects) {
    select.value = 'high'; select.dispatchEvent(new Event('change')); await Promise.resolve();
  }
  expect(calls).toEqual([
    ['select', 'select_option', { entity_id: output, option: 'high' }],
    ['select', 'select_option', { entity_id: temperature, option: 'high' }],
  ]);
  const invalid = document.createElement('option'); invalid.value = 'invalid'; selects[0].append(invalid);
  selects[0].value = 'invalid'; selects[0].dispatchEvent(new Event('change'));
  expect(calls).toHaveLength(2);
  hass.states[output].state = 'unknown'; card.hass = hass;
  expect(selects[0].selectedOptions[0]?.textContent).toBe('Unknown');
  hass.states[output].state = 'unavailable'; card.hass = hass;
  expect(selects[0].selectedOptions[0]?.textContent).toBe('Unavailable');
  selects[0].dispatchEvent(new Event('change')); expect(calls).toHaveLength(2);
  hass.states[output].state = 'low'; hass.callService = async () => { throw new Error('Mist offline'); }; card.hass = hass;
  selects[0].value = 'high'; selects[0].dispatchEvent(new Event('change')); await Promise.resolve();
  expect(root.querySelector('.error')?.textContent).toContain('Mist offline');
  expect(selects[0].disabled).toBe(false);
  hass.connection = { connected: false }; card.hass = hass;
  expect(selects[0].disabled).toBe(true);
});
