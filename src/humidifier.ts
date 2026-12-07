import { el, button, connected, emitError, readable, setChildren, setText, fillRanges, syncRange, type Hass } from './types';
import css from './humidifier.css' with { type: 'text' };
import glass from './glass.css' with { type: 'text' };

export interface HumidifierConfig { entity: string; name?: string; mist_output?: string; mist_temperature?: string; water_tank_empty?: string; }
interface RegistryItem { entity_id: string; device_id?: string | null; disabled_by?: string | null; translation_key?: string | null; platform?: string; unique_id?: string; }
const NOMA_KEYS = { mist_output: 'vapour_setting', mist_temperature: 'mist_setting', water_tank_empty: 'water_runout' };

export class FlatwhiteHumidifierCard extends HTMLElement {
  private root = this.attachShadow({ mode: 'open' });
  private config: HumidifierConfig = { entity: '' };
  private data?: Hass;
  private registry?: RegistryItem[];
  private registrySource?: unknown;
  private busy = false;
  private card = el('article', 'humidifier light');
  private name = el('h2');
  private status = el('p', 'status');
  private current = el('div', 'reading');
  private power = button('Turn on', 'mdi:power', () => void this.call(this.data?.states[this.config.entity]?.state === 'on' ? 'turn_off' : 'turn_on'));
  private targetLabel = el('span');
  private target = el('input');
  private targetField = el('label', 'field');
  private mode = el('select');
  private modeField = el('label', 'field');
  private details = el('dl', 'details');
  private states = [
    { key: 'mist_output', label: 'Mist output', row: el('div'), value: el('dd') },
    { key: 'mist_temperature', label: 'Mist temperature', row: el('div'), value: el('dd') },
    { key: 'water_tank_empty', label: 'Water tank', row: el('div'), value: el('dd') },
  ] as const;
  private error = el('p', 'error');

  constructor() {
    super();
    const style = el('style'); style.textContent = css + glass;
    const titles = el('div', 'titles'); titles.append(this.name, this.status);
    const header = el('header'); header.append(titles, this.power);
    this.target.type = 'range'; this.target.step = '1'; this.target.setAttribute('aria-label', 'Target humidity');
    this.target.addEventListener('input', () => { syncRange(this.target); setText(this.targetLabel, `Target ${this.target.value}%`); });
    this.target.addEventListener('change', () => {
      const humidity = this.target.valueAsNumber;
      if (Number.isFinite(humidity) && humidity >= Number(this.target.min) && humidity <= Number(this.target.max)) void this.call('set_humidity', { humidity });
    });
    this.targetField.append(this.targetLabel, this.target);
    this.modeField.append(el('span', '', 'Mode'), this.mode);
    this.mode.addEventListener('change', () => {
      if (this.data?.states[this.config.entity]?.attributes.available_modes?.includes(this.mode.value)) void this.call('set_mode', { mode: this.mode.value });
    });
    this.error.setAttribute('role', 'alert'); this.error.hidden = true;
    for (const field of this.states) { field.row.append(el('dt', '', field.label), field.value); this.details.append(field.row); }
    this.card.append(header, this.current, this.targetField, this.modeField, this.details, this.error);
    this.root.append(style, this.card);
  }

  static get observedAttributes() { return ['appearance']; }
  attributeChangedCallback() {
    const dark = this.getAttribute('appearance') === 'dark';
    this.card.classList.toggle('dark', dark); this.card.classList.toggle('light', !dark);
  }
  setConfig(config: HumidifierConfig) {
    if (!config.entity?.startsWith('humidifier.')) throw new Error('Set a humidifier entity, e.g. humidifier.master_bedroom.');
    for (const field of this.states) {
      const domain = field.key === 'water_tank_empty' ? 'binary_sensor.' : 'select.';
      const id = config[field.key];
      if (id && !id.startsWith(domain)) throw new Error(`Set ${field.key} to a ${domain.slice(0, -1)} entity.`);
    }
    this.config = { ...config }; this.update();
  }
  set hass(value: Hass) { this.data = value; void this.loadRegistry(); this.update(); }
  getCardSize() { return 3; }
  static getStubConfig(hass: Hass) { return { entity: Object.keys(hass.states).find(id => id.startsWith('humidifier.')) || 'humidifier.master_bedroom' }; }

  private async loadRegistry() {
    const hass = this.data;
    if (!hass?.callWS) return;
    const source = hass.entities || hass.connection || hass.callWS;
    if (this.registrySource === source) return;
    this.registrySource = source; this.registry = undefined;
    try {
      const registry = await hass.callWS({ type: 'config/entity_registry/list' });
      if (this.registrySource === source && Array.isArray(registry)) this.registry = registry;
    } catch { /* Explicit mappings and frontend registry metadata remain usable. */ }
    if (this.registrySource === source) this.update();
  }

  private bindings() {
    const registry: RegistryItem[] = this.registry || Object.entries(this.data?.entities || {}).map(([entity_id, entry]) => ({ ...entry, entity_id }));
    const device = registry.find(entry => entry.entity_id === this.config.entity)?.device_id;
    const bindings = { ...this.config };
    for (const field of this.states) {
      if (bindings[field.key] !== undefined || !device) continue;
      const domain = field.key === 'water_tank_empty' ? 'binary_sensor.' : 'select.';
      const matches = registry.filter(entry => entry.device_id === device && !entry.disabled_by && entry.entity_id.startsWith(domain) && (
        entry.translation_key === field.key || entry.entity_id.endsWith('_' + field.key) ||
        (entry.platform === 'nomaiq' && entry.unique_id?.startsWith(`nomaiq_${NOMA_KEYS[field.key]}_`))
      ));
      if (matches.length === 1) bindings[field.key] = matches[0].entity_id;
    }
    return bindings;
  }

  private async call(service: string, data: Record<string, unknown> = {}) {
    const entity = this.data?.states[this.config.entity];
    if (this.busy || !connected(this.data) || !entity || !['on', 'off'].includes(entity.state)) return;
    this.busy = true; this.error.hidden = true; this.update();
    try { await this.data!.callService('humidifier', service, { entity_id: this.config.entity, ...data }); }
    catch (err) {
      const message = `The humidifier didn't respond: ${(err as Error)?.message || 'try again'}`;
      setText(this.error, message); this.error.hidden = false; emitError(this, message);
    } finally { this.busy = false; this.update(); }
  }

  private update() {
    const entity = this.data?.states[this.config.entity];
    const a = entity?.attributes || {};
    const online = connected(this.data) && !!entity && ['on', 'off'].includes(entity.state);
    const on = entity?.state === 'on';
    setText(this.name, this.config.name || a.friendly_name || 'Humidifier');
    setText(this.status, !online ? 'Unavailable' : !on ? 'Off' : readable(a.action || 'on'));
    this.power.disabled = !online || this.busy;
    this.power.setAttribute('aria-label', on ? 'Turn off' : 'Turn on'); this.power.title = on ? 'Turn off' : 'Turn on';
    this.power.setAttribute('aria-pressed', String(on)); this.power.classList.toggle('on', on);
    setText(this.current, online && typeof a.current_humidity === 'number' && Number.isFinite(a.current_humidity) ? `${a.current_humidity}%` : '—');
    this.current.setAttribute('aria-label', 'Current humidity');
    this.current.hidden = typeof a.current_humidity !== 'number' || !Number.isFinite(a.current_humidity);
    const bindings = this.bindings();
    for (const field of this.states) {
      const id = bindings[field.key];
      const state = id ? this.data?.states[id]?.state : undefined;
      field.row.hidden = !id;
      let value = state === 'unknown' ? 'Unknown' : state ? readable(state) : 'Unavailable';
      if (field.key === 'water_tank_empty') value = state === 'on' ? 'Empty' : state === 'off' ? 'Not empty' : 'Unknown';
      if (!connected(this.data) || !state || state === 'unavailable') value = 'Unavailable';
      setText(field.value, value);
      field.row.classList.toggle('empty', field.key === 'water_tank_empty' && connected(this.data) && state === 'on');
    }
    this.details.hidden = !this.states.some(field => bindings[field.key]);
    const target = typeof a.humidity === 'number' && Number.isFinite(a.humidity);
    this.targetField.hidden = !target;
    this.target.min = String(a.min_humidity ?? 0); this.target.max = String(a.max_humidity ?? 100);
    if (this.root.activeElement !== this.target) { this.target.value = String(target ? a.humidity : 0); setText(this.targetLabel, target ? `Target ${a.humidity}%` : 'Target humidity'); fillRanges(this.root); }
    this.target.disabled = !online || this.busy;
    const modes: string[] = Array.isArray(a.available_modes) ? a.available_modes.filter((v: unknown) => typeof v === 'string') : [];
    this.modeField.hidden = !(Number(a.supported_features) & 1) || !modes.length;
    setChildren(this.mode, JSON.stringify(modes), () => modes.map(value => { const o = el('option', '', readable(value)); o.value = value; return o; }));
    this.mode.value = a.mode || ''; this.mode.disabled = !online || this.busy;
  }
}
