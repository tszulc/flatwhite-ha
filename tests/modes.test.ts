import { afterAll, afterEach, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import type { Hass } from '../src/types';
GlobalRegistrator.register({ url: 'http://localhost/' });
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => document.body.replaceChildren());
const { FlatwhiteModesCard } = await import('../src/modes');
const { discover } = await import('../src/discover');
const { FlatwhiteHomeCard } = await import('../src/home');
customElements.define('flatwhite-modes-card', FlatwhiteModesCard);
customElements.define('flatwhite-home-card', FlatwhiteHomeCard);
const entities = ['alfred_s_home_alone', 'vacation_mode', 'away_mode', 'guest_mode'].map(id => ({ entity: `input_boolean.${id}` }));
function setup() {
  const calls: unknown[][] = [];
  const hass: Hass = {
    states: Object.fromEntries(entities.map(({ entity }, i) => [entity, { entity_id: entity, state: i ? 'off' : 'on', attributes: { friendly_name: i ? entity.split('.')[1].replace(/_/g, ' ') : "Alfred's Home Alone" } }])),
    callService: async (...args) => { calls.push(args); },
  };
  const card = document.createElement('flatwhite-modes-card') as FlatwhiteModesCard;
  card.setConfig({ entities }); card.hass = hass; document.body.append(card);
  return { card, root: card.shadowRoot!, hass, calls };
}
test('discovers the four home modes, including renamed helpers, respecting exclusions and hidden entities', () => {
  const { hass } = setup();
  hass.states['input_boolean.pond_winter_mode'] = { entity_id: 'input_boolean.pond_winter_mode', state: 'on', attributes: {} };
  expect(discover(hass).modes?.entities).toEqual(entities);
  expect(discover(hass, [entities[0].entity]).modes?.entities).toEqual(entities.slice(1));
  hass.entities = { [entities[0].entity]: { hidden: true }, [entities[1].entity]: { disabled_by: 'user' } };
  expect(discover(hass).modes?.entities).toEqual(entities.slice(2));
  hass.states['input_boolean.custom_helper'] = { entity_id: 'input_boolean.custom_helper', state: 'on', attributes: { friendly_name: 'Guest Mode' } };
  expect(discover(hass).modes?.entities).toContainEqual({ entity: 'input_boolean.custom_helper' });
});
test('discovers Holiday Season by entity ID, labels and toggles it, respecting visibility', async () => {
  const { card, root, hass, calls } = setup();
  const entity = 'input_boolean.christmas_lighting_enabled';
  hass.states[entity] = { entity_id: entity, state: 'off', attributes: { friendly_name: 'Christmas lighting enabled' } };
  const modes = discover(hass).modes!;
  expect(modes.entities).toContainEqual({ entity, name: 'Holiday Season' });
  card.setConfig(modes); card.hass = hass;
  const toggle = root.querySelector<HTMLButtonElement>('[aria-label="Turn on Holiday Season"]')!;
  expect(root.querySelector('.control:last-child .name')?.textContent).toBe('Holiday Season');
  toggle.click(); await Promise.resolve();
  expect(calls).toEqual([['input_boolean', 'turn_on', { entity_id: entity }]]);
  hass.states[entity].state = 'on'; card.hass = hass;
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  toggle.click(); await Promise.resolve();
  expect(calls[1]).toEqual(['input_boolean', 'turn_off', { entity_id: entity }]);
  expect(discover(hass, [entity]).modes?.entities).not.toContainEqual({ entity, name: 'Holiday Season' });
  for (const registry of [{ hidden: true }, { disabled_by: 'user' }]) {
    hass.entities = { [entity]: registry };
    expect(discover(hass).modes?.entities).not.toContainEqual({ entity, name: 'Holiday Season' });
  }
});
test('independent toggles use explicit on/off commands and update in place', async () => {
  const { card, root, hass, calls } = setup();
  const buttons = root.querySelectorAll('button');
  expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
  buttons[0].click(); await Promise.resolve(); buttons[1].click(); await Promise.resolve();
  expect(calls).toEqual([
    ['input_boolean', 'turn_off', { entity_id: entities[0].entity }],
    ['input_boolean', 'turn_on', { entity_id: entities[1].entity }],
  ]);
  hass.states[entities[0].entity].state = 'off'; card.hass = hass;
  expect(root.querySelector('button')).toBe(buttons[0]);
  expect(buttons[0].getAttribute('aria-pressed')).toBe('false');
  card.setAttribute('appearance', 'dark'); expect(root.querySelector('article')?.classList.contains('dark')).toBe(true);
});
test('lists modes with live icons, active rows and an active count', () => {
  const { card, root, hass } = setup();
  const rows = root.querySelectorAll('.control');
  expect(rows.length).toBe(entities.length);
  expect(root.querySelector('.summary')?.textContent).toBe('1 active');
  expect(rows[0].classList.contains('on')).toBe(true);
  expect(rows[1].classList.contains('on')).toBe(false);
  expect(rows[0].querySelector('.mode-icon ha-icon')?.getAttribute('icon')).toBe('mdi:home-outline');
  hass.states[entities[1].entity].attributes.icon = 'mdi:airplane';
  hass.states[entities[1].entity].state = 'on'; card.hass = hass;
  expect(root.querySelector('.summary')?.textContent).toBe('2 active');
  expect(rows[1].classList.contains('on')).toBe(true);
  expect(rows[1].querySelector('.mode-icon ha-icon')?.getAttribute('icon')).toBe('mdi:airplane');
  hass.connection = { connected: false }; card.hass = hass;
  expect(root.querySelector('.summary')?.textContent).toBe('0 active');
  expect(rows[1].classList.contains('on')).toBe(false);
});
test('unknown, missing and disconnected modes cannot send commands', () => {
  const { card, root, hass, calls } = setup();
  for (const state of ['unknown', 'unavailable', '']) {
    hass.states[entities[0].entity].state = state; card.hass = hass;
    expect(root.querySelector('button')!.disabled).toBe(true);
  }
  delete hass.states[entities[0].entity]; card.hass = hass;
  expect(root.querySelector('.state')?.textContent).toBe('Unavailable');
  hass.connection = { connected: false }; card.hass = hass;
  root.querySelectorAll('button').forEach(b => { expect(b.disabled).toBe(true); b.click(); });
  expect(calls).toEqual([]);
});
test('busy controls block duplicate calls and display failures with retry', async () => {
  const { card, root, hass } = setup(); let reject!: (error: Error) => void; let calls = 0;
  hass.callService = () => { calls++; return new Promise((_, fail) => { reject = fail; }); }; card.hass = hass;
  const button = root.querySelector('button')!; button.click(); button.click();
  expect(calls).toBe(1); expect(button.disabled).toBe(true);
  reject(new Error('Offline')); await Promise.resolve();
  expect(root.querySelector('.error')?.textContent).toContain('Offline'); expect(button.disabled).toBe(false);
});
test('validates mappings and replaces rows when reconfigured', () => {
  const { card, root } = setup();
  expect(() => card.setConfig({ entities: [{ entity: 'switch.away_mode' }] })).toThrow();
  card.setConfig({ entities: [{ entity: 'input_boolean.custom', name: 'Custom Mode' }] });
  expect(root.querySelectorAll('button').length).toBe(1);
  expect(root.querySelector('.name')?.textContent).toBe('Custom Mode');
});

test('overview renders modes, keeps live controls and supports hiding through Customise', () => {
  const { hass } = setup();
  const home = document.createElement('flatwhite-home-card') as import('../src/home').FlatwhiteHomeCard;
  home.setConfig({ discover: false, modes: { entities } }); home.hass = hass; document.body.append(home);
  const modes = home.shadowRoot!.querySelector('flatwhite-modes-card')!;
  expect(modes?.getAttribute('data-card')).toBe('modes');
  expect(modes.shadowRoot!.querySelectorAll('button').length).toBe(4);
  hass.states[entities[0].entity].state = 'off'; home.hass = hass;
  expect(home.shadowRoot!.querySelector('flatwhite-modes-card')).toBe(modes);
  expect(modes.shadowRoot!.querySelector('button')!.getAttribute('aria-pressed')).toBe('false');
  home.setConfig({ discover: false, modes: { entities }, customise: { overview: { hidden: ['modes'] } } });
  expect(home.shadowRoot!.querySelector('flatwhite-modes-card')).toBeNull();
  home.setConfig({ discover: false, modes: { entities: [] } });
  expect(home.shadowRoot!.querySelector('flatwhite-modes-card')).toBeNull();
});
