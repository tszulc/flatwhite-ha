import { el, icon, moreInfo, setAttr, setChildren, setStyleProp, setText, type Hass, type Entity } from './types';
import css from './weather.css' with { type: 'text' };
import glass from './glass.css' with { type: 'text' };

/**
 * Weather: now, the next hours, and the week as temperature-range bars on one shared scale
 * (so a warm day visibly sits to the right of a cold one). Forecasts come from
 * weather.get_forecasts and refresh every 30 minutes or when the entity updates.
 * Solar icons and the visible hours also refresh every five minutes.
 */
export interface WeatherConfig { type?: string; entity: string; name?: string; }

interface Forecast { datetime: string; condition?: string; temperature?: number; templow?: number; precipitation?: number; precipitation_probability?: number; wind_speed?: number; }
const ALERT_TYPES = [['warnings', 'warning'], ['watches', 'watch'], ['advisories', 'advisory'], ['statements', 'statement']] as const;
type AlertType = typeof ALERT_TYPES[number][0];
interface AlertItem { title: string; date?: string; }
interface AlertGroup { type: AlertType; label: string; sensor: string; count: number; items: AlertItem[]; }
interface AlertDetail extends AlertItem { text?: string; area?: string; expiry_time?: string; url?: string; }

function weatherNumber(value: unknown) {
  return value != null && String(value).trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : undefined;
}

function precipitation(forecast: Forecast, hourly = false) {
  if (forecast.precipitation != null && Number.isFinite(forecast.precipitation)) {
    return { text: forecast.precipitation >= (hourly ? 0.2 : 0.5) ? (hourly ? forecast.precipitation.toFixed(1) : `${Math.round(forecast.precipitation)} mm`) : '', title: 'Precipitation amount' };
  }
  const chance = forecast.precipitation_probability;
  return { text: chance != null && Number.isFinite(chance) && chance > 0 && chance <= 100 ? `${Math.round(chance)}%` : '', title: 'Chance of precipitation' };
}

const NIGHT_TINT = '#b7c4ff';
const LOOK: Record<string, [string, string, string]> = {
  // condition: [icon, night icon, tint]
  sunny: ['mdi:weather-sunny', 'mdi:weather-night', '#ffb340'],
  'clear-night': ['mdi:weather-night', 'mdi:weather-night', NIGHT_TINT],
  partlycloudy: ['mdi:weather-partly-cloudy', 'mdi:weather-night-partly-cloudy', '#ffb340'],
  cloudy: ['mdi:weather-cloudy', 'mdi:weather-cloudy', '#9aa7b9'],
  fog: ['mdi:weather-fog', 'mdi:weather-fog', '#9aa7b9'],
  rainy: ['mdi:weather-rainy', 'mdi:weather-rainy', '#3d9bff'],
  pouring: ['mdi:weather-pouring', 'mdi:weather-pouring', '#2f7fe0'],
  lightning: ['mdi:weather-lightning', 'mdi:weather-lightning', '#ffcc00'],
  'lightning-rainy': ['mdi:weather-lightning-rainy', 'mdi:weather-lightning-rainy', '#ffcc00'],
  snowy: ['mdi:weather-snowy', 'mdi:weather-snowy', '#9fd4ff'],
  'snowy-rainy': ['mdi:weather-snowy-rainy', 'mdi:weather-snowy-rainy', '#9fd4ff'],
  hail: ['mdi:weather-hail', 'mdi:weather-hail', '#9fd4ff'],
  windy: ['mdi:weather-windy', 'mdi:weather-windy', '#7fd1c7'],
  'windy-variant': ['mdi:weather-windy-variant', 'mdi:weather-windy-variant', '#7fd1c7'],
  exceptional: ['mdi:alert-circle-outline', 'mdi:alert-circle-outline', '#ff6b5a'],
};
const WORDS: Record<string, string> = {
  sunny: 'Sunny', 'clear-night': 'Clear', partlycloudy: 'Partly cloudy', cloudy: 'Cloudy', fog: 'Fog', rainy: 'Rain',
  pouring: 'Heavy rain', lightning: 'Thunder', 'lightning-rainy': 'Thunderstorms', snowy: 'Snow', 'snowy-rainy': 'Sleet',
  hail: 'Hail', windy: 'Windy', 'windy-variant': 'Windy', exceptional: 'Severe weather',
};

/** Temperature colour on an absolute scale, like Apple Weather's range bars. */
function tempColor(t: number) {
  const stops: [number, number[]][] = [[-5, [94, 92, 230]], [3, [90, 200, 250]], [10, [52, 199, 89]], [16, [255, 214, 10]], [22, [255, 159, 10]], [30, [255, 69, 58]]];
  if (t <= stops[0][0]) return `rgb(${stops[0][1]})`;
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i];
    const [t0, c0] = stops[i - 1];
    if (t <= t1) {
      const f = (t - t0) / (t1 - t0);
      return `rgb(${c0.map((v, k) => Math.round(v + (c1[k] - v) * f)).join(',')})`;
    }
  }
  return `rgb(${stops[stops.length - 1][1]})`;
}

function isNight(when?: Date, sun?: Entity) {
  if (sun && ['above_horizon', 'below_horizon'].includes(sun.state)) {
    if (!when || when.getTime() <= Date.now()) return sun.state === 'below_horizon';
    const rising = Date.parse(sun.attributes.next_rising);
    const setting = Date.parse(sun.attributes.next_setting);
    if (Number.isFinite(rising) && Number.isFinite(setting)) {
      // The next rise/set can straddle midnight; compare instants, not browser-local hours.
      const time = when.getTime();
      return rising < setting ? time < rising || time >= setting : time >= setting && time < rising;
    }
    return sun.state === 'below_horizon';
  }
  const hour = (when ?? new Date()).getHours();
  return hour < 7 || hour >= 19;
}

export function weatherLook(condition = '', when?: Date, sun?: Entity) {
  const [day, night, tint] = LOOK[condition] ?? ['mdi:weather-cloudy', 'mdi:weather-cloudy', '#9aa7b9'];
  const atNight = isNight(when, sun);
  return { glyph: atNight ? night : day, tint: atNight && day !== night ? NIGHT_TINT : tint };
}

export class FlatwhiteWeatherCard extends HTMLElement {
  private root = this.attachShadow({ mode: 'open' });
  private config: WeatherConfig = { entity: '' };
  private data?: Hass;
  private nodes: Record<string, HTMLElement> = {};
  private daily: Forecast[] = [];
  private hourly: Forecast[] = [];
  private fetchedFor = '';
  private forecastRequest = 0;
  private nextForecast = { daily: 0, hourly: 0 };
  private timer?: ReturnType<typeof setInterval>;
  private alertSignature = '';
  private alertDetails?: Partial<Record<AlertType, AlertDetail[]>>;
  private alertFetchedAt = 0;
  private alertRequest = 0;
  private alertLoading = false;
  private alertError = false;
  private hoursObserver?: ResizeObserver;
  private updateHourEdges = () => {
    const hours = this.nodes.hours;
    const max = hours.scrollWidth - hours.clientWidth;
    const rtl = getComputedStyle(hours).direction === 'rtl';
    const offset = rtl ? max + hours.scrollLeft : hours.scrollLeft;
    const left = offset > 2;
    const right = max - offset > 2;
    if (left || right) setAttr(hours, 'data-more', left ? right ? 'left right' : 'left' : 'right');
    else if (hours.hasAttribute('data-more')) hours.removeAttribute('data-more');
  };

  private observeHours() {
    if (!this.isConnected || !this.nodes.hours || this.hoursObserver || typeof ResizeObserver === 'undefined') return;
    this.hoursObserver = new ResizeObserver(this.updateHourEdges);
    this.hoursObserver.observe(this.nodes.hours);
  }

  static get observedAttributes() { return ['appearance']; }
  attributeChangedCallback() { this.applyAppearance(); }

  setConfig(config: WeatherConfig) {
    if (!config.entity?.startsWith('weather.')) throw new Error('Select a weather entity.');
    if (config.entity !== this.config.entity) { this.alertSignature = ''; this.resetAlertDetails();
      this.forecastRequest++;
      this.fetchedFor = '';
      this.daily = []; this.hourly = []; }
    this.config = { ...config };
    this.build();
    this.update();
  }
  set hass(value: Hass) { this.data = value; this.update(); }
  get hass() { return this.data as Hass; }
  connectedCallback() { this.build(); this.observeHours(); this.update(); if (!this.timer) this.timer = setInterval(() => this.update(), 5 * 60000); }
  disconnectedCallback() { this.hoursObserver?.disconnect(); this.hoursObserver = undefined; if (this.timer) clearInterval(this.timer); this.timer = undefined; this.resetAlertDetails(); }
  getCardSize() { return 5; }

  private get entity(): Entity | undefined { return this.data?.states[this.config.entity]; }
  private get locale() { return this.data?.locale?.language || navigator.language; }

  private applyAppearance() {
    const card = this.nodes.card;
    if (!card) return;
    const dark = this.getAttribute('appearance') === 'dark';
    card.classList.toggle('dark', dark);
    card.classList.toggle('light', !dark);
  }

  private build() {
    if (this.nodes.card || !this.config.entity) return;
    const style = el('style');
    style.textContent = css + glass;
    const card = el('article', 'weather light');
    this.nodes.card = card;

    const now = el('button', 'now');
    now.type = 'button';
    now.setAttribute('aria-label', 'Open weather details');
    now.addEventListener('click', () => moreInfo(this, this.config.entity));
    this.nodes.glyph = el('span', 'glyph');
    const reading = el('div', 'reading');
    this.nodes.temp = el('span', 'temp');
    this.nodes.cond = el('span', 'cond');
    this.nodes.range = el('span', 'range');
    reading.append(this.nodes.temp, this.nodes.cond, this.nodes.range);
    now.append(this.nodes.glyph, reading);

    this.nodes.facts = el('div', 'facts');
    const alerts = el('details', 'alerts');
    alerts.hidden = true;
    alerts.addEventListener('toggle', () => { if (alerts.open) void this.fetchAlertDetails(); });
    const summary = el('summary', 'alert-summary');
    const alertText = el('span');
    this.nodes.alertHeading = el('strong', 'alert-heading');
    this.nodes.alertHeading.setAttribute('aria-live', 'polite');
    this.nodes.alertCounts = el('span', 'alert-counts');
    alertText.append(this.nodes.alertHeading, this.nodes.alertCounts);
    const chevron = icon('mdi:chevron-down'); chevron.classList.add('alert-chevron');
    summary.append(icon('mdi:alert-outline'), alertText, chevron);
    this.nodes.alertList = el('div', 'alert-list');
    alerts.append(summary, this.nodes.alertList);
    this.nodes.alerts = alerts;
    this.nodes.hours = el('div', 'hours');
    this.nodes.hours.setAttribute('aria-label', 'Next hours');
    this.nodes.hours.addEventListener('scroll', this.updateHourEdges, { passive: true });
    this.observeHours();
    const left = el('div', 'left');
    left.append(now, this.nodes.facts, alerts, this.nodes.hours);

    this.nodes.days = el('div', 'days');
    this.nodes.days.setAttribute('aria-label', 'Next days');

    card.append(left, this.nodes.days);
    this.root.replaceChildren(style, card);
    this.applyAppearance();
  }

  private async fetchForecasts() {
    const e = this.entity;
    if (!e || !this.data?.callWS) return;
    const entity = this.config.entity;
    const key = `${entity}|${e.last_changed ?? ''}`;
    if (key !== this.fetchedFor) {
      this.fetchedFor = key;
      this.forecastRequest++;
      this.nextForecast = { daily: 0, hourly: 0 };
    }
    const request = this.forecastRequest;
    const get = async (type: 'daily' | 'hourly') => {
      if (Date.now() < this.nextForecast[type]) return;
      this.nextForecast[type] = Infinity;
      try {
        const result = await this.data!.callWS!({ type: 'call_service', domain: 'weather', service: 'get_forecasts', service_data: { type }, target: { entity_id: entity }, return_response: true });
        if (request !== this.forecastRequest) return;
        const forecast = result?.response?.[entity]?.forecast;
        if (!Array.isArray(forecast)) throw Error('Missing forecast');
        this[type] = forecast;
        this.nextForecast[type] = Date.now() + 30 * 60000;
      } catch {
        if (request !== this.forecastRequest) return;
        this.nextForecast[type] = Date.now() + 5 * 60000;
      }
    };
    if (Object.values(this.nextForecast).every(time => time > Date.now())) return;
    await Promise.all([get('daily'), get('hourly')]);
    if (request === this.forecastRequest) this.render();
  }

  private update() {
    if (!this.nodes.card || !this.data) return;
    void this.fetchForecasts();
    this.render();
  }

  private resetAlertDetails() {
    this.alertRequest++; this.alertDetails = undefined; this.alertFetchedAt = 0;
    this.alertLoading = false; this.alertError = false;
  }

  private async fetchAlertDetails() {
    const panel = this.nodes.alerts as HTMLDetailsElement;
    const hass = this.data;
    if (!this.isConnected || !panel?.open || panel.hidden || !hass?.callWS || Date.now() - this.alertFetchedAt < 5 * 60000) return;
    const entity = this.config.entity;
    const request = ++this.alertRequest;
    this.alertFetchedAt = Date.now();
    this.alertLoading = true; this.alertError = false;
    this.render();
    try {
      const entry = hass.entities?.[entity]?.config_entry_id ? hass.entities[entity] : await hass.callWS({ type: 'config/entity_registry/get', entity_id: entity });
      if (typeof entry?.config_entry_id !== 'string' || !entry.config_entry_id || entry.platform !== 'environment_canada') throw new Error('Environment Canada entry unavailable');
      const result = await hass.callWS({ type: 'call_service', domain: 'environment_canada', service: 'get_alerts', service_data: { config_entry_id: entry.config_entry_id }, return_response: true });
      if (!result?.response || typeof result.response !== 'object') throw new Error('Alert details unavailable');
      if (this.alertRequest === request && this.config.entity === entity) this.alertDetails = result.response;
    } catch {
      if (this.alertRequest === request) this.alertError = true;
    } finally {
      if (this.alertRequest === request) { this.alertLoading = false; this.render(); }
    }
  }

  private renderAlerts(groups: AlertGroup[]) {
    const n = this.nodes;
    const panel = n.alerts as HTMLDetailsElement;
    const signature = JSON.stringify([this.config.entity, groups]);
    if (signature !== this.alertSignature) {
      this.alertSignature = signature; this.resetAlertDetails();
    }
    if (panel.hidden !== !groups.length) panel.hidden = !groups.length;
    if (!groups.length) panel.open = false;
    setText(n.alertHeading, groups[0]?.items[0]?.title || (groups[0] ? `${groups[0].count} ${groups[0].count === 1 ? groups[0].label : groups[0].type}` : ''));
    setText(n.alertCounts, groups.map(group => `${group.count} ${group.count === 1 ? group.label : group.type}`).join(' · '));
    setAttr(n.alertList, 'aria-busy', String(this.alertLoading));
    setChildren(n.alertList, JSON.stringify([signature, this.locale, this.alertDetails, this.alertLoading, this.alertError]), () => {
      const rows: HTMLElement[] = [];
      const formatTime = (value: string) => Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat(this.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : value;
      for (const group of groups) {
        const details = this.alertDetails?.[group.type];
        const known = Array.isArray(details) ? details.filter(item => item && typeof item.title === 'string') : [];
        const items = group.items.length ? group.items : known.length ? known.slice(0, group.count) : [{ title: `${group.count} ${group.count === 1 ? group.label : group.type}` }];
        for (const item of items) {
          const detail = known.find(value => value.title.trim().toLowerCase() === item.title.trim().toLowerCase());
          const row = el('article', 'alert-item');
          const title = el('button', 'alert-title', item.title); title.type = 'button';
          title.addEventListener('click', () => moreInfo(this, group.sensor));
          row.append(title);
          const date = item.date || detail?.date;
          if (typeof date === 'string' && date) row.append(el('p', 'alert-issued', `Issued ${formatTime(date)}`));
          if (typeof detail?.area === 'string' && detail.area) row.append(el('p', 'alert-area', detail.area));
          if (typeof detail?.text === 'string' && detail.text) row.append(el('p', 'alert-message', detail.text));
          if (typeof detail?.expiry_time === 'string' && detail.expiry_time) row.append(el('p', 'alert-issued', `Expires ${formatTime(detail.expiry_time)}`));
          if (typeof detail?.url === 'string') {
            try {
              const url = new URL(detail.url);
              if (url.protocol === 'https:') {
                const link = el('a', 'alert-source', 'Read Environment Canada alert');
                link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer'; row.append(link);
              }
            } catch { /* Keep the sensor details accessible when a source URL is malformed. */ }
          }
          rows.push(row);
        }
      }
      if (this.alertLoading) rows.push(el('p', 'alert-status', 'Loading alert details…'));
      if (this.alertError) {
        const error = el('div', 'alert-error', 'Additional alert details are unavailable. ');
        const retry = el('button', 'alert-retry', 'Retry'); retry.type = 'button';
        retry.addEventListener('click', () => { this.alertFetchedAt = 0; void this.fetchAlertDetails(); });
        error.append(retry); rows.push(error);
      }
      return rows;
    });
    if (panel.open) void this.fetchAlertDetails();
  }

  private render() {
    const n = this.nodes;
    const e = this.entity;
    if (!n.card) return;
    if (!e) { this.renderAlerts([]); return; }
    const a = e.attributes;
    const device = this.data?.entities?.[this.config.entity]?.device_id;
    const sensors = device ? Object.entries(this.data?.entities || {}).filter(([id, entry]) =>
      id.startsWith('sensor.') && entry.device_id === device && !entry.disabled_by
    ) : [];
    const relatedSensor = (key: string) => {
      const matches = sensors.filter(([id, entry]) =>
        (entry.translation_key === key || id.endsWith('_' + key))
      );
      return matches.length === 1 ? this.data?.states[matches[0][0]] : undefined;
    };
    const uv = a.uv_index ?? relatedSensor('uv_index')?.state;
    const validUV = uv != null && String(uv).trim() !== '' && Number.isFinite(Number(uv)) && Number(uv) >= 0;
    const unit = a.temperature_unit || '°C';
    const sensorTemperature = (sensor?: Entity) => {
      const value = weatherNumber(sensor?.state);
      const from = sensor?.attributes.unit_of_measurement;
      if (value === undefined || !from || from === unit) return value;
      if (from === '°C' && unit === '°F') return value * 9 / 5 + 32;
      if (from === '°F' && unit === '°C') return (value - 32) * 5 / 9;
      return undefined;
    };
    const feelsLike = weatherNumber(a.apparent_temperature) ?? sensorTemperature(relatedSensor('wind_chill')) ?? sensorTemperature(relatedSensor('humidex')) ?? weatherNumber(a.temperature);
    this.renderAlerts(ALERT_TYPES.flatMap(([type, label]) => {
      const sensor = relatedSensor(type);
      const count = weatherNumber(sensor?.state);
      if (!sensor || count === undefined || count <= 0 || !Number.isInteger(count)) return [];
      const items = Object.entries(sensor.attributes).filter(([key, value]) => /^alert_\d+$/.test(key) && typeof value === 'string' && value.trim())
        .sort(([a], [b]) => Number(a.slice(6)) - Number(b.slice(6)))
        .slice(0, count).map(([key, title]) => ({ title: String(title), date: sensor.attributes[`alert_time_${key.slice(6)}`] }));
      return [{ type, label, sensor: sensor.entity_id, count, items }];
    }));
    const now = new Date();
    const sun = this.data?.states['sun.sun'];
    const cond = e.state;
    const lk = weatherLook(cond, undefined, sun);
    setChildren(n.glyph, lk.glyph, () => [icon(lk.glyph)]);
    setStyleProp(n.glyph, '--tint', lk.tint);
    setText(n.temp, Number.isFinite(Number(a.temperature)) ? `${Math.round(Number(a.temperature))}°` : '–');
    setText(n.cond, WORDS[cond] ?? cond.replace(/-/g, ' '));
    const midnight = new Date(now).setHours(0, 0, 0, 0);
    const days = this.daily.filter(d => new Date(d.datetime).getTime() >= midnight).slice(0, 6);
    const today = days.find(d => new Date(d.datetime).toDateString() === now.toDateString());
    setText(n.range, today ? `H ${Math.round(today.temperature ?? 0)}°  L ${Math.round(today.templow ?? 0)}°` : '');

    // Feels like, wind (arrow points where it blows to), humidity, UV.
    const factsKey = JSON.stringify([feelsLike, unit, a.wind_speed, a.wind_bearing, a.wind_speed_unit, a.humidity, validUV ? Number(uv) : null]);
    setChildren(n.facts, factsKey, () => {
      const facts: HTMLElement[] = [];
      if (feelsLike !== undefined) {
        const f = el('span', 'fact');
        f.append(icon('mdi:thermometer'), el('span', '', `Feels like ${Math.round(feelsLike)}${unit}`));
        f.title = 'Feels like'; facts.push(f);
      }
      if (Number.isFinite(Number(a.wind_speed))) {
        const f = el('span', 'fact');
        const arrow = icon('mdi:navigation');
        arrow.style.transform = `rotate(${(Number(a.wind_bearing) || 0) + 180}deg)`;
        f.append(arrow, el('span', '', `${Math.round(Number(a.wind_speed))} ${a.wind_speed_unit || 'km/h'}`));
        f.title = 'Wind';
        facts.push(f);
      }
      if (Number.isFinite(Number(a.humidity))) { const f = el('span', 'fact'); f.append(icon('mdi:water-percent'), el('span', '', `${Math.round(Number(a.humidity))}%`)); f.title = 'Humidity'; facts.push(f); }
      if (validUV) { const f = el('span', 'fact'); f.append(icon('mdi:sun-wireless-outline'), el('span', '', `UV ${Math.round(Number(uv))}`)); f.title = 'UV index'; facts.push(f); }
      return facts;
    });

    // Hours: now plus the next 9.
    const hourFmt = new Intl.DateTimeFormat(this.locale, { hour: '2-digit' });
    const upcoming = this.hourly.filter((h) => new Date(h.datetime).getTime() > now.getTime() - 30 * 60000).slice(0, 10);
    const hoursKey = JSON.stringify([this.locale, upcoming.map(h => [h.datetime, weatherLook(h.condition, new Date(h.datetime), sun), precipitation(h, true), h.temperature])]);
    let hoursChanged = false;
    setChildren(n.hours, hoursKey, () => { hoursChanged = true; return upcoming.map((h, i) => {
      const when = new Date(h.datetime);
      const cell = el('div', 'hour');
      const l = weatherLook(h.condition, when, sun);
      const g = el('span', 'hglyph'); g.style.setProperty('--tint', l.tint); g.append(icon(l.glyph));
      const amount = precipitation(h, true);
      const rain = el('span', 'rain', amount.text); rain.title = amount.title;
      cell.append(el('span', 'htime', i === 0 ? 'Now' : hourFmt.format(when)), g, rain, el('span', 'htemp', `${Math.round(h.temperature ?? 0)}°`));
      return cell;
    }); });
    n.hours.hidden = !upcoming.length;
    if (hoursChanged) this.updateHourEdges();

    // Days: one shared min..max scale across the week.
    const lo = Math.min(...days.map((d) => d.templow ?? d.temperature ?? 0));
    const hi = Math.max(...days.map((d) => d.temperature ?? 0));
    const span = Math.max(1, hi - lo);
    const dayFmt = new Intl.DateTimeFormat(this.locale, { weekday: 'short' });
    const current = Number(a.temperature);
    // The rows change with the forecast; the current temperature only moves today's dot (below).
    const daysKey = JSON.stringify([this.locale, Number.isFinite(current), today?.datetime, days]);
    setChildren(n.days, daysKey, () => days.map(d => {
      const when = new Date(d.datetime);
      const row = el('div', 'day');
      const l = weatherLook(d.condition, new Date(when.setHours(12)));
      const g = el('span', 'dglyph'); g.style.setProperty('--tint', l.tint); g.append(icon(l.glyph));
      const low = d.templow ?? d.temperature ?? 0;
      const high = d.temperature ?? 0;
      const bar = el('span', 'bar');
      const fill = el('span', 'fill');
      fill.style.left = `${((low - lo) / span) * 100}%`;
      fill.style.right = `${100 - ((high - lo) / span) * 100}%`;
      fill.style.background = `linear-gradient(90deg, ${tempColor(low)}, ${tempColor(high)})`;
      bar.append(fill);
      if (d === today && Number.isFinite(current)) {
        bar.append(el('span', 'dot'));
      }
      const amount = precipitation(d);
      const rain = el('span', 'drain', amount.text); rain.title = amount.title;
      row.append(el('span', 'dname', d === today ? 'Today' : dayFmt.format(new Date(d.datetime))), g, rain, el('span', 'dlow', `${Math.round(low)}°`), bar, el('span', 'dhigh', `${Math.round(high)}°`));
      return row;
    }));
    const dot = n.days.querySelector<HTMLElement>('.dot');
    if (dot) {
      setStyleProp(dot, 'left', `${Math.max(0, Math.min(100, ((current - lo) / span) * 100))}%`);
      setAttr(dot, 'title', `Now ${Math.round(current)}°`);
    }
    n.days.hidden = !days.length;
    setAttr(n.card, 'aria-label', `Weather: ${n.temp.textContent}${unit.replace('°', '')}, ${n.cond.textContent}`);
  }
}
