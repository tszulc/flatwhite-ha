import { el, button, connected, emitError, setText, type Hass } from './types';
import css from './pond.css' with { type: 'text' };
import glass from './glass.css' with { type: 'text' };

export interface PondConfig { entity: string; temperature?: string; winter_mode?: string; name?: string; }
export const POND_DEFAULTS = { entity: 'switch.backyard_pond', temperature: 'sensor.pond_outdoor_temperature', winter_mode: 'input_boolean.pond_winter_mode' };

export class FlatwhitePondCard extends HTMLElement {
  private root = this.attachShadow({ mode: 'open' });
  private config: PondConfig = POND_DEFAULTS;
  private data?: Hass;
  private busy = false;
  private card = el('article', 'pond light');
  private name = el('h2');
  private winter = el('p', 'status');
  private temperature = el('div', 'reading');
  private equipment = el('span', 'equipment');
  private state = el('span', 'state');
  private power = button('Turn on pump', 'mdi:power', () => void this.toggle());
  private error = el('p', 'error');

  constructor() {
    super();
    const style = el('style'); style.textContent = css + glass;
    const header = el('header'); header.append(this.name, this.winter);
    const reading = el('section', 'temperature'); reading.append(this.temperature, el('p', 'caption', 'Outdoor temperature'));
    const labels = el('div', 'labels'); labels.append(this.equipment, this.state);
    const control = el('div', 'control'); control.append(labels, this.power);
    this.error.setAttribute('role', 'alert'); this.error.hidden = true;
    this.card.append(header, reading, control, this.error);
    this.root.append(style, this.card);
  }
  static get observedAttributes() { return ['appearance']; }
  attributeChangedCallback() {
    const dark = this.getAttribute('appearance') === 'dark';
    this.card.classList.toggle('dark', dark); this.card.classList.toggle('light', !dark);
  }
  setConfig(config: PondConfig) {
    const merged = { ...POND_DEFAULTS, ...config };
    if (!merged.entity?.startsWith('switch.') || !merged.temperature?.startsWith('sensor.') || !merged.winter_mode?.startsWith('input_boolean.')) throw new Error('Set a pond switch, temperature sensor and winter-mode input_boolean.');
    this.config = merged; this.update();
  }
  set hass(value: Hass) { this.data = value; this.update(); }
  getCardSize() { return 3; }
  static getStubConfig() { return { ...POND_DEFAULTS }; }

  private async toggle() {
    const state = this.data?.states[this.config.entity]?.state;
    if (this.busy || !connected(this.data) || !['on', 'off'].includes(state || '')) return;
    this.busy = true; this.error.hidden = true; this.update();
    try { await this.data!.callService('switch', state === 'on' ? 'turn_off' : 'turn_on', { entity_id: this.config.entity }); }
    catch (err) {
      const message = `The pond didn't respond: ${(err as Error)?.message || 'try again'}`;
      setText(this.error, message); this.error.hidden = false; emitError(this, message);
    } finally { this.busy = false; this.update(); }
  }
  private update() {
    const online = connected(this.data);
    const state = this.data?.states[this.config.entity]?.state;
    const winter = this.data?.states[this.config.winter_mode!]?.state;
    const sensor = this.data?.states[this.config.temperature!];
    const value = sensor?.state.trim();
    const temperature = online && !!value && Number.isFinite(Number(value));
    const unit = sensor?.attributes.unit_of_measurement || this.data?.config?.unit_system?.temperature || '°C';
    const equipment = winter === 'on' ? 'De-icer' : 'Pump';
    const on = state === 'on';
    setText(this.name, this.config.name || 'Pond');
    setText(this.winter, `Winter mode · ${online && winter === 'on' ? 'On' : online && winter === 'off' ? 'Off' : 'Unavailable'}`);
    this.winter.classList.toggle('on', online && winter === 'on');
    setText(this.temperature, temperature ? `${value}${unit}` : '—');
    setText(this.equipment, equipment);
    setText(this.state, online && ['on', 'off'].includes(state || '') ? on ? 'On' : 'Off' : 'Unavailable');
    this.power.disabled = this.busy || !online || !['on', 'off'].includes(state || '');
    const label = `Turn ${on ? 'off' : 'on'} ${equipment.toLowerCase()}`;
    this.power.setAttribute('aria-label', label); this.power.title = label;
    this.power.setAttribute('aria-pressed', String(on)); this.power.classList.toggle('on', on);
  }
}
