import { el, button, connected, emitError, readable, setChildren, setText, fillRanges, syncRange, type Hass } from './types';
import css from './humidifier.css' with { type: 'text' };
import glass from './glass.css' with { type: 'text' };

export interface HumidifierConfig { entity: string; name?: string; mist_output?: string; mist_temperature?: string; water_tank_empty?: string; }
interface RegistryItem { entity_id: string; device_id?: string | null; disabled_by?: string | null; translation_key?: string | null; platform?: string; unique_id?: string; }
const NOMA_KEYS = { mist_output: 'vapour_setting', mist_temperature: 'mist_setting', water_tank_empty: 'water_runout' };

const BINDING_KEYS = Object.keys(NOMA_KEYS) as (keyof typeof NOMA_KEYS)[];

export function humidifierBindings(config:HumidifierConfig,hass?:Hass,registry?:RegistryItem[]) {
    const entries: RegistryItem[] = registry || Object.entries(hass?.entities || {}).map(([entity_id, entry]) => ({ ...entry, entity_id }));
    const device = entries.find(entry => entry.entity_id === config.entity)?.device_id;
    const bindings = { ...config };
    for (const key of BINDING_KEYS) {
      if (bindings[key] !== undefined || !device) continue;
      const domain = key === 'water_tank_empty' ? 'binary_sensor.' : 'select.';
      const matches = entries.filter(entry => entry.device_id === device && !entry.disabled_by && entry.entity_id.startsWith(domain) && (
        entry.translation_key === key || entry.entity_id.endsWith('_' + key) ||
        (entry.platform === 'nomaiq' && entry.unique_id?.startsWith(`nomaiq_${NOMA_KEYS[key]}_`))
      ));
      if (matches.length === 1) bindings[key] = matches[0].entity_id;
    }
    return bindings;
}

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
  private details = el('div', 'details');
  private states = [
    { key: 'mist_output', label: 'Output', row: el('label', 'field mist'), value: el('select') },
    { key: 'mist_temperature', label: 'Temperature', row: el('label', 'field mist'), value: el('select') },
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
    this.details.append(this.modeField);
    this.mode.addEventListener('change', () => {
      if (this.data?.states[this.config.entity]?.attributes.available_modes?.includes(this.mode.value)) void this.call('set_mode', { mode: this.mode.value });
    });
    this.error.setAttribute('role', 'alert'); this.error.hidden = true;
    for (const field of this.states) {
      field.row.append(el('span', '', field.label), field.value); this.details.append(field.row);
      field.value.addEventListener('change', () => {
        const id = this.bindings()[field.key];
        const entity = id ? this.data?.states[id] : undefined;
        if (!field.value.disabled && entity?.attributes.options?.includes(field.value.value)) void this.call('select_option', { option: field.value.value }, id);
        this.update();
      });
    }
    this.card.append(header, this.current, this.targetField, this.details, this.error);
    this.root.append(style, this.card);
  }

  static get observedAttributes() { return ['appearance']; }
  attributeChangedCallback() {
    const dark = this.getAttribute('appearance') === 'dark';
    this.card.classList.toggle('dark', dark); this.card.classList.toggle('light', !dark);
  }
  setConfig(config: HumidifierConfig) {
    if (!config.entity?.startsWith('humidifier.')) throw new Error('Set a humidifier entity, e.g. humidifier.master_bedroom.');
    for (const key of BINDING_KEYS) {
      const domain = key === 'water_tank_empty' ? 'binary_sensor.' : 'select.';
      const id = config[key];
      if (id && !id.startsWith(domain)) throw new Error(`Set ${key} to a ${domain.slice(0, -1)} entity.`);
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

  private bindings() { return humidifierBindings(this.config,this.data,this.registry); }

  private async call(service: string, data: Record<string, unknown> = {}, entityId = this.config.entity) {
    const entity = this.data?.states[this.config.entity];
    if (this.busy || !connected(this.data) || !entity || !['on', 'off'].includes(entity.state)) return;
    this.busy = true; this.error.hidden = true; this.update();
    try { await this.data!.callService(entityId.split('.')[0], service, { entity_id: entityId, ...data }); }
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
    const bindings = this.bindings();
    const tank = bindings.water_tank_empty ? this.data?.states[bindings.water_tank_empty]?.state : undefined;
    const tankStatus = !connected(this.data) ? '' : tank === 'on' ? 'Empty' : tank === 'off' ? 'Full' : '';
    setText(this.status, [!online ? 'Unavailable' : !on ? 'Off' : readable(a.action || 'on'), tankStatus].filter(Boolean).join(' · '));
    this.status.classList.toggle('empty', connected(this.data) && tank === 'on');
    this.power.disabled = !online || this.busy;
    this.power.setAttribute('aria-label', on ? 'Turn off' : 'Turn on'); this.power.title = on ? 'Turn off' : 'Turn on';
    this.power.setAttribute('aria-pressed', String(on)); this.power.classList.toggle('on', on);
    const sensor = this.data?.states['sensor.thermostat_humidity'];
    const humidity = sensor ? (sensor.state.trim() ? Number(sensor.state) : NaN) : a.current_humidity;
    const hasHumidity = typeof humidity === 'number' && Number.isFinite(humidity);
    setText(this.current, connected(this.data) && hasHumidity ? `${humidity}%` : '—');
    this.current.setAttribute('aria-label', 'Current humidity');
    this.current.hidden = !sensor && !hasHumidity;
    for (const field of this.states) {
      const id = bindings[field.key];
      const entity = id ? this.data?.states[id] : undefined;
      const available = !!entity && !['unknown', 'unavailable'].includes(entity.state);
      const options: string[] = Array.isArray(entity?.attributes.options) ? entity.attributes.options.filter((v: unknown) => typeof v === 'string') : [];
      const values = available ? options : [''];
      field.row.hidden = !id;
      setChildren(field.value, JSON.stringify([values, available, entity?.state === 'unknown']), () => values.map(value => {
        const option = el('option', '', available ? readable(value) : entity?.state === 'unknown' ? 'Unknown' : 'Unavailable'); option.value = value; return option;
      }));
      field.value.value = available ? entity.state : '';
      field.value.disabled = !online || this.busy || !available || !options.length;
    }
    const target = typeof a.humidity === 'number' && Number.isFinite(a.humidity);
    this.targetField.hidden = !target;
    this.target.min = String(a.min_humidity ?? 0); this.target.max = String(a.max_humidity ?? 100);
    if (this.root.activeElement !== this.target) { this.target.value = String(target ? a.humidity : 0); setText(this.targetLabel, target ? `Target ${a.humidity}%` : 'Target humidity'); fillRanges(this.root); }
    this.target.disabled = !online || this.busy;
    const modes: string[] = Array.isArray(a.available_modes) ? a.available_modes.filter((v: unknown) => typeof v === 'string') : [];
    this.modeField.hidden = !(Number(a.supported_features) & 1) || !modes.length;
    this.details.hidden = this.modeField.hidden && !this.states.some(field => bindings[field.key]);
    setChildren(this.mode, JSON.stringify(modes), () => modes.map(value => { const o = el('option', '', readable(value)); o.value = value; return o; }));
    this.mode.value = a.mode || ''; this.mode.disabled = !online || this.busy;
  }
}
