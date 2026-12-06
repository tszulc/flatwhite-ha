import { el, button, connected, emitError, moreInfo, readable, setChildren, setText, type Hass } from './types';
import css from './thermostat.css' with { type: 'text' };
import glass from './glass.css' with { type: 'text' };

export interface ThermostatConfig { entity: string; name?: string; }
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const modeLabel = (mode: string) => mode === 'heat_cool' ? 'Heat / cool' : readable(mode);

export class FlatwhiteThermostatCard extends HTMLElement {
  private root = this.attachShadow({ mode: 'open' });
  private config: ThermostatConfig = { entity: '' };
  private data?: Hass;
  private nodes: Record<string, HTMLElement> = {};
  private busy = false;

  static get observedAttributes() { return ['appearance']; }
  attributeChangedCallback() { this.applyAppearance(); }
  setConfig(config: ThermostatConfig) {
    if (!config.entity?.startsWith('climate.')) throw new Error('Select a climate entity for the thermostat.');
    this.config = { ...config };
    this.build(); this.update();
  }
  set hass(value: Hass) { this.data = value; this.update(); }
  get hass() { return this.data as Hass; }
  connectedCallback() { this.build(); this.update(); }
  getCardSize() { return 5; }
  getGridOptions() { return { columns: 12, rows: 5, min_columns: 6 }; }
  private get climate() { return this.data?.states[this.config.entity]; }
  private get available() { return !!this.climate && !['unknown', 'unavailable'].includes(this.climate.state) && connected(this.data); }
  private get rangeMode() {
    const a = this.climate?.attributes ?? {};
    return this.climate?.state === 'heat_cool' || (!finite(a.temperature) && finite(a.target_temp_low) && finite(a.target_temp_high));
  }
  private applyAppearance() {
    const dark = this.getAttribute('appearance') === 'dark';
    this.nodes.card?.classList.toggle('dark', dark);
    this.nodes.card?.classList.toggle('light', !dark);
  }
  private build() {
    if (this.nodes.card || !this.config.entity) return;
    const style = el('style'); style.textContent = css + glass;
    const card = el('article', 'thermostat light'); this.nodes.card = card;
    const head = el('header'); const titles = el('div', 'titles');
    this.nodes.name = el('h2'); this.nodes.status = el('p', 'status');
    titles.append(this.nodes.name, this.nodes.status);
    head.append(titles, button('Open thermostat details', 'mdi:tune-variant', () => moreInfo(this, this.config.entity)));
    const reading = el('div', 'reading');
    this.nodes.current = el('div', 'current');
    this.nodes.humidity = el('div', 'humidity');
    reading.append(el('span', 'eyebrow', 'Indoors'), this.nodes.current, this.nodes.humidity);
    const targets = el('div', 'targets'); this.nodes.targets = targets;
    for (const [key, label] of [['temperature', 'Target'], ['target_temp_low', 'Heat to'], ['target_temp_high', 'Cool to']]) {
      const row = el('div', 'target'); this.nodes[key] = row;
      const value = el('div', 'target-value');
      this.nodes[key + 'Value'] = el('strong'); value.append(el('span', '', label), this.nodes[key + 'Value']);
      const down = button('Decrease ' + label.toLowerCase() + ' temperature', 'mdi:minus', () => void this.adjust(key, -1), 'round');
      const up = button('Increase ' + label.toLowerCase() + ' temperature', 'mdi:plus', () => void this.adjust(key, 1), 'round');
      this.nodes[key + 'Down'] = down; this.nodes[key + 'Up'] = up;
      row.append(down, value, up); targets.append(row);
    }
    const controls = el('div', 'controls');
    for (const [key, label, service, field] of [
      ['hvac', 'Mode', 'set_hvac_mode', 'hvac_mode'],
      ['preset', 'Preset', 'set_preset_mode', 'preset_mode'],
      ['fan', 'Fan', 'set_fan_mode', 'fan_mode'],
    ]) {
      const wrap = el('label', 'control'); wrap.append(el('span', '', label));
      const select = el('select', 'source'); select.setAttribute('aria-label', label);
      select.addEventListener('change', () => {
        const options = this.climate?.attributes[key + '_modes'];
        if (Array.isArray(options) && options.includes(select.value)) void this.call(service, { [field]: select.value });
        this.update();
      });
      this.nodes[key] = select; this.nodes[key + 'Wrap'] = wrap;
      wrap.append(select); controls.append(wrap);
    }
    this.nodes.error = el('p', 'error'); this.nodes.error.setAttribute('role', 'alert'); this.nodes.error.hidden = true;
    card.append(head, reading, targets, controls, this.nodes.error);
    this.root.replaceChildren(style, card); this.applyAppearance();
  }
  private canAdjust(key: string, direction: number) {
    if (!this.available || this.busy || this.climate?.state === 'off') return false;
    const a = this.climate!.attributes;
    if (!(Number(a.supported_features) & (key === 'temperature' ? 1 : 2))) return false;
    if (!finite(a[key]) || !finite(a.min_temp) || !finite(a.max_temp)) return false;
    const step = finite(a.target_temp_step) && a.target_temp_step > 0 ? a.target_temp_step : 0.5;
    const next = Math.round((a[key] + direction * step) * 1000) / 1000;
    if (next < a.min_temp || next > a.max_temp) return false;
    if (key !== 'temperature') {
      if (!finite(a.target_temp_low) || !finite(a.target_temp_high)) return false;
      if (key === 'target_temp_low' && next > a.target_temp_high || key === 'target_temp_high' && next < a.target_temp_low) return false;
    }
    return true;
  }
  private adjust(key: string, direction: number) {
    if (!this.canAdjust(key, direction)) return;
    const a = this.climate!.attributes;
    const step = finite(a.target_temp_step) && a.target_temp_step > 0 ? a.target_temp_step : 0.5;
    const next = Math.round((a[key] + direction * step) * 1000) / 1000;
    return this.call('set_temperature', this.rangeMode ? { target_temp_low: a.target_temp_low, target_temp_high: a.target_temp_high, [key]: next } : { temperature: next });
  }
  private async call(service: string, extra: Record<string, unknown>) {
    if (!this.available || this.busy) return;
    this.busy = true; setText(this.nodes.error, ''); this.nodes.error.hidden = true; this.update();
    try { await this.data!.callService('climate', service, { entity_id: this.config.entity, ...extra }); }
    catch (err) {
      const message = 'The thermostat did not respond: ' + ((err as Error)?.message || 'try again');
      setText(this.nodes.error, message); this.nodes.error.hidden = false; emitError(this, message);
    } finally { this.busy = false; this.update(); }
  }
  private update() {
    if (!this.nodes.card || !this.data) return;
    const n = this.nodes, entity = this.climate, a = entity?.attributes ?? {};
    const unit = a.temperature_unit || this.data.config?.unit_system?.temperature || '°C';
    const temp = (value: unknown) => finite(value) ? value.toLocaleString(this.data?.locale?.language, { maximumFractionDigits: 1 }) + unit : '—';
    setText(n.name, this.config.name || 'Thermostat');
    setText(n.status, !connected(this.data) ? 'Disconnected' : !this.available ? 'Unavailable' : entity!.state === 'off' ? 'Off' : [readable(a.hvac_action || entity!.state), modeLabel(entity!.state)].filter((v, i, arr) => arr.indexOf(v) === i).join(' · '));
    n.card.classList.toggle('heating', this.available && a.hvac_action === 'heating');
    n.card.classList.toggle('cooling', this.available && a.hvac_action === 'cooling');
    setText(n.current, this.available ? temp(a.current_temperature) : '—');
    n.current.setAttribute('aria-label', 'Current temperature ' + n.current.textContent);
    n.humidity.hidden = !this.available || !finite(a.current_humidity);
    setText(n.humidity, finite(a.current_humidity) ? a.current_humidity + '% humidity' : '');
    n.targets.hidden = entity?.state === 'off';
    for (const key of ['temperature', 'target_temp_low', 'target_temp_high']) {
      n[key].hidden = (key === 'temperature') === this.rangeMode;
      setText(n[key + 'Value'], this.available ? temp(a[key]) : '—');
      (n[key + 'Down'] as HTMLButtonElement).disabled = !this.canAdjust(key, -1);
      (n[key + 'Up'] as HTMLButtonElement).disabled = !this.canAdjust(key, 1);
    }
    for (const [key, value, flag] of [['hvac', entity?.state, 0], ['preset', a.preset_mode, 16], ['fan', a.fan_mode, 8]] as const) {
      const options: string[] = Array.isArray(a[key + '_modes']) ? a[key + '_modes'].filter((v: unknown) => typeof v === 'string') : [];
      const select = n[key] as HTMLSelectElement;
      n[key + 'Wrap'].hidden = !options.length || !!flag && !(Number(a.supported_features) & flag);
      setChildren(select, JSON.stringify(options), () => options.map(v => { const option = el('option', '', key === 'hvac' ? modeLabel(v) : readable(v)); option.value = v; return option; }));
      select.value = options.includes(value) ? value : '';
      select.disabled = !this.available || this.busy;
    }
  }
}
