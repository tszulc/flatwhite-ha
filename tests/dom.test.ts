import { afterAll, afterEach, describe, expect, setSystemTime, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

// A minimal DOM for this file only; src modules are imported after it exists.
GlobalRegistrator.register({ url: 'http://localhost/' });
afterAll(() => GlobalRegistrator.unregister());
// Cards clear their timers when they leave the page.
afterEach(() => document.body.replaceChildren());
const { setAttr, setChildren, setStyleProp, setText } = await import('../src/types');

/** The node additions, removals and text changes `act` causes under `root`. */
function domChanges(root: Node, act: () => void) {
  const mo = new MutationObserver(() => {});
  mo.observe(root, { childList: true, subtree: true, characterData: true });
  act();
  const records = mo.takeRecords();
  mo.disconnect();
  return records.length;
}

describe('setText', () => {
  test('writes when the text differs', () => {
    const p = document.createElement('p');
    setText(p, 'a');
    expect(p.textContent).toBe('a');
    setText(p, 'b');
    expect(p.textContent).toBe('b');
  });
  test('leaves the DOM untouched when the text is the same', () => {
    const p = document.createElement('p');
    p.textContent = 'same';
    const node = p.firstChild;
    expect(domChanges(p, () => setText(p, 'same'))).toBe(0);
    expect(p.firstChild).toBe(node);
  });
});

describe('setChildren', () => {
  test('builds on first use and again only when the key changes', () => {
    const ul = document.createElement('ul');
    let builds = 0;
    const build = (n: number) => () => { builds++; return Array.from({ length: n }, () => document.createElement('li')); };
    setChildren(ul, '2', build(2));
    expect(ul.children.length).toBe(2);
    const first = ul.firstChild;
    expect(domChanges(ul, () => setChildren(ul, '2', build(2)))).toBe(0);
    expect(ul.firstChild).toBe(first);
    expect(builds).toBe(1);
    setChildren(ul, '3', build(3));
    expect(ul.children.length).toBe(3);
    expect(builds).toBe(2);
  });
  test('keys are per parent', () => {
    const a = document.createElement('div'), b = document.createElement('div');
    setChildren(a, 'k', () => [document.createElement('i')]);
    setChildren(b, 'k', () => [document.createElement('b')]);
    expect(b.firstElementChild?.tagName).toBe('B');
  });
  test('accepts strings', () => {
    const d = document.createElement('div');
    setChildren(d, 'x', () => ['hello ', document.createElement('b')]);
    expect(d.textContent).toBe('hello ');
    expect(d.childNodes.length).toBe(2);
  });
  test('setText on the same parent forgets the key, so the next setChildren rebuilds', () => {
    const d = document.createElement('div');
    setChildren(d, 'k', () => [document.createElement('b')]);
    setText(d, 'plain');
    setChildren(d, 'k', () => [document.createElement('b')]);
    expect(d.firstElementChild?.tagName).toBe('B');
  });
});

describe('setAttr / setStyleProp', () => {
  test('write only when different', () => {
    const d = document.createElement('div');
    const mo = new MutationObserver(() => {});
    mo.observe(d, { attributes: true });
    setAttr(d, 'aria-label', 'x');
    setAttr(d, 'aria-label', 'x');
    setStyleProp(d, '--h', '10%');
    setStyleProp(d, '--h', '10%');
    expect(mo.takeRecords().length).toBe(2);
    mo.disconnect();
    expect(d.getAttribute('aria-label')).toBe('x');
    expect(d.style.getPropertyValue('--h')).toBe('10%');
  });
});

/** Lets pending fetches (resolved promises) and the renders after them run. */
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); };
/** A copy of `hass` as Home Assistant sends one: a new object with the same states. */
const again = <T extends object>(hass: T): T => ({ ...hass, states: { ...(hass as any).states } });
/** The very same nodes, in order (toEqual would walk the whole DOM). */
const same = (now: ArrayLike<Node>, before: Node[]) => now.length === before.length && before.every((b, i) => now[i] === b);
const tags = new Map<CustomElementConstructor, string>();
/** Defines a card class once, under `tag` or a test tag. */
function define(cls: CustomElementConstructor, tag = `fw-test-${tags.size + 1}`) {
  if (!tags.has(cls)) { tags.set(cls, tag); customElements.define(tag, cls); }
  return tags.get(cls)!;
}
/** A new card of `cls`. */
function mount<T extends HTMLElement>(cls: CustomElementConstructor): T { return document.createElement(define(cls)) as T; }

describe('Electricity card: an identical update changes no DOM node', async () => {
  const { FlatwhiteEnergyCard } = await import('../src/energy');
  const HOUR = 3600000;
  /** Long-term statistics: every hour has a reading, so every day and week has data. */
  const stats = (msg: any) => {
    const from = Date.parse(msg.start_time), to = Math.min(Date.parse(msg.end_time), Date.now());
    const step = msg.period === 'hour' ? HOUR : 24 * HOUR;
    const pts = [];
    for (let t = from; t < to; t += step) { const h = new Date(t).getHours(); pts.push({ start: t, change: msg.period === 'hour' ? 0.2 + (h % 5) * 0.1 + ((t / HOUR) % 7) * 0.01 : 12 + ((t / step) % 4) }); }
    return { [msg.statistic_ids[0]]: pts };
  };
  const makeHass = (watts = '850') => ({
    states: { 'sensor.power': { entity_id: 'sensor.power', state: watts, attributes: { unit_of_measurement: 'W' } } },
    locale: { language: 'en-IE' }, config: { currency: 'EUR' },
    callService: async () => undefined,
    callWS: async (msg: any) => stats(msg),
  });
  const setup = async () => {
    const card = mount<any>(FlatwhiteEnergyCard);
    card.setConfig({ statistic: 'sensor.energy', cost: 'sensor.cost', power: 'sensor.power' });
    document.body.append(card);
    const hass = makeHass();
    card.hass = hass;
    await settle();
    return { card, hass, root: card.shadowRoot as ShadowRoot };
  };
  const click = (root: ShadowRoot, sel: string) => (root.querySelector(sel) as HTMLElement).click();

  test('day view', async () => {
    const { card, hass, root } = await setup();
    expect(root.querySelectorAll('.hour').length).toBe(24);
    expect(domChanges(root, () => { card.hass = again(hass); })).toBe(0);
  });
  test('week and month views, and an earlier day', async () => {
    const { card, hass, root } = await setup();
    for (const sel of ['[data-view=week]', '[data-view=month]', '[data-view=day]']) {
      click(root, sel);
      await settle();
      expect(domChanges(root, () => { card.hass = again(hass); })).toBe(0);
    }
    click(root, '.prev');
    await settle();
    expect(domChanges(root, () => { card.hass = again(hass); })).toBe(0);
  });
  test('with a bar selected', async () => {
    const { card, hass, root } = await setup();
    click(root, '.hour:nth-child(10)');
    expect(root.querySelector('.readout-value')?.textContent).toContain('09:00');
    expect(domChanges(root, () => { card.hass = again(hass); })).toBe(0);
  });
  test('the graph updates in place: paging keeps the same bar elements', async () => {
    const { card, root } = await setup();
    const bars = Array.from(root.querySelectorAll('.hour'));
    click(root, '.prev');
    await settle();
    expect(same(root.querySelectorAll('.hour'), bars)).toBe(true);
    click(root, '[data-view=week]');
    await settle();
    const days = Array.from(root.querySelectorAll('.range-day'));
    expect(days.length).toBe(7);
    click(root, '.prev');
    await settle();
    expect(same(root.querySelectorAll('.range-day'), days)).toBe(true);
  });
  test('a new power reading changes only the live reading', async () => {
    const { card, root } = await setup();
    const live = root.querySelector('.live-value')!;
    const mo = new MutationObserver(() => {});
    mo.observe(root, { childList: true, subtree: true, characterData: true });
    card.hass = makeHass('1200');
    const targets = new Set(mo.takeRecords().map(r => r.target));
    mo.disconnect();
    expect(live.textContent).toBe('1.2 kW now');
    expect(targets.size === 1 && targets.has(live)).toBe(true);
  });
});

describe('Weather card: an identical update changes no DOM node', async () => {
  const { FlatwhiteWeatherCard, weatherLook } = await import('../src/weather');
  const HOUR = 3600000, now = Date.now();
  const hourly = Array.from({ length: 12 }, (_, i) => ({ datetime: new Date(now + i * HOUR).toISOString(), condition: i % 3 ? 'rainy' : 'cloudy', temperature: 8 + i % 4, precipitation: i % 2 ? 0.4 : 0 }));
  const daily = Array.from({ length: 7 }, (_, i) => ({ datetime: new Date(now + i * 24 * HOUR).toISOString(), condition: 'partlycloudy', temperature: 10 + i, templow: 3 + i % 3, precipitation: i }));
  const makeHass = (temperature = 9.4) => ({
    states: { 'weather.home': { entity_id: 'weather.home', state: 'rainy', last_changed: '2026-12-03T10:00:00Z', attributes: { temperature, temperature_unit: '°C', humidity: 81, wind_speed: 14, wind_bearing: 200, uv_index: 1 } } },
    locale: { language: 'en-IE' }, callService: async () => undefined,
    callWS: async (msg: any) => ({ response: { 'weather.home': { forecast: msg.service_data.type === 'daily' ? daily : hourly } } }),
  });
  const setup = async () => {
    const card = mount<any>(FlatwhiteWeatherCard);
    card.setConfig({ entity: 'weather.home' });
    document.body.append(card);
    const hass = makeHass();
    card.hass = hass;
    await settle();
    return { card, hass, root: card.shadowRoot as ShadowRoot };
  };

  test('keeps forecasts during an outage and retries only the failed period', async () => {
    const { card, hass } = await setup();
    const calls: string[] = [];
    hass.states['weather.home'].last_changed = 'refresh';
    card.hass = { ...hass, callWS: async (msg: any) => {
      calls.push(msg.service_data.type);
      if (msg.service_data.type === 'daily') throw Error('offline');
      return hass.callWS(msg);
    }};
    await settle();
    expect(card.daily).toEqual(daily);
    try {
      setSystemTime(new Date(Date.now() + 6 * 60000));
      card.hass = card.hass;
      await settle();
      expect(calls).toEqual(['daily','hourly','daily']);
    } finally { setSystemTime(); }
  });

  test('late forecasts from a previous provider cannot replace the new ones', async () => {
    const { card, hass } = await setup();
    const old = Promise.withResolvers<any>();
    hass.states['weather.home'].last_changed = 'old';
    card.hass = { ...hass, callWS: () => old.promise };
    card.setConfig({entity: 'weather.new'});
    expect(card.daily).toEqual([]);
    card.hass = { ...hass, states: { 'weather.new': hass.states['weather.home'] },
      callWS: async () => ({response: {'weather.new': {forecast: daily}}}) };
    await settle();
    old.resolve({response: {'weather.home': {forecast: []}}});
    await settle();
    expect(card.daily).toEqual(daily);
  });

  test('an overnight outage rolls the cached range forward and never labels tomorrow Today', async () => {
    const { card, hass, root } = await setup();
    try {
      setSystemTime(new Date(2026, 6, 1, 23, 55));
      card.daily = [1, 2, 4].map(day => ({datetime:new Date(2026, 6, day, 12).toISOString(), temperature:day, templow:0}));
      const offline = { ...hass, callWS: async () => { throw Error('offline'); } };
      card.hass = offline;
      expect(root.querySelector('.range')?.textContent).toContain('H 1°');
      setSystemTime(new Date(2026, 6, 2, 0, 10));
      hass.states['weather.home'].last_changed = 'overnight';
      card.hass = offline;
      await settle();
      expect(root.querySelector('.range')?.textContent).toContain('H 2°');
      expect(root.querySelector('.dname')?.textContent).toBe('Today');
      setSystemTime(new Date(2026, 6, 3, 12));
      card.hass = offline;
      await settle();
      expect(root.querySelector('.range')?.textContent).toBe('');
      expect(root.querySelector('.dname')?.textContent).not.toBe('Today');
      expect(root.querySelector('.day .dot')).toBeNull();
    } finally { setSystemTime(); }
  });

  test('with forecasts', async () => {
    const { card, hass, root } = await setup();
    expect(root.querySelectorAll('.day').length).toBe(6);
    expect(root.querySelectorAll('.hour').length).toBe(10);
    expect(domChanges(root, () => { card.hass = again(hass); })).toBe(0);
  });
  test('uses the sun state now and the upcoming solar events for forecast hours', () => {
    try {
      setSystemTime(new Date('2026-12-10T15:00:00Z'));
      const sun = { entity_id: 'sun.sun', state: 'above_horizon', attributes: { next_rising: '2026-12-11T12:45:00Z', next_setting: '2026-12-10T21:45:00Z' } };
      for (const [time, night] of [
        ['2026-12-10T21:44:59Z', false], ['2026-12-10T21:45:00Z', true],
        ['2026-12-11T01:00:00Z', true], ['2026-12-11T12:44:59Z', true], ['2026-12-11T12:45:00Z', false],
        ['2026-12-10T16:45:00-05:00', true],
      ] as const) {
        expect(weatherLook('partlycloudy', new Date(time), sun).glyph).toBe(night ? 'mdi:weather-night-partly-cloudy' : 'mdi:weather-partly-cloudy');
      }
      const overnight = { ...sun, state: 'below_horizon', attributes: { ...sun.attributes, next_setting: '2026-12-11T21:45:00Z' } };
      expect(weatherLook('sunny', undefined, overnight).glyph).toBe('mdi:weather-night');
      expect(weatherLook('sunny', new Date('2026-12-11T12:44:59Z'), overnight).glyph).toBe('mdi:weather-night');
      expect(weatherLook('sunny', new Date('2026-12-11T12:45:00Z'), overnight).glyph).toBe('mdi:weather-sunny');
      expect(weatherLook('sunny', new Date('2026-12-11T21:45:00Z'), overnight).glyph).toBe('mdi:weather-night');
      setSystemTime(new Date('2026-06-21T23:00:00Z'));
      const summer = { ...sun, attributes: { next_rising: '2026-06-22T09:45:00Z', next_setting: '2026-06-22T01:15:00Z' } };
      expect(weatherLook('sunny', undefined, summer).glyph).toBe('mdi:weather-sunny');
      expect(weatherLook('sunny', new Date('2026-06-22T01:14:59Z'), summer).glyph).toBe('mdi:weather-sunny');
      expect(weatherLook('sunny', new Date('2026-06-22T01:15:00Z'), summer).glyph).toBe('mdi:weather-night');
      expect(weatherLook('clear-night', undefined, summer).glyph).toBe('mdi:weather-night');
      expect(weatherLook('sunny', undefined, { ...summer, attributes: {} }).glyph).toBe('mdi:weather-sunny');
      const missingSun = { ...summer, state: 'unavailable', attributes: {} };
      expect(weatherLook('sunny', new Date(2026, 5, 21, 12), missingSun).glyph).toBe('mdi:weather-sunny');
    } finally { setSystemTime(); }
  });
  test('sun changes update current and hourly icons without refetching forecasts', async () => {
    const { card, hass, root } = await setup();
    let requests = 0;
    const sun = { entity_id: 'sun.sun', state: 'above_horizon', attributes: { next_rising: new Date(now + 18 * HOUR).toISOString(), next_setting: new Date(now + HOUR).toISOString() } };
    const forecasts = [0.5, 1.5].map(hours => ({ datetime: new Date(now + hours * HOUR).toISOString(), condition: 'partlycloudy', temperature: 4 }));
    const solarHass = { ...hass, states: { ...hass.states, 'sun.sun': sun, 'weather.home': { ...hass.states['weather.home'], state: 'partlycloudy', last_changed: 'solar' } }, callWS: async (message: any) => { requests++; return { response: { 'weather.home': { forecast: message.service_data.type === 'hourly' ? forecasts : daily } } }; } };
    card.hass = solarHass; await settle();
    expect(root.querySelector('.glyph ha-icon')?.getAttribute('icon')).toBe('mdi:weather-partly-cloudy');
    expect(Array.from(root.querySelectorAll('.hglyph ha-icon'), icon => icon.getAttribute('icon'))).toEqual(['mdi:weather-partly-cloudy', 'mdi:weather-night-partly-cloudy']);
    expect(domChanges(root, () => { card.hass = again(solarHass); })).toBe(0);
    sun.state = 'below_horizon'; sun.attributes.next_setting = new Date(now + 25 * HOUR).toISOString();
    card.hass = again(solarHass); await settle();
    expect(root.querySelector('.glyph ha-icon')?.getAttribute('icon')).toBe('mdi:weather-night-partly-cloudy');
    expect(Array.from(root.querySelectorAll('.hglyph ha-icon'), icon => icon.getAttribute('icon'))).toEqual(['mdi:weather-night-partly-cloudy', 'mdi:weather-night-partly-cloudy']);
    expect(root.querySelector('.dglyph ha-icon')?.getAttribute('icon')).toBe('mdi:weather-partly-cloudy');
    expect(requests).toBe(2);
  });
  test('shows forecast probability when amounts are missing, and updates hourly percentages', async () => {
    const { card, hass, root } = await setup();
    const forecasts = [
      { datetime: new Date(now).toISOString(), temperature: 4, precipitation_probability: 60 },
      { datetime: new Date(now + HOUR).toISOString(), temperature: 4, precipitation: 3, precipitation_probability: 80 },
      { datetime: new Date(now + 2 * HOUR).toISOString(), temperature: 4, precipitation: 0, precipitation_probability: 30 },
      { datetime: new Date(now + 3 * HOUR).toISOString(), temperature: 4, precipitation_probability: 0 },
    ];
    card.hass = { ...hass, states: { 'weather.home': { ...hass.states['weather.home'], last_changed: 'new' } }, callWS: async () => ({ response: { 'weather.home': { forecast: forecasts } } }) };
    await settle();
    expect(Array.from(root.querySelectorAll('.drain'), e => e.textContent)).toEqual(['60%', '3 mm', '', '']);
    expect(Array.from(root.querySelectorAll('.rain'), e => e.textContent)).toEqual(['60%', '3.0', '', '']);
    expect(root.querySelector('.drain')?.getAttribute('title')).toBe('Chance of precipitation');
    forecasts[0].precipitation_probability = 40;
    card.hass = { ...card.hass, states: { 'weather.home': { ...hass.states['weather.home'], last_changed: 'newer' } } };
    await settle();
    expect(root.querySelector('.rain')?.textContent).toBe('40%');
  });
  test('a new temperature updates the reading, feels like and dot without replacing forecasts', async () => {
    const { card, root } = await setup();
    const rows = Array.from(root.querySelectorAll('.day, .hour'));
    card.hass = makeHass(12.2);
    expect(root.querySelector('.temp')?.textContent).toBe('12°');
    expect(root.querySelector('.fact')?.textContent).toBe('Feels like 12°C');
    expect(same(root.querySelectorAll('.day, .hour'), rows)).toBe(true);
  });
  test('uses only a related UV sensor and follows its state changes', async () => {
    const { card, hass, root } = await setup();
    const attributes = { ...hass.states['weather.home'].attributes, uv_index: undefined };
    const uvHass = { ...hass, states: { ...hass.states, 'weather.home': { ...hass.states['weather.home'], attributes }, 'sensor.london_uv_index': { entity_id: 'sensor.london_uv_index', state: '1', attributes: {} } }, entities: { 'weather.home': { device_id: 'london' }, 'sensor.london_uv_index': { device_id: 'london', translation_key: 'uv_index' } } };
    const uvText = () => root.querySelector('[title="UV index"]')?.textContent;
    card.hass = uvHass;
    expect(uvText()).toBe('UV 1');
    expect(domChanges(root, () => { card.hass = again(uvHass); })).toBe(0);
    uvHass.states['sensor.london_uv_index'].state = '0'; card.hass = again(uvHass);
    expect(uvText()).toBe('UV 0');
    for (const state of ['unknown', 'unavailable', '']) {
      uvHass.states['sensor.london_uv_index'].state = state; card.hass = again(uvHass);
      expect(uvText()).toBeUndefined();
    }
    uvHass.states['sensor.london_uv_index'].state = '5';
    uvHass.entities['sensor.london_uv_index'].device_id = 'another-station'; card.hass = again(uvHass);
    expect(uvText()).toBeUndefined();
    card.hass = { ...uvHass, states: { ...uvHass.states, 'weather.home': hass.states['weather.home'] } };
    expect(uvText()).toBe('UV 1');
  });
  test('feels like is the first pill and uses apparent temperature, wind chill, humidex, then actual temperature', async () => {
    const { card, hass, root } = await setup();
    const live: any = { ...hass, states: { ...hass.states,
      'sensor.london_wind_chill': { entity_id: 'sensor.london_wind_chill', state: '-4.4', attributes: { unit_of_measurement: '°C' } },
      'sensor.london_humidex': { entity_id: 'sensor.london_humidex', state: 'unknown', attributes: { unit_of_measurement: '°C' } },
    }, entities: { 'weather.home': { device_id: 'london' }, 'sensor.london_wind_chill': { device_id: 'london', translation_key: 'wind_chill' }, 'sensor.london_humidex': { device_id: 'london', translation_key: 'humidex' } } };
    const first = () => root.querySelector('.fact')?.textContent;
    card.hass = live;
    expect(first()).toBe('Feels like -4°C');
    expect(domChanges(root, () => { card.hass = again(live); })).toBe(0);
    live.states['sensor.london_wind_chill'].state = 'unknown'; live.states['sensor.london_humidex'].state = '36';
    card.hass = again(live); expect(first()).toBe('Feels like 36°C');
    live.states['sensor.london_humidex'].state = 'unavailable';
    card.hass = again(live); expect(first()).toBe('Feels like 9°C');
    live.states['weather.home'] = { ...hass.states['weather.home'], attributes: { ...hass.states['weather.home'].attributes, apparent_temperature: 0 } };
    card.hass = again(live); expect(first()).toBe('Feels like 0°C');
    live.states['weather.home'].attributes = { ...hass.states['weather.home'].attributes, temperature: 32, temperature_unit: '°F' };
    live.states['sensor.london_wind_chill'].state = '-10';
    card.hass = again(live); expect(first()).toBe('Feels like 14°F');
    live.entities['sensor.london_wind_chill'].device_id = 'another-station';
    card.hass = again(live); expect(first()).toBe('Feels like 32°F');
    live.states['weather.home'].attributes.temperature = null;
    card.hass = again(live); expect(root.querySelector('[title="Feels like"]')).toBeNull();
  });

  const withAlerts = (hass: any, callWS: any) => ({ ...hass, callWS, entities: {
    'weather.home': { device_id: 'london', platform: 'environment_canada', config_entry_id: 'london-entry' },
    ...Object.fromEntries(['warnings', 'watches', 'advisories', 'endings'].map(key => [`sensor.london_${key}`, { device_id: 'london', platform: 'environment_canada', translation_key: key }])),
  }, states: { ...hass.states,
    'sensor.london_warnings': { entity_id: 'sensor.london_warnings', state: '1', attributes: { alert_1: 'Freezing rain warning', alert_time_1: '2026-12-10T15:00:00Z' } },
    'sensor.london_watches': { entity_id: 'sensor.london_watches', state: '1', attributes: { alert_1: 'Winter storm watch' } },
    'sensor.london_advisories': { entity_id: 'sensor.london_advisories', state: '1', attributes: { alert_1: 'Weather advisory' } },
    'sensor.london_endings': { entity_id: 'sensor.london_endings', state: '1', attributes: { alert_1: 'Ended warning' } },
  } });

  test('alert summary shows related active alerts, expands details on demand, and clears without stale warnings', async () => {
    const { card, hass, root } = await setup();
    const calls: any[] = [];
    const live = withAlerts(hass, async (message: any) => {
      calls.push(message);
      return { response: { warnings: [{ title: 'Freezing rain warning', text: '<img src=x onerror=alert(1)> Ice possible overnight.', url: 'https://weather.gc.ca/warnings/example', area: 'London' }], watches: [{ title: 'Winter storm watch', url: 'javascript:alert(1)' }], advisories: [] } };
    });
    card.hass = live;
    const panel = root.querySelector<HTMLDetailsElement>('.alerts')!;
    expect(panel.hidden).toBe(false);
    expect(root.querySelector('.alert-heading')?.textContent).toBe('Freezing rain warning');
    expect(root.querySelector('.alert-counts')?.textContent).toBe('1 warning · 1 watch · 1 advisory');
    expect(calls.length).toBe(0);
    panel.open = true; panel.dispatchEvent(new Event('toggle')); await settle();
    expect(calls.length).toBe(1);
    expect(calls[0]).toMatchObject({ domain: 'environment_canada', service: 'get_alerts', service_data: { config_entry_id: 'london-entry' }, return_response: true });
    expect(root.querySelectorAll('.alert-item').length).toBe(3);
    expect(root.querySelector('.alert-message')?.textContent).toContain('<img src=x');
    expect(root.querySelector('.alert-message img')).toBeNull();
    expect(root.querySelectorAll('.alert-source').length).toBe(1);
    expect(root.querySelector('.alert-source')?.getAttribute('href')).toBe('https://weather.gc.ca/warnings/example');
    expect(domChanges(root, () => { card.hass = again(live); })).toBe(0);
    expect(panel.open).toBe(true);
    panel.open = false; panel.open = true; panel.dispatchEvent(new Event('toggle')); await settle();
    expect(calls.length).toBe(1);
    for (const key of ['warnings', 'watches', 'advisories']) live.states[`sensor.london_${key}`].state = '0';
    card.hass = again(live);
    expect(panel.hidden).toBe(true); expect(panel.open).toBe(false);
  });

  test('alert detail failures preserve sensor titles and support retry', async () => {
    const { card, hass, root } = await setup();
    let requests = 0;
    card.hass = withAlerts(hass, async () => { if (++requests === 1) throw new Error('Offline'); return { response: { warnings: [{ title: 'Freezing rain warning', text: 'Details recovered.' }] } }; });
    const panel = root.querySelector<HTMLDetailsElement>('.alerts')!;
    panel.open = true; panel.dispatchEvent(new Event('toggle')); await settle();
    expect(root.querySelector('.alert-heading')?.textContent).toBe('Freezing rain warning');
    expect(root.querySelector('.alert-error')?.textContent).toContain('unavailable');
    root.querySelector<HTMLButtonElement>('.alert-retry')!.click(); await settle();
    expect(root.querySelector('.alert-message')?.textContent).toBe('Details recovered.');
    expect(root.querySelector('.alert-error')).toBeNull();
  });

  test('unrelated, unavailable, disabled, and ended alerts do not produce active warnings', async () => {
    const { card, hass, root } = await setup();
    const live: any = withAlerts(hass, async () => { throw new Error('No request expected'); });
    const panel = root.querySelector<HTMLDetailsElement>('.alerts')!;
    for (const key of ['watches', 'advisories']) live.states[`sensor.london_${key}`].state = '0';
    live.entities['sensor.london_warnings'].device_id = 'another-station';
    card.hass = live; expect(panel.hidden).toBe(true);
    live.entities['sensor.london_warnings'].device_id = 'london';
    for (const state of ['unknown', 'unavailable', '0', '-1', '1.5']) {
      live.states['sensor.london_warnings'].state = state;
      card.hass = again(live); expect(panel.hidden).toBe(true);
    }
    live.states['sensor.london_warnings'].state = '1'; live.entities['sensor.london_warnings'].disabled_by = 'user';
    card.hass = again(live); expect(panel.hidden).toBe(true);
    live.entities['sensor.london_warnings'].disabled_by = null; live.states['sensor.london_warnings'].attributes = {};
    card.hass = again(live); expect(root.querySelector('.alert-heading')?.textContent).toBe('1 warning');
    live.states['sensor.london_warnings'].state = '0';
    live.entities['sensor.london_statements'] = { device_id: 'london', translation_key: 'statements' };
    live.states['sensor.london_statements'] = { entity_id: 'sensor.london_statements', state: '1', attributes: { alert_1: 'Special weather statement' } };
    card.hass = again(live); expect(root.querySelector('.alert-heading')?.textContent).toBe('Special weather statement');
  });

  test('registry lookup targets the selected integration and late responses cannot restore changed or cleared alerts', async () => {
    const { card, hass, root } = await setup();
    const pending: ((value: any) => void)[] = [];
    const calls: any[] = [];
    const live = withAlerts(hass, async (message: any) => {
      calls.push(message);
      if (message.type === 'config/entity_registry/get') return { config_entry_id: 'registry-london-entry', platform: 'environment_canada' };
      return new Promise(resolve => pending.push(resolve));
    });
    delete live.entities['weather.home'].config_entry_id;
    card.hass = live;
    const panel = root.querySelector<HTMLDetailsElement>('.alerts')!;
    panel.open = true; panel.dispatchEvent(new Event('toggle')); await settle();
    expect(calls[0]).toMatchObject({ type: 'config/entity_registry/get', entity_id: 'weather.home' });
    expect(calls[1].service_data.config_entry_id).toBe('registry-london-entry');
    live.states['sensor.london_warnings'].attributes.alert_1 = 'New warning';
    card.hass = again(live); await settle();
    pending[1]({ response: { warnings: [{ title: 'New warning', text: 'Current details.' }] } }); await settle();
    pending[0]({ response: { warnings: [{ title: 'Freezing rain warning', text: 'Stale details.' }] } }); await settle();
    expect(root.querySelector('.alert-heading')?.textContent).toBe('New warning');
    expect(root.querySelector('.alert-message')?.textContent).toBe('Current details.');
    live.states['sensor.london_warnings'].attributes.alert_1 = 'Cleared warning';
    card.hass = again(live); await settle();
    for (const key of ['warnings', 'watches', 'advisories']) live.states[`sensor.london_${key}`].state = '0';
    card.hass = again(live);
    pending[2]({ response: { warnings: [{ title: 'Cleared warning', text: 'Late details.' }] } }); await settle();
    expect(panel.hidden).toBe(true); expect(root.querySelector('.alert-message')).toBeNull();
    card.setConfig({ entity: 'weather.missing' });
    expect(panel.hidden).toBe(true); expect(panel.open).toBe(false);
  });
});

describe('Home card: an identical update changes no DOM node', async () => {
  const { FlatwhiteHomeCard } = await import('../src/home');
  const { FlatwhiteWeatherCard } = await import('../src/weather');
  // The home card creates its sub-cards with `new`, so they need a definition.
  define(FlatwhiteWeatherCard);
  const ent = (entity_id: string, state: string, attributes: Record<string, unknown> = {}) => ({ entity_id, state, attributes });
  const makeHass = (kitchen = 'on') => ({
    states: Object.fromEntries([
      ent('light.kitchen', kitchen, { brightness: 128, supported_color_modes: ['brightness'] }),
      ent('light.sofa', 'off', { supported_color_modes: ['onoff'] }),
      ent('media_player.living', 'playing', { media_title: 'Song', media_artist: 'Band', volume_level: 0.3, supported_features: 16 | 32 | 1 | 4 }),
      ent('weather.home', 'rainy', { temperature: 9, temperature_unit: '°C' }),
    ].map(e => [e.entity_id, e])),
    user: { name: 'Sam Tester', is_admin: false }, locale: { language: 'en-IE' }, themes: { darkMode: false }, connection: { connected: true },
    callService: async () => undefined, callWS: async () => ({}),
  });
  const config = {
    discover: false, weather: 'weather.home',
    rooms: [{ id: 'kitchen', name: 'Kitchen', icon: 'mdi:silverware' }, { id: 'living', name: 'Living room', icon: 'mdi:sofa' }],
    lights: [{ entity: 'light.kitchen', name: 'Kitchen', room: 'kitchen' }, { entity: 'light.sofa', name: 'Sofa', room: 'living' }],
    media: [{ entity: 'media_player.living', name: 'Living', room: 'living' }],
  };
  const setup = async () => {
    const card = mount<any>(FlatwhiteHomeCard);
    card.setConfig(config);
    document.body.append(card);
    const hass = makeHass();
    card.hass = hass;
    await settle();
    return { card, hass, root: card.shadowRoot as ShadowRoot };
  };

  test('compact weather uses the main weather condition icon and tint in every room', async () => {
    const { card, hass, root } = await setup();
    const { weatherLook } = await import('../src/weather');
    const mdi = await import('@mdi/js');
    for (const [condition, day, night, tint] of [
      ['sunny', 'weather-sunny', 'weather-night', '#ffb340'],
      ['clear-night', 'weather-night', 'weather-night', '#b7c4ff'],
      ['partlycloudy', 'weather-partly-cloudy', 'weather-night-partly-cloudy', '#ffb340'],
      ['cloudy', 'weather-cloudy', 'weather-cloudy', '#9aa7b9'],
      ['fog', 'weather-fog', 'weather-fog', '#9aa7b9'],
      ['rainy', 'weather-rainy', 'weather-rainy', '#3d9bff'],
      ['pouring', 'weather-pouring', 'weather-pouring', '#2f7fe0'],
      ['lightning', 'weather-lightning', 'weather-lightning', '#ffcc00'],
      ['lightning-rainy', 'weather-lightning-rainy', 'weather-lightning-rainy', '#ffcc00'],
      ['snowy', 'weather-snowy', 'weather-snowy', '#9fd4ff'],
      ['snowy-rainy', 'weather-snowy-rainy', 'weather-snowy-rainy', '#9fd4ff'],
      ['hail', 'weather-hail', 'weather-hail', '#9fd4ff'],
      ['windy', 'weather-windy', 'weather-windy', '#7fd1c7'],
      ['windy-variant', 'weather-windy-variant', 'weather-windy-variant', '#7fd1c7'],
      ['exceptional', 'alert-circle-outline', 'alert-circle-outline', '#ff6b5a'],
    ]) {
      for (const [hour, name] of [[0, night], [6, night], [7, day], [12, day], [18, day], [19, night], [23, night]] as const) {
        const expectedTint = name === night && day !== night ? '#b7c4ff' : tint;
        expect(weatherLook(condition, new Date(2026, 11, 10, hour))).toEqual({ glyph: `mdi:${name}`, tint: expectedTint });
        const key = 'mdi' + name.split('-').map(part => part[0].toUpperCase() + part.slice(1)).join('');
        expect((mdi as Record<string, string>)[key]?.startsWith('M')).toBe(true);
      }
      for (const state of ['above_horizon', 'below_horizon']) {
        const glyph = `mdi:${state === 'below_horizon' ? night : day}`;
        const expectedTint = state === 'below_horizon' && day !== night ? '#b7c4ff' : tint;
        card.hass = { ...hass, states: { ...hass.states, 'sun.sun': { entity_id: 'sun.sun', state, attributes: {} }, 'weather.home': { ...hass.states['weather.home'], state: condition } } };
        Array.from(root.querySelectorAll<HTMLButtonElement>('.nav-item')).find(button => button.textContent?.startsWith('Overview'))!.click();
        const weatherRoot = card.weatherCard.shadowRoot as ShadowRoot;
        expect(weatherRoot.querySelector('.glyph ha-icon')?.getAttribute('icon')).toBe(glyph);
        expect((weatherRoot.querySelector('.glyph') as HTMLElement).style.getPropertyValue('--tint')).toBe(expectedTint);
        for (const room of ['kitchen', 'living']) {
          Array.from(root.querySelectorAll<HTMLButtonElement>('.nav-item')).find(button => button.textContent?.startsWith(room === 'kitchen' ? 'Kitchen' : 'Living room'))!.click();
          expect(root.querySelector('.nav-item.active')?.textContent).toContain(room === 'kitchen' ? 'Kitchen' : 'Living room');
          expect(root.querySelector('.weather-compact ha-icon')?.getAttribute('icon')).toBe(glyph);
          expect((root.querySelector('.weather-compact') as HTMLElement).style.getPropertyValue('--weather-tint')).toBe(expectedTint);
        }
      }
    }
    expect(weatherLook('unknown-condition')).toEqual({ glyph: 'mdi:weather-cloudy', tint: '#9aa7b9' });
  });

  test('locks show live states after Rooms and confirm locking from the first activity pill', async () => {
    const { card, hass, root } = await setup();
    const calls: unknown[] = [];
    const states = { ...hass.states, 'person.sam': ent('person.sam', 'home'),
      'lock.front': ent('lock.front', 'unlocked'), 'lock.back': ent('lock.back', 'locked'),
      'lock.garage': ent('lock.garage', 'jammed'), 'lock.side': ent('lock.side', 'unavailable') };
    card.setConfig({ ...config, people: ['person.sam'], locks: ['front', 'back', 'garage', 'side'].map(name => ({ entity: `lock.${name}`, name })) });
    const live = { ...hass, states, callService: async (...args: unknown[]) => { calls.push(args); } };
    card.hass = live;
    expect([...root.querySelectorAll('.locks-card .room-detail')].map(n => n.textContent)).toEqual(['Unlocked', 'Locked', 'Jammed', 'Unavailable']);
    expect(root.querySelector('.rooms-card')!.nextElementSibling).toBe(root.querySelector('.locks-card'));
    const pill = () => root.querySelector<HTMLButtonElement>('[data-key="locks"] .activity-control')!;
    expect(root.querySelector('.activities')!.children[1].getAttribute('data-key')).toBe('locks');
    expect(domChanges(root, () => { card.hass = again(live); })).toBe(0);
    const now = Date.now;
    try {
      let time = now(); Date.now = () => time;
      pill().click(); time += 4000;
      pill().click(); expect(calls).toEqual([]);
    } finally { Date.now = now; }
    expect(pill().getAttribute('aria-label')).toBe('Confirm: lock all doors');
    pill().click(); await settle();
    expect(calls).toEqual([['lock', 'lock', { entity_id: 'lock.front' }]]);
    states['lock.front'].state = 'locked'; card.hass = again(live);
    expect(pill()).toBeNull();
    expect(root.querySelector('.locks-card .room-detail')!.textContent).toBe('Locked');
    card.setConfig({ ...config, locks: [{ entity: 'lock.front', name: 'Front' }], customise: { overview: { hidden: ['locks'] } } });
    expect(root.querySelector('.locks-card')).toBeNull();
  });

  test('unlocked locks share one pill and confirmation resets when its doors change', async () => {
    const { card, hass, root } = await setup();
    const calls: unknown[] = [];
    const live = { ...hass, states: { ...hass.states, 'lock.front': ent('lock.front', 'unlocked'), 'lock.back': ent('lock.back', 'unlocked') },
      callService: async (...args: unknown[]) => { calls.push(args); } };
    card.setConfig({ ...config, locks: [{ entity: 'lock.front', name: 'Front door' }, { entity: 'lock.back', name: 'Back door' }] });
    card.hass = live;
    const pill = () => root.querySelector<HTMLButtonElement>('[data-key="locks"] .activity-control')!;
    expect(root.querySelectorAll('[data-key="locks"]').length).toBe(1);
    expect(root.querySelector('[data-key="locks"] .activity-title')?.textContent).toBe('2 doors unlocked');
    expect(root.querySelector('[data-key="locks"] .activity-detail')?.textContent).toBe('Front door, Back door');
    pill().click(); expect(calls).toEqual([]);
    live.states['lock.front'].state = 'locked'; card.hass = again(live);
    expect(pill().getAttribute('aria-label')).toBe('Lock all doors');
    pill().click(); expect(calls).toEqual([]);
    live.states['lock.front'].state = 'unlocked'; card.hass = again(live);
    expect(pill().getAttribute('aria-label')).toBe('Lock all doors');
    pill().click(); expect(calls).toEqual([]);
    expect(pill().getAttribute('aria-label')).toBe('Confirm: lock all doors');
    pill().click(); await settle();
    expect(calls).toEqual([['lock', 'lock', { entity_id: 'lock.front' }], ['lock', 'lock', { entity_id: 'lock.back' }]]);
    live.states['lock.front'].state = 'locked';live.states['lock.back'].state = 'locked';card.hass = again(live);
    expect(pill()).toBeNull();
  });

  test('locks discover without areas, respect exclusions and report failed locking', async () => {
    const { card, hass, root } = await setup();
    const live = { ...hass, states: { 'lock.front': ent('lock.front', 'unlocked', { friendly_name: 'Front door' }), 'lock.back': ent('lock.back', 'unlocked') },
      callService: async () => { throw new Error('Offline'); } };
    card.setConfig({ exclude: ['lock.back'] }); card.hass = live;
    expect(root.querySelectorAll('.locks-card .room-row').length).toBe(1);
    expect(root.querySelector('.locks-card .room-name')!.textContent).toBe('Front door');
    const pill = () => root.querySelector<HTMLButtonElement>('[data-key="locks"] .activity-control')!;
    card.hass = { ...live, connection: { connected: false } };
    pill().click(); expect(pill().getAttribute('aria-label')).toBe('Lock all doors');
    expect(root.querySelector('.locks-card .room-detail')!.textContent).toBe('Unavailable');
    card.hass = live; pill().click(); pill().click(); await settle();
    expect(root.querySelector<HTMLElement>('.service-error')!.hidden).toBe(false);
    expect(root.querySelector('.locks-card .room-detail')!.textContent).toBe('Unlocked');
  });

  test('presence pills show configured people, update in place, and open their details', async () => {
    const { card, hass, root } = await setup();
    const tim = ent('person.tymotheos', 'home', { friendly_name: 'Tymotheos' });
    const brenna = ent('person.brenna', 'not_home', { friendly_name: 'Brenna' });
    const live = { ...hass, states: { ...hass.states, [tim.entity_id]: tim, [brenna.entity_id]: brenna } };
    card.setConfig({ ...config, people: [tim.entity_id, brenna.entity_id, tim.entity_id, 'light.kitchen'] });
    card.hass = live;
    const pills = [...root.querySelectorAll<HTMLElement>('.presence-pill')];
    expect(pills.length).toBe(2);
    expect(pills[0].getAttribute('aria-label')).toBe('Tymotheos · Home');
    expect(pills[0].classList.contains('is-home')).toBe(true);
    expect(pills[1].getAttribute('aria-label')).toBe('Brenna · Away');
    expect(pills[0].parentElement!.getAttribute('aria-label')).toBe('Happening now');
    expect([...pills[0].parentElement!.children].slice(0, 2)).toEqual(pills);
    expect(root.querySelector('.presence')).toBeNull();
    expect(domChanges(root, () => { card.hass = again(live); })).toBe(0);
    brenna.state = 'home'; card.hass = again(live);
    expect(root.querySelectorAll('.presence-pill')[1]).toBe(pills[1]);
    expect(pills[1].getAttribute('aria-label')).toBe('Brenna · Home');
    let id = ''; card.addEventListener('hass-more-info', (e: any) => { id = e.detail.entityId; });
    pills[0].click(); expect(id).toBe(tim.entity_id);
    live.states['light.kitchen'].state = 'off'; live.states['media_player.living'].state = 'off'; card.hass = again(live);
    const row = root.querySelector<HTMLElement>('.activities')!;
    expect([...row.children]).toEqual(pills);
    expect(row.hidden).toBe(false);
  });
  test('presence never treats missing tracking or a disconnected connection as Away', async () => {
    const { card, hass, root } = await setup();
    card.setConfig({ ...config, people: ['person.tymotheos'] });
    const live = { ...hass, states: { ...hass.states, 'person.tymotheos': ent('person.tymotheos', 'home', { friendly_name: 'Tymotheos' }) } };
    for (const state of ['unknown', 'unavailable']) {
      live.states['person.tymotheos'].state = state; card.hass = again(live);
      expect(root.querySelector('.presence-pill')!.textContent).toBe('TymotheosUnavailable');
    }
    live.states['person.tymotheos'].state = 'home'; card.hass = { ...live, connection: { connected: false } };
    expect(root.querySelector('.presence-pill')!.classList.contains('is-home')).toBe(false);
    expect(root.querySelector('.presence-pill')!.textContent).toBe('TymotheosUnavailable');
    card.hass = hass; expect(root.querySelector('.presence-pill')!.textContent).toBe('TymotheosUnavailable');
    (root.querySelector('[aria-label="Open Kitchen"]') as HTMLElement).click();
    expect(root.querySelector('.presence-pill')).toBeNull();
  });
  test('unavailable lights never read as all off or quiet', async () => {
    const {card,hass,root}=await setup();
    const live=makeHass('unavailable');live.states['media_player.living'].state='off';card.hass=live;
    expect(root.querySelector('.summary')!.textContent).toContain('1 light unavailable');
    expect(root.querySelector('.rooms-summary')!.textContent).toBe('Devices unavailable');
    expect(root.querySelector('.room-detail')!.textContent).toBe('1 light unavailable');
    expect(root.querySelector<HTMLButtonElement>('.room-toggle')!.disabled).toBe(true);
    expect(domChanges(root,()=>{card.hass=again(live);})).toBe(0);
    card.hass={...hass,connection:{connected:false}};
    expect(root.querySelector('.room-detail')!.textContent).toBe('Unavailable');
    expect(root.querySelector('.rooms-summary')!.textContent).toBe('Unavailable');
    card.hass=hass;
    expect(root.querySelector('.room-detail')!.textContent).toBe('1 light on');
  });

  test('room readings and heating update without rebuilding the room list', async () => {
    const {card,hass,root}=await setup();
    const live={...hass,states:{...hass.states,
      'sensor.kitchen_temperature':ent('sensor.kitchen_temperature','21.5',{device_class:'temperature',unit_of_measurement:'°C'}),
      'sensor.kitchen_humidity':ent('sensor.kitchen_humidity','42',{device_class:'humidity',unit_of_measurement:'%'}),
      'lock.kitchen':ent('lock.kitchen','unlocked'),
    }};
    card.setConfig({...config,room_sensors:[{entity:'sensor.kitchen_temperature',room:'kitchen'},{entity:'sensor.kitchen_humidity',room:'kitchen'}],locks:[{entity:'lock.kitchen',name:'Back door',room:'kitchen'}]});card.hass=live;
    const row=root.querySelector('.room-detail')!;
    expect(row.textContent).toContain('21.5°C · 42%');expect(row.textContent).toContain('Back door unlocked');
    expect(domChanges(root,()=>{card.hass=again(live);})).toBe(0);
    live.states['sensor.kitchen_temperature'].state='unavailable';card.hass=again(live);
    expect(root.querySelector('.room-detail')).toBe(row);expect(row.textContent).toContain('Temperature unavailable');
    root.querySelector<HTMLButtonElement>('[aria-label="Open Kitchen"]')!.click();
    expect(root.querySelector('.summary')!.textContent).toContain('42%');
  });

  test('thermostat summaries show heating and current readings, then uncertainty', async () => {
    const {FlatwhiteThermostatCard}=await import('../src/thermostat');define(FlatwhiteThermostatCard);
    const {card,hass,root}=await setup();
    card.setConfig({...config,thermostat:{entity:'climate.home'},placement:{thermostat:'kitchen'}});
    const live={...hass,config:{unit_system:{temperature:'°C'}},states:{...hass.states,'climate.home':ent('climate.home','heat',{hvac_action:'heating',current_temperature:20,current_humidity:45})}};card.hass=live;
    expect(root.querySelector('.room-detail')!.textContent).toContain('20°C · 45% · Heating');
    live.states['climate.home'].state='unavailable';card.hass=again(live);
    expect(root.querySelector('.room-detail')!.textContent).toContain('Climate unavailable');
    expect(root.querySelector('.room-detail')!.textContent).not.toContain('20°C');
  });

  test('independent contacts show duration and native details, with read-only room rows', async () => {
    const {card,hass,root}=await setup();const calls:unknown[]=[];
    card.setConfig({...config,contacts:[{entity:'binary_sensor.back',name:'Back door',room:'kitchen'}]});
    const live={...hass,states:{...hass.states,'binary_sensor.back':{...ent('binary_sensor.back','on'),last_changed:new Date(Date.now()-14*60000).toISOString()}},callService:async(...args:unknown[])=>{calls.push(args);}};card.hass=live;
    const pill=root.querySelector<HTMLButtonElement>('[data-key="contact-binary_sensor.back"] .activity-main')!;
    expect(pill.textContent).toContain('Back door open');expect(pill.textContent).toContain('14 min');
    let shown='';card.addEventListener('hass-more-info',(e:any)=>{shown=e.detail.entityId;});pill.click();expect(shown).toBe('binary_sensor.back');
    root.querySelector<HTMLButtonElement>('[aria-label="Open Kitchen"]')!.click();
    expect(root.querySelector('.contacts-card')!.textContent).toContain('Open · 14 min');
    live.states['binary_sensor.back'].state='off';card.hass=again(live);
    expect(root.querySelector('.contacts-card')!.textContent).toContain('Closed');expect(calls).toEqual([]);
  });

  test('Needs attention pills follow presence and locks and precede routine activity', async () => {
    const {card,hass,root}=await setup();
    card.setConfig({...config,people:['person.sam'],locks:[{entity:'lock.front',name:'Front door'}]});
    const live={...hass,states:{...hass.states,'person.sam':ent('person.sam','home'),'lock.front':ent('lock.front','unlocked'),'binary_sensor.leak':ent('binary_sensor.leak','on',{device_class:'moisture',friendly_name:'Kitchen leak'})}};card.hass=live;
    const row=root.querySelector('.activities')!;
    expect(row.children[0].classList.contains('presence-pill')).toBe(true);
    expect([...row.children].slice(1,4).map(n=>(n as HTMLElement).dataset.key)).toEqual(['locks','attention-binary_sensor.leak','lights']);
    expect(row.children[2].textContent).toContain('Water leak detected');
    let shown='';card.addEventListener('hass-more-info',(e:any)=>{shown=e.detail.entityId;});
    row.querySelector<HTMLButtonElement>('[data-key="attention-binary_sensor.leak"] .activity-main')!.click();expect(shown).toBe('binary_sensor.leak');
    expect(domChanges(root,()=>{card.hass=again(live);})).toBe(0);
    live.states['binary_sensor.leak'].state='off';card.hass=again(live);expect(root.querySelector('[data-key="attention-binary_sensor.leak"]')).toBeNull();
  });

  test('home follows camera selection for activity and preserves it across rooms', async () => {
    const {FlatwhiteCameraCard}=await import('../src/camera');define(FlatwhiteCameraCard);
    const {card,hass,root}=await setup();
    const cameras=[{entity:'camera.front',name:'Front',events:['binary_sensor.front_motion']},{entity:'camera.back',name:'Back',events:['binary_sensor.back_motion']}];
    card.setConfig({...config,camera:{...cameras[0],cameras},placement:{camera:'kitchen'}});
    card.hass={...hass,states:{...hass.states,'camera.front':ent('camera.front','idle'),'camera.back':ent('camera.back','idle'),'binary_sensor.front_motion':ent('binary_sensor.front_motion','off'),'binary_sensor.back_motion':ent('binary_sensor.back_motion','on')}};
    const sub=()=>card.cameraCard.shadowRoot as ShadowRoot;
    const picker=sub().querySelector('.camera-picker') as HTMLSelectElement;picker.value='camera.back';picker.dispatchEvent(new Event('change'));
    expect(root.querySelector('[data-key="camera"]')!.textContent).toContain('Back');
    // Happy DOM does not clear nested focus when the next room replaces its host.
    sub().querySelector<HTMLSelectElement>('.camera-picker')!.blur();
    root.querySelector<HTMLButtonElement>('[aria-label="Open Kitchen"]')!.click();
    expect(sub().querySelector('h2').textContent).toBe('Back');
  });

  test('activity opens the room when its overview card is hidden', async()=>{
    const {card,hass,root}=await setup();card.setConfig({...config,customise:{overview:{hidden:['lights']}}});card.hass=hass;
    expect(root.querySelector('.lights-section')).toBeNull();root.querySelector<HTMLButtonElement>('[data-key="lights"] .activity-main')!.click();
    expect(root.querySelector('h1')!.textContent).toBe('Kitchen');expect(root.querySelector('.lights-section')).not.toBeNull();
    expect(root.activeElement).toBe(root.querySelector('.lights-section'));
    (root.activeElement as HTMLElement).blur();
  });

  test('activity falls back to native details when no room destination exists',async()=>{
    const {card,hass,root}=await setup();const live={...hass,states:{...hass.states,'lock.front':ent('lock.front','unlocked')}};
    card.setConfig({...config,locks:[{entity:'lock.front',name:'Front door'}],customise:{overview:{hidden:['locks']}}});card.hass=live;
    let shown='';card.addEventListener('hass-more-info',(e:any)=>{shown=e.detail.entityId;});
    root.querySelector<HTMLButtonElement>('[data-key="locks"] .activity-main')!.click();expect(shown).toBe('lock.front');
  });

  test('two dashboards keep separate car photo folders on live updates', async () => {
    const tag = define((await import('../src/tesla')).FlatwhiteTeslaCard);
    const a = await setup(), b = await setup();
    const car = { ...config, tesla: { prefix: 'example' } };
    a.card.setConfig({ ...car, photos: '/local/custom/' });
    b.card.setConfig(car);
    const photo = (root: ShadowRoot) => root.querySelector(tag)?.shadowRoot?.querySelector('.car img')?.getAttribute('data-photo');
    a.card.hass = again(a.hass);
    b.card.hass = again(b.hass);
    expect(photo(a.root)).toBe('/local/custom/car.webp');
    expect(photo(b.root)).toBe('/local/flatwhite-home/photos/car.webp');
    a.card.setConfig(car);
    expect(photo(a.root)).toBe(photo(b.root));
  });

  test('a focused slider follows external volume changes after the user finishes', async () => {
    const { card, hass, root } = await setup();
    const slider = root.querySelector<HTMLInputElement>('.media-card input')!;
    const calls: any[] = [];
    const live = { ...hass, callService: async (...args: any[]) => { calls.push(args); } };
    card.hass = live;
    slider.focus();
    slider.value = '80';
    slider.dispatchEvent(new Event('input'));
    slider.dispatchEvent(new Event('change'));
    live.states['media_player.living'].attributes.volume_level = 0.1;
    card.hass = again(live);
    expect(root.activeElement === slider).toBe(true);
    expect(slider.value).toBe('10');
    expect(slider.style.getPropertyValue('--v')).toBe('10%');
    slider.value = String(Number(slider.value) + 1);
    slider.dispatchEvent(new Event('change'));
    expect(calls.at(-1)[2].volume_level).toBe(0.11);
  });

  test.each(['pointerup', 'pointercancel'])('speaker selection stays fixed during a drag until %s', async end => {
    const { card, hass, root } = await setup();
    const id = 'media_player.kitchen';
    const targets: string[] = [];
    card.setConfig({ ...config, media: [...config.media, {entity:id, name:'Kitchen', room:'kitchen'}] });
    card.hass = { ...hass, states: {...hass.states, [id]:ent(id,'playing',{volume_level:0.2,supported_features:4})},
      callService: async (_domain:string, _service:string, data:any) => { targets.push(data.entity_id); } };
    const slider = root.querySelector<HTMLInputElement>('.media-card input')!;
    const kitchen = root.querySelector<HTMLButtonElement>(`.speaker[data-entity="${id}"]`)!;
    slider.dispatchEvent(new PointerEvent('pointerdown', {pointerId:1, button:0}));
    slider.dispatchEvent(new Event('input'));
    window.dispatchEvent(new PointerEvent('pointerup', {pointerId:2}));
    kitchen.click();
    expect(kitchen.getAttribute('aria-checked')).toBe('false');
    slider.value = '81';
    slider.dispatchEvent(new Event('input'));
    window.dispatchEvent(new PointerEvent(end, {pointerId:1}));
    if (end === 'pointerup') slider.dispatchEvent(new Event('change'));
    kitchen.click();
    expect(kitchen.getAttribute('aria-checked')).toBe('true');
    expect(slider.value).toBe('20');
    expect(targets).toEqual(Array(end === 'pointerup' ? 2 : 1).fill('media_player.living'));
  });

  test('speaker selection controls playback, volume and player details', async () => {
    const { card, hass, root } = await setup();
    const id = 'media_player.kitchen';
    const calls: unknown[] = [];
    card.setConfig({ ...config, media: [...config.media, {entity:id, name:'Kitchen', room:'kitchen'}] });
    const live = { ...hass, states: { ...hass.states, [id]: ent(id,'playing',{
      media_title:'Song', supported_features:5, volume_level:0.2
    }) }, callService: async (...args: unknown[]) => { calls.push(args); } };
    card.hass = live;
    const volume = root.querySelector<HTMLInputElement>('.media-card input')!;
    expect(volume.style.getPropertyValue('--v')).toBe('30%');
    volume.focus();
    volume.value = '90';
    volume.dispatchEvent(new Event('input'));
    expect(calls.pop()).toEqual(['media_player','volume_set',{entity_id:'media_player.living',volume_level:0.9}]);
    card.hass = again(live);
    expect(volume.value).toBe('90');
    root.querySelector<HTMLButtonElement>(`.speaker[data-entity="${id}"]`)!.click();
    expect(volume.value).toBe('20');
    expect(volume.style.getPropertyValue('--v')).toBe('20%');
    expect(root.querySelector('.track-title')?.textContent).toBe('Song');
    root.querySelector<HTMLButtonElement>('.play-button')!.click();
    volume.value = '41';
    volume.dispatchEvent(new Event('change'));
    expect(calls).toEqual([['media_player','media_play_pause',{entity_id:id}],
      ['media_player','volume_set',{entity_id:id,volume_level:0.41}]]);
    let shown = '';
    card.addEventListener('hass-more-info', (event: any) => { shown = event.detail.entityId; });
    root.querySelector<HTMLButtonElement>('.open-player')!.click();
    expect(shown).toBe(id);
  });

  test('overview', async () => {
    const { card, hass, root } = await setup();
    expect(root.querySelectorAll('.room-row').length).toBe(2);
    expect(root.querySelector('.media-card')).not.toBeNull();
    expect(root.querySelector('.weather-temperature')?.textContent).toBe('9°C');
    expect(domChanges(root, () => { card.hass = again(hass); })).toBe(0);
  });
  test('room locks use light tiles and keep live states and details actions', async () => {
    const { card, hass, root } = await setup();
    const live = { ...hass, states: { ...hass.states,
      'lock.front': ent('lock.front', 'locked'), 'lock.back': ent('lock.back', 'unlocked'),
      'lock.other': ent('lock.other', 'locked') } };
    card.setConfig({ ...config, locks: [
      { entity: 'lock.front', name: 'Front door', room: 'kitchen' },
      { entity: 'lock.back', name: 'Back door', room: 'kitchen' },
      { entity: 'lock.other', name: 'Other door', room: 'living' },
    ] });
    card.hass = live;
    root.querySelectorAll<HTMLButtonElement>('.nav-item')[1].click();
    await settle();
    const tiles = root.querySelectorAll<HTMLElement>('.locks-card .light-tile');
    expect(tiles.length).toBe(2);
    expect([...tiles].map(t => t.querySelector('.device-name')!.textContent)).toEqual(['Front door', 'Back door']);
    expect(tiles[0].querySelector('.tile-top .device-state')!.textContent).toBe('Locked');
    let id = '';
    card.addEventListener('hass-more-info', (e: any) => { id = e.detail.entityId; });
    tiles[0].querySelector<HTMLButtonElement>('.power-toggle')!.click();
    expect(id).toBe('lock.front');
    tiles[1].querySelector<HTMLButtonElement>('.device-name')!.click();
    expect(id).toBe('lock.back');
    live.states['lock.front'].state = 'unlocked'; card.hass = again(live);
    expect(tiles[0].querySelector('.device-state')!.textContent).toBe('Unlocked');
    expect(tiles[0].querySelector('ha-icon')!.getAttribute('icon')).toBe('mdi:lock-open-variant-outline');
    live.states['lock.front'].state = 'unavailable'; card.hass = again(live);
    expect(tiles[0].querySelector('.device-state')!.textContent).toBe('Unavailable');
  });
  test('a room page', async () => {
    const { card, hass, root } = await setup();
    (root.querySelector('.room-open') as HTMLElement).click();
    await settle();
    expect(root.querySelector('.light-tile, [class*=light]')).not.toBeNull();
    expect(domChanges(root, () => { card.hass = again(hass); })).toBe(0);
  });
  test('the scroll net counts only updates that change a card (home or its sub-cards)', async () => {
    const { card, hass, root } = await setup();
    const guard = card.scrollGuard;
    guard.lastUpdate = -Infinity;
    // happy-dom reports a null old value for a same-value attribute write (browsers report the
    // value), so the guard learns each attribute's value on the first update; prime it once.
    card.hass = again(hass);
    await settle();
    guard.lastUpdate = -Infinity;
    card.hass = again(hass);
    await settle();
    expect(guard.lastUpdate).toBe(-Infinity);
    card.hass = makeHass('off');
    await settle();
    expect(guard.lastUpdate).toBeGreaterThan(-Infinity);
    // A change inside a sub-card's own shadow root counts too.
    guard.lastUpdate = -Infinity;
    const sub = (card as any).weatherCard?.shadowRoot as ShadowRoot | undefined;
    expect(sub).toBeTruthy();
    sub!.append(document.createElement('i'));
    await settle();
    expect(guard.lastUpdate).toBeGreaterThan(-Infinity);
  });
  test('a light turning off changes its texts, not the page', async () => {
    const { card, root } = await setup();
    const rows = Array.from(root.querySelectorAll('.room-row, article'));
    card.hass = makeHass('off');
    expect(same(root.querySelectorAll('.room-row, article'), rows)).toBe(true);
  });
});

describe('ScrollGuard on a page', async () => {
  const { ScrollGuard } = await import('../src/scroll-guard');
  const frame = () => new Promise(r => requestAnimationFrame(() => r(undefined)));
  const microtask = () => new Promise(r => setTimeout(r, 0));
  const page = () => document.scrollingElement as HTMLElement;
  /** A guard on a fake clock watching a card's shadow root, with the page at rest at 6768 px. */
  const setup = (dragging = false) => {
    let t = 10000;
    const guard = new ScrollGuard(() => dragging, () => t);
    const host = document.createElement('div');
    document.body.append(host);
    const root = host.attachShadow({ mode: 'open' });
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = 'Ready';
    root.append(label);
    guard.watch([root]);
    page().scrollTop = 6768;
    guard.start();
    const scroll = (top: number, after = 0) => { t += after; page().scrollTop = top; document.dispatchEvent(new Event('scroll')); };
    const at = (after: number) => { t += after; };
    const tap = () => { document.dispatchEvent(new Event('touchstart')); document.dispatchEvent(new Event('touchend')); };
    /** A card changes what it shows; the observer notes it on its microtask. */
    const change = async (text: string) => { label.textContent = text; await microtask(); };
    return { guard, scroll, at, tap, change, label };
  };
  afterEach(() => { page().scrollTop = 0; });

  test('puts back an 860 px jump 0.6 s after a tap, right after a DOM change', async () => {
    const { guard, scroll, at, tap, change } = setup();
    tap();
    at(400); await change('Running');
    scroll(5908, 200);
    await frame();
    expect(page().scrollTop).toBe(6768);
    // The restore's own scroll event, and a second jump straight after, are left alone.
    scroll(6768, 16);
    scroll(5000, 300);
    await frame();
    expect(page().scrollTop).toBe(5000);
    guard.stop();
  });
  test('an update that changed nothing does not count', async () => {
    const { guard, scroll, at, tap, label } = setup();
    tap();
    at(400);
    // Same-value writes still queue mutation records; they must not count as a change.
    label.setAttribute('class', 'label');
    await microtask();
    at(50);
    label.setAttribute('class', 'label');
    label.hidden = false;
    await microtask();
    scroll(5908, 200);
    await frame();
    expect(page().scrollTop).toBe(5908);
    guard.stop();
  });
  test('a real attribute change (hidden) counts', async () => {
    const { guard, scroll, at, tap, label } = setup();
    tap();
    at(400); label.hidden = true; await microtask();
    scroll(5908, 200);
    await frame();
    expect(page().scrollTop).toBe(6768);
    guard.stop();
  });
  test('no tap, or a tap too long ago: left alone', async () => {
    for (const tapAgo of [Infinity, 2500]) {
      const { guard, scroll, at, tap, change } = setup();
      if (tapAgo !== Infinity) { tap(); at(tapAgo - 200); }
      await change(`x${tapAgo}`);
      scroll(5908, 200);
      await frame();
      expect(page().scrollTop).toBe(5908);
      guard.stop();
    }
  });
  test("leaves the user's scrolls, Flatwhite's own and drags alone", async () => {
    for (const kind of ['finger', 'own', 'drag', 'stopped']) {
      const { guard, scroll, at, tap, change } = setup(kind === 'drag');
      tap();
      if (kind === 'finger') document.dispatchEvent(new Event('touchstart'));
      at(400); await change(kind);
      if (kind === 'own') guard.ownScroll(() => {});
      if (kind === 'stopped') guard.stop();
      scroll(5908, 200);
      await frame();
      expect(page().scrollTop).toBe(5908);
      document.dispatchEvent(new Event('touchend'));
      guard.stop();
    }
  });
  test('stop() cancels a restore still waiting for its frame', async () => {
    const { guard, scroll, at, tap, change } = setup();
    tap();
    at(400); await change('Running');
    scroll(5908, 200);
    guard.stop();
    await frame();
    expect(page().scrollTop).toBe(5908);
  });
});

describe('Appliance cards: an identical update changes no DOM node', async () => {
  const ent = (entity_id: string, state: string, attributes: Record<string, unknown> = {}) => [entity_id, { entity_id, state, attributes, last_changed: '2026-12-03T09:00:00Z' }] as const;
  /** Mounts a card, gives it `states`, and counts what a second identical update changes. */
  const identical = async (cls: CustomElementConstructor, config: object, states: ReturnType<typeof ent>[]) => {
    const card = mount<any>(cls);
    card.setConfig(config);
    document.body.append(card);
    const hass = { states: Object.fromEntries(states), locale: { language: 'en-IE' }, user: { is_admin: false }, connection: { connected: true }, callService: async () => undefined, callWS: async () => [] };
    card.hass = hass;
    await settle();
    card.hass = again(hass);
    await settle();
    const root = card.shadowRoot as ShadowRoot;
    expect(root.childNodes.length).toBeGreaterThan(0);
    return domChanges(root, () => { card.hass = again(hass); });
  };

  test('TV', async () => {
    const { FlatwhiteTvCard } = await import('../src/tv');
    expect(await identical(FlatwhiteTvCard, { entity: 'media_player.tv' }, [
      ent('media_player.tv', 'playing', { volume_level: 0.2, is_volume_muted: false, source: 'Netflix', source_list: ['Netflix', 'YouTube', 'HDMI 1'], media_title: 'Show' }),
    ])).toBe(0);
  });
  test('Dishwasher', async () => {
    const { FlatwhiteDishwasherCard } = await import('../src/dishwasher');
    expect(await identical(FlatwhiteDishwasherCard, { prefix: 'dw' }, [
      ent('sensor.dw_operation_state', 'run'), ent('sensor.dw_program_progress', '40'), ent('sensor.dw_program_finish_time', new Date(Date.now() + 3600000).toISOString()),
      ent('sensor.dw_door', 'closed'), ent('binary_sensor.dw_remote_start', 'on'), ent('select.dw_active_program', 'eco_50'),
      ent('select.dw_selected_program', 'eco_50', { options: ['eco_50', 'auto_2', 'quick_45'] }),
    ])).toBe(0);
  });
  test('Network', async () => {
    const { FlatwhiteNetworkCard } = await import('../src/network');
    expect(await identical(FlatwhiteNetworkCard, { ping: 'binary_sensor.one', speedtest: 'speedtest', dns: 'home_dns', devices: [{ prefix: 'laptop', name: 'Laptop' }] }, [
      ent('binary_sensor.one', 'on'), ent('sensor.one_round_trip_time_average', '12'), ent('sensor.one_packet_loss', '0'),
      ent('sensor.speedtest_download', '500'), ent('sensor.speedtest_upload', '50'), ent('sensor.speedtest_ping', '9'),
      ent('switch.home_dns_enable_ad_blocking', 'on'), ent('sensor.home_dns_total_queries', '1000'), ent('sensor.home_dns_blocked_queries', '120'),
      ent('sensor.laptop_last_seen', new Date(Date.now() - 3600000).toISOString()),
    ])).toBe(0);
  });
  test('Tesla', async () => {
    const { FlatwhiteTeslaCard } = await import('../src/tesla');
    expect(await identical(FlatwhiteTeslaCard, { prefix: 'car' }, [
      ent('sensor.car_battery_level', '64'), ent('sensor.car_battery_range', '310', { unit_of_measurement: 'km' }), ent('number.car_charge_limit', '80'),
      ent('sensor.car_charging', 'charging'), ent('sensor.car_charger_power', '7'), ent('binary_sensor.car_status', 'on'), ent('lock.car_lock', 'locked'),
      ent('switch.car_sentry_mode', 'off'), ent('device_tracker.car_location', 'home'), ent('sensor.car_inside_temperature', '18'), ent('sensor.car_outside_temperature', '6'),
    ])).toBe(0);
  });
  test('Vacuum', async () => {
    const { FlatwhiteVacuumCard } = await import('../src/vacuum');
    expect(await identical(FlatwhiteVacuumCard, { entity: 'vacuum.robo' }, [
      ent('vacuum.robo', 'cleaning', { battery_level: 80 }), ent('sensor.robo_current_room', 'Kitchen'), ent('sensor.robo_cleaned_area', '12'), ent('sensor.robo_cleaning_time', '15'),
      ent('select.robo_cleaning_mode', 'sweeping', { options: ['sweeping', 'mopping', 'sweeping_and_mopping'] }),
      ent('select.robo_suction_level', 'strong', { options: ['quiet', 'standard', 'strong', 'turbo'] }),
    ])).toBe(0);
  });
  test('Vacuum keeps its own report separate from command failures', async () => {
    const { FlatwhiteVacuumCard } = await import('../src/vacuum');
    const card = mount<any>(FlatwhiteVacuumCard);
    card.setConfig({entity:'vacuum.robo'});
    document.body.append(card);
    const states = {
      'vacuum.robo': {entity_id:'vacuum.robo', state:'paused', attributes:{}},
      'sensor.robo_error': {entity_id:'sensor.robo_error', state:'water_tank_dry', attributes:{}},
    };
    const hass = {states, callService:async () => {throw Error('offline');}};
    card.hass = hass;
    const root = card.shadowRoot as ShadowRoot;
    const chip = root.querySelector<HTMLElement>('.issue')!;
    const error = root.querySelector<HTMLElement>('.error')!;
    expect(chip.hidden).toBe(false);
    expect(chip.textContent).toBe('Water tank dry');
    expect(chip.querySelector('ha-icon')?.getAttribute('icon')).toBe('mdi:water-off-outline');
    expect(error.hidden).toBe(true);
    root.querySelector<HTMLButtonElement>('.primary')!.click();
    await settle();
    expect(error.textContent).toContain("The vacuum didn't respond");
    expect(chip.textContent).toBe('Water tank dry');
    states['sensor.robo_error'].state = 'None';
    card.hass = {...hass};
    expect(chip.hidden).toBe(true);
    expect(error.hidden).toBe(false);
  });
  test('3D printer', async () => {
    const { FlatwhitePrinterCard } = await import('../src/printer');
    expect(await identical(FlatwhitePrinterCard, { prefix: 'p1s' }, [
      ent('sensor.p1s_print_status', 'running'), ent('sensor.p1s_current_stage', 'printing'), ent('sensor.p1s_task_name', 'Benchy'), ent('sensor.p1s_print_progress', '42'),
      ent('sensor.p1s_current_layer', '20'), ent('sensor.p1s_total_layer_count', '120'), ent('sensor.p1s_remaining_time', '1.5'),
      ent('sensor.p1s_nozzle_temperature', '220'), ent('sensor.p1s_nozzle_target_temperature', '220'), ent('sensor.p1s_bed_temperature', '60'),
      ent('image.p1s_cover_image', 'ok', { entity_picture: '/api/image/cover' }), ent('light.p1s_chamber_light', 'on'),
      ent('sensor.p1s_ams_1_tray_1', 'PLA', { color: '#ff0000ff', active: true, remain: 80, name: 'Bambu PLA' }),
    ])).toBe(0);
  });
  test('standalone appliances switch folders and ignore late photos', async () => {
    const original = globalThis.Image;
    const probes = new Map<string, Probe>();
    class Probe {
      onload?: () => void;
      set src(url: string) { probes.set(url, this); }
    }
    globalThis.Image = Probe as unknown as typeof Image;
    try {
      for (const [cls, config, name] of [
        [(await import('../src/tv')).FlatwhiteTvCard, {entity:'media_player.tv'}, 'tv'],
        [(await import('../src/printer')).FlatwhitePrinterCard, {prefix:'p1s'}, 'printer'],
        [(await import('../src/vacuum')).FlatwhiteVacuumCard, {entity:'vacuum.robo'}, 'vacuum'],
        [(await import('../src/dishwasher')).FlatwhiteDishwasherCard, {prefix:'dw'}, 'dishwasher'],
      ] as const) {
        const card = mount<any>(cls);
        card.setConfig({...config, photos:'/first'});
        card.setConfig({...config, photos:'/second'});
        const img = card.shadowRoot.querySelector('img.product, img.photo');
        probes.get(`/second/${name}.webp`)!.onload!();
        await settle();
        probes.get(`/first/${name}.webp`)!.onload!();
        await settle();
        expect(img.getAttribute('src')).toBe(`/second/${name}.webp`);
        card.setConfig(config);
        expect(img.dataset.photo).toBe(`/local/flatwhite-home/photos/${name}.webp`);
      }
    } finally { globalThis.Image = original; }
  });

  test('coffee logos refresh when folders change and ignore old image loads', async () => {
    const { FlatwhiteCoffeeCard } = await import('../src/coffee');
    const original = globalThis.Image;
    const probes = new Map<string, Probe>();
    class Probe {
      onload?: () => void;
      set src(url: string) { probes.set(url, this); }
    }
    globalThis.Image = Probe as unknown as typeof Image;
    try {
      const card = mount<any>(FlatwhiteCoffeeCard);
      const folder = (photos: string) => card.setConfig({ entity: 'switch.micra', photos });
      const logos = () => [...card.shadowRoot.querySelectorAll('header .maker, header h2')];
      folder('/old');
      folder('/new');
      for (const [url, probe] of probes) if (url.startsWith('/old/')) probe.onload!();
      await settle();
      expect(logos()).toHaveLength(2);
      for (const logo of logos()) expect(logo.textContent).toBeTruthy();
      for (const [url, probe] of probes) if (url.startsWith('/new/')) probe.onload!();
      await settle();
      for (const logo of logos()) expect(logo.style.maskImage).toContain('/new/');
      folder('/third');
      for (const logo of logos()) expect(logo.textContent).toBeTruthy();
    } finally { globalThis.Image = original; }
  });

  test('La Marzocco', async () => {
    const { FlatwhiteCoffeeCard } = await import('../src/coffee');
    expect(await identical(FlatwhiteCoffeeCard, { entity: 'switch.micra' }, [ent('switch.micra', 'on')])).toBe(0);
  });
});

describe('bindPhoto', async () => {
  const { bindFirstPhoto, bindPhoto } = await import('../src/photos');
  const remember = (ratios: Record<string, number>) => localStorage.setItem('flatwhite-photo-ratios', JSON.stringify(ratios));
  test('tries model photos first and ignores results from an older binding', async () => {
    const original = globalThis.Image;
    const pending = new Map<string, Probe>();
    class Probe {
      onload?: () => void;
      onerror?: () => void;
      set src(url: string) { pending.set(url, this); }
    }
    globalThis.Image = Probe as unknown as typeof Image;
    try {
      remember({});
      const img = document.createElement('img'), fallback = document.createElement('span');
      bindFirstPhoto(img, ['/p/model.webp', '/p/generic.webp'], fallback);
      expect(pending.has('/p/generic.webp')).toBe(false);
      pending.get('/p/model.webp')!.onerror!();
      await settle();
      expect(fallback.hidden).toBe(false);
      expect(pending.has('/p/generic.webp')).toBe(true);
      bindFirstPhoto(img, ['/p/other.webp'], fallback);
      pending.get('/p/other.webp')!.onload!();
      await settle();
      pending.get('/p/generic.webp')!.onload!();
      await settle();
      expect(img.getAttribute('src')).toBe('/p/other.webp');
      expect(fallback.hidden).toBe(true);
    } finally { globalThis.Image = original; }
  });
  test("a photo seen before takes its box at once, so loading it can't change the card's height", () => {
    remember({ '/p/car.webp': 2.5 });
    const img = document.createElement('img'), fallback = document.createElement('span');
    bindPhoto(img, '/p/car.webp', fallback);
    expect(img.hidden).toBe(false);
    expect(img.getAttribute('src')).toBe('/p/car.webp');
    expect(img.style.aspectRatio).toMatch(/^2.5( \/ 1)?$/);
    expect(fallback.hidden).toBe(true);
    // Once it has loaded its own shape takes over: no inline leftovers anywhere.
    img.dispatchEvent(new Event('load'));
    expect(img.style.aspectRatio).toBe('');
    expect(fallback.getAttribute('style')).toBeNull();
  });
  test('a photo never seen: hidden behind the fallback until it loads, as before', () => {
    remember({});
    const img = document.createElement('img'), fallback = document.createElement('span');
    bindPhoto(img, '/p/new.webp', fallback);
    expect(img.hidden).toBe(true);
    expect(img.getAttribute('src')).toBeNull();
    expect(fallback.hidden).toBe(false);
    expect(img.style.aspectRatio).toBe('');
  });
});

describe('TV photo', async () => {
  const { FlatwhiteTvCard } = await import('../src/tv');
  test('seen before: the photo frame is laid out at once instead of the drawn panel', () => {
    localStorage.setItem('flatwhite-photo-ratios', JSON.stringify({ '/local/flatwhite-home/photos/tv.webp': 1.6 }));
    const card = mount<any>(FlatwhiteTvCard);
    card.setConfig({ entity: 'media_player.tv' });
    document.body.append(card);
    const root = card.shadowRoot as ShadowRoot;
    const photo = root.querySelector('.photo') as HTMLImageElement;
    expect(photo.hidden).toBe(false);
    expect(root.querySelector('.frame')!.classList.contains('drawn')).toBe(false);
    expect(photo.style.aspectRatio).toMatch(/^1.6( \/ 1)?$/);
  });
});

describe('Dishwasher refill warnings', async () => {
  const {FlatwhiteDishwasherCard} = await import('../src/dishwasher');
  test('shows active Home Connect refill events, each warning on its own', () => {
    const card = mount<any>(FlatwhiteDishwasherCard);
    card.setConfig({prefix:'kitchen'});
    document.body.append(card);
    const states:any = {
      'sensor.kitchen_salt_nearly_empty':{state:'present',attributes:{}},
      'sensor.kitchen_rinse_aid_nearly_empty':{state:'unavailable',attributes:{}},
    };
    const hass={states,connection:{connected:true},callService:async()=>undefined};
    card.hass=hass;
    const root=card.shadowRoot as ShadowRoot;
    const warnings=()=>[...root.querySelectorAll<HTMLElement>('.supply-warning')];
    expect(warnings()[0].textContent).toBe('Salt needs refilling');
    // Unavailable (the dishwasher is off Wi-Fi) isn't a warning.
    expect(warnings()[1].hidden).toBe(true);
    states['sensor.kitchen_salt_nearly_empty']={state:'off',attributes:{}};
    states['sensor.kitchen_rinse_aid_nearly_empty']={state:'confirmed',attributes:{}};
    card.hass={...hass,states:{...states}};
    expect(warnings()[0].hidden).toBe(true);
    expect(warnings()[1].textContent).toBe('Rinse aid needs refilling');
    states['sensor.kitchen_salt_lack']={state:'present',attributes:{}};
    states['sensor.kitchen_rinse_aid_nearly_empty']={state:'off',attributes:{}};
    card.hass={...hass,states:{...states}};
    expect(warnings()[0].textContent).toBe('Salt needs refilling');
    expect(warnings()[1].hidden).toBe(true);
    card.hass={...hass,states:{}};
    expect(warnings().every(n=>n.hidden)).toBe(true);
  });
});

describe('Lights grouped by room', async () => {
  const { FlatwhiteHomeCard, lightGroups } = await import('../src/home');
  const rooms = [{ id: 'kitchen', name: 'Kitchen', icon: 'mdi:silverware' }, { id: 'living', name: 'Living room', icon: 'mdi:sofa' }];
  const lights = [
    { entity: 'light.sofa', name: 'Sofa', room: 'living' }, { entity: 'light.island', name: 'Island', room: 'kitchen' },
    { entity: 'light.lamp', name: 'Lamp', room: 'living' }, { entity: 'light.attic', name: 'Attic', room: 'attic' },
  ];
  test('rooms in the room bar\'s order; lights of rooms not shown come last', () => {
    expect(lightGroups(lights, rooms).map(g => [g.room?.id, g.lights.map(l => l.name)])).toEqual([
      ['kitchen', ['Island']], ['living', ['Sofa', 'Lamp']], [undefined, ['Attic']],
    ]);
  });
  test('a room hidden from the room bar keeps its name, after the visible ones', () => {
    const all = [...rooms, { id: 'attic', name: 'Attic', icon: 'mdi:archive-outline' }];
    expect(lightGroups(lights, rooms, all).map(g => [g.room?.name, g.lights.map(l => l.name)])).toEqual([
      ['Kitchen', ['Island']], ['Living room', ['Sofa', 'Lamp']], ['Attic', ['Attic']],
    ]);
  });
  const ent = (entity_id: string, state: string) => ({ entity_id, state, attributes: { brightness: 200, supported_color_modes: ['brightness'] } });
  const setup = async (grouping?: 'room') => {
    const calls: unknown[][] = [];
    const card = mount<any>(FlatwhiteHomeCard);
    card.setConfig({ discover: false, rooms, lights, lights_grouping: grouping });
    document.body.append(card);
    card.hass = {
      states: Object.fromEntries([ent('light.sofa', 'on'), ent('light.island', 'off'), ent('light.lamp', 'off'), ent('light.attic', 'off')].map(e => [e.entity_id, e])),
      user: { name: 'Sam' }, locale: { language: 'en-IE' }, themes: { darkMode: false }, connection: { connected: true },
      callService: async (...a: unknown[]) => { calls.push(a); }, callWS: async () => ({}),
    };
    await settle();
    return { calls, root: card.shadowRoot as ShadowRoot };
  };
  test('a heading and an all on / off button per room', async () => {
    const { root, calls } = await setup('room');
    const section = root.querySelector('.lights-section')!;
    expect([...section.querySelectorAll('.light-group h3')].map(h => h.textContent)).toEqual(['Kitchen', 'Living room', 'Other']);
    expect(section.querySelectorAll('.light-tile').length).toBe(4);
    const toggles = [...section.querySelectorAll<HTMLButtonElement>('.light-group .room-toggle')];
    expect(toggles.length).toBe(2);
    expect(toggles.map(t => t.classList.contains('on'))).toEqual([false, true]);
    expect(toggles[1].getAttribute('aria-label')).toBe('Turn off all lights in Living room');
    toggles[1].click();
    await settle();
    expect(JSON.stringify(calls)).toContain('light.sofa');
    expect(JSON.stringify(calls)).not.toContain('light.island');
  });
  test('without the option, one grid as before', async () => {
    const { root } = await setup();
    expect(root.querySelector('.light-group')).toBeNull();
    expect(root.querySelectorAll('.lights-section > .lights-grid .light-tile').length).toBe(4);
  });
});

describe('Room device sections', async () => {
  const { FlatwhiteHomeCard } = await import('../src/home');
  const { FlatwhiteNetworkCard } = await import('../src/network');
  define(FlatwhiteNetworkCard, 'flatwhite-network-card');
  const { discover } = await import('../src/discover');
  const makeHass = () => ({
    states: Object.fromEntries([
      ['light.dining', 'off'], ['switch.water_bowl_powerswitch', 'on'], ['lock.halo_select', 'locked'],
    ].map(([entity_id, state]) => [entity_id, { entity_id, state, attributes: {} }])),
    areas: { dining_room: { area_id: 'dining_room', name: 'Dining Room' }, back_entry: { area_id: 'back_entry', name: 'Back Entry' } },
    entities: {
      'light.dining': { area_id: 'dining_room' },
      'switch.water_bowl_powerswitch': { device_id: 'bowl' },
      'lock.halo_select': { device_id: 'lock' },
    },
    devices: { bowl: { area_id: 'dining_room' }, lock: { area_id: 'back_entry' } },
    connection: { connected: true }, callService: async (..._args: unknown[]) => undefined,
  });
  test('discovers device areas and honours exclusions', () => {
    const hass = makeHass();
    expect(discover(hass).locks?.[0].room).toBe('back_entry');
    expect(discover(hass).water_bowl?.room).toBe('dining_room');
    expect(discover(hass, ['dining_room']).water_bowl).toBeUndefined();
    expect(discover(hass, ['switch.water_bowl_powerswitch']).water_bowl).toBeUndefined();
    hass.entities['switch.water_bowl_powerswitch'] = { device_id: 'bowl', hidden: true } as any;
    expect(discover(hass).water_bowl).toBeUndefined();
  });
  test('Overview locks show paired door position before live lock status', async () => {
    const hass = makeHass();
    Object.assign(hass.states, {
      'binary_sensor.halo_door': { entity_id: 'binary_sensor.halo_door', state: 'off', attributes: { device_class: 'door' } },
      'lock.spare': { entity_id: 'lock.spare', state: 'locked', attributes: {} },
    });
    Object.assign(hass.entities, { 'binary_sensor.halo_door': { device_id: 'lock' } });
    const card = mount<any>(FlatwhiteHomeCard);
    card.setConfig({}); document.body.append(card); card.hass = hass;
    await settle();
    const root = card.shadowRoot as ShadowRoot;
    const row = root.querySelector('.locks-card .room-row')!;
    const status = () => row.querySelector('.room-detail')!.textContent;
    expect(status()).toBe('Closed ⋅ Locked');
    expect(root.querySelectorAll('.locks-card .room-detail')[1].textContent).toBe('Locked');
    expect(domChanges(root, () => { card.hass = again(hass); })).toBe(0);
    let shown = ''; card.addEventListener('hass-more-info', (e: any) => { shown = e.detail.entityId; });
    row.querySelector<HTMLButtonElement>('.room-open')!.click(); expect(shown).toBe('lock.halo_select');
    hass.states['binary_sensor.halo_door'].state = 'on'; card.hass = again(hass);
    expect(status()).toBe('Open ⋅ Locked');
    hass.states['lock.halo_select'].state = 'unlocked'; card.hass = again(hass);
    expect(status()).toBe('Open ⋅ Unlocked');
    expect(row.querySelector('ha-icon')!.getAttribute('icon')).toBe('mdi:lock-open-variant-outline');
    hass.states['binary_sensor.halo_door'].state = 'unknown'; card.hass = again(hass);
    expect(status()).toBe('Unavailable ⋅ Unlocked');
    hass.connection.connected = false; card.hass = again(hass);
    expect(status()).toBe('Unavailable ⋅ Unavailable');
    hass.connection.connected = true;
    (hass.entities as any)['binary_sensor.halo_door'] = { area_id: 'back_entry' }; card.hass = again(hass);
    expect(status()).toBe('Unlocked');
    (hass.entities as any)['binary_sensor.halo_door'] = { device_id: 'lock' }; card.hass = again(hass);
    expect(status()).toBe('Unavailable ⋅ Unlocked');
    Object.assign(hass.states, { 'binary_sensor.second_door': { entity_id: 'binary_sensor.second_door', state: 'off', attributes: { device_class: 'opening' } } });
    Object.assign(hass.entities, { 'binary_sensor.second_door': { device_id: 'lock' } }); card.hass = again(hass);
    expect(root.querySelector('.locks-card .room-detail')!.textContent).toBe('Unlocked');
  });
  test('combines a lock and its device door contact, keeping other contacts separate', async () => {
    const hass = makeHass();
    Object.assign(hass.states, {
      'binary_sensor.halo_door': { entity_id: 'binary_sensor.halo_door', state: 'off', attributes: { device_class: 'door', friendly_name: 'Halo Select Door position' } },
      'binary_sensor.window': { entity_id: 'binary_sensor.window', state: 'off', attributes: { device_class: 'window', friendly_name: 'Window' } },
    });
    Object.assign(hass.entities, {
      'binary_sensor.halo_door': { device_id: 'lock' },
      'binary_sensor.window': { area_id: 'back_entry' },
    });
    const card = mount<any>(FlatwhiteHomeCard);
    card.setConfig({}); document.body.append(card); card.hass = hass;
    await settle();
    const root = card.shadowRoot as ShadowRoot;
    [...root.querySelectorAll<HTMLButtonElement>('.nav-item')].find(n => n.textContent?.includes('Back Entry'))!.click();
    const tile = root.querySelector('.lock-tile')!;
    const door = tile.querySelector<HTMLButtonElement>('.lock-door-state')!;
    expect(tile.textContent).toContain('Locked');
    expect(tile.querySelector('.tile-top .device-state')!.textContent).toBe('Closed ⋅ Locked');
    expect(root.querySelector('.contacts-card')!.textContent).toContain('Window');
    expect(root.querySelector('.contacts-card')!.textContent).not.toContain('Halo Select');
    let shown = ''; card.addEventListener('hass-more-info', (e: any) => { shown = e.detail.entityId; });
    door.click(); expect(shown).toBe('binary_sensor.halo_door');
    tile.querySelector<HTMLButtonElement>('.power-toggle')!.click(); expect(shown).toBe('lock.halo_select');
    hass.states['binary_sensor.halo_door'].state = 'on'; card.hass = again(hass);
    expect(tile.querySelector('.device-state')!.textContent).toBe('Open ⋅ Locked'); expect(door.classList.contains('open')).toBe(true);
    hass.states['binary_sensor.halo_door'].state = 'unavailable'; card.hass = again(hass);
    expect(door.textContent).toBe('Unavailable'); expect(door.classList.contains('open')).toBe(false);
    hass.connection.connected = false; card.hass = again(hass);
    expect(tile.querySelector('.device-state')!.textContent).toBe('Unavailable ⋅ Unavailable');
    expect(door.textContent).toBe('Unavailable');
    hass.connection.connected = true;
    delete hass.states['binary_sensor.window']; card.hass = again(hass);
    expect(root.querySelector('.contacts-card')).toBeNull();
    // Without registry evidence, the contact stays independently visible.
    (hass.entities as any)['binary_sensor.halo_door'] = { area_id: 'back_entry' }; card.hass = again(hass);
    expect(root.querySelector('.lock-tile .lock-door-state')).toBeNull();
    expect(root.querySelector('.contacts-card')!.textContent).toContain('Halo Select');
  });
  test('Bar groups its network card in a Network section; overview keeps the card ungrouped', async () => {
    const card = mount<any>(FlatwhiteHomeCard);
    card.setConfig({ discover: false, rooms: [{ id: 'bar', name: 'Bar' }], placement: { network: 'bar' }, network: { connected_devices: 'sensor.router_clients' } });
    document.body.append(card);
    card.hass = makeHass();
    await settle();
    const root = card.shadowRoot as ShadowRoot;
    const open = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('.nav-item')].find(n => n.textContent?.includes(name))!.click();
    open('Bar');
    const section = root.querySelector('.room-section')!;
    expect(section.querySelector('.section-heading h2')?.textContent).toBe('Network');
    expect(section.querySelector('flatwhite-network-card')).not.toBeNull();
    expect(root.querySelector('.bento > flatwhite-network-card')).toBeNull();
    open('Overview');
    expect(root.querySelector('.room-section')).toBeNull();
    expect(root.querySelector('.bento > flatwhite-network-card')).not.toBeNull();
  });
  test('room lights precede device sections; bowl toggles without changing the light count', async () => {
    const hass = makeHass();
    const calls: unknown[][] = [];
    hass.callService = async (...args) => { calls.push(args); };
    const card = mount<any>(FlatwhiteHomeCard);
    card.setConfig({});document.body.append(card);card.hass = hass;
    await settle();
    const root = card.shadowRoot as ShadowRoot;
    const open = (name: string) => [...root.querySelectorAll<HTMLButtonElement>('.nav-item')].find(n => n.textContent?.includes(name))!.click();
    open('Dining Room');
    expect(root.querySelector('.bento')?.firstElementChild?.classList.contains('lights-section')).toBe(true);
    expect(root.querySelector('.water-bowl-section h2')?.textContent).toBe('Water bowl');
    expect(root.querySelector('.section-heading > span')?.textContent).toBe('0 on');
    root.querySelector<HTMLButtonElement>('.water-bowl-section .power-toggle')!.click();
    await settle();
    expect(calls).toContainEqual(['switch', 'turn_off', { entity_id: 'switch.water_bowl_powerswitch' }]);
    open('Back Entry');
    expect(root.querySelector('.room-section > .section-heading h2')?.textContent).toBe('Security');
    expect(root.querySelector('.locks-card')?.textContent).toContain('Locked');
    expect(root.querySelector('.water-bowl-section')).toBeNull();
    open('Overview');
    expect(root.querySelector('.room-section')).toBeNull();
    expect(root.querySelector('.locks-card')).not.toBeNull();
  });
});
