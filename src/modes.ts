import { el, icon, button, connected, emitError, setText, setAttr, type Hass } from './types';
import css from './modes.css' with { type: 'text' };
import glass from './glass.css' with { type: 'text' };

export interface HomeMode { entity: string; name?: string; }
export interface ModesConfig { entities: HomeMode[]; name?: string; }

export class FlatwhiteModesCard extends HTMLElement {
  private root = this.attachShadow({ mode: 'open' });
  private card = el('article', 'home-modes light');
  private heading = el('h2');
  private summary = el('span', 'summary');
  private list = el('div', 'list');
  private error = el('p', 'error');
  private data?: Hass;
  private busy = new Set<string>();
  private rows: { config: HomeMode; row: HTMLElement; glyph: HTMLElement; name: HTMLElement; state: HTMLElement; toggle: HTMLButtonElement }[] = [];

  constructor() {
    super();
    const style = el('style'); style.textContent = css + glass;
    this.error.setAttribute('role', 'alert'); this.error.hidden = true;
    const head = el('div', 'head'); head.append(this.heading, this.summary);
    this.card.append(head, this.list, this.error); this.root.append(style, this.card);
  }
  static get observedAttributes() { return ['appearance']; }
  attributeChangedCallback() {
    const dark = this.getAttribute('appearance') === 'dark';
    this.card.classList.toggle('dark', dark); this.card.classList.toggle('light', !dark);
  }
  setConfig(config: ModesConfig) {
    if (!Array.isArray(config.entities) || config.entities.some(m => !m || typeof m.entity !== 'string' || !/^input_boolean\.[a-z0-9_]+$/.test(m.entity))) throw new Error('Set entities to a list of input_boolean home modes.');
    setText(this.heading, config.name || 'Home Modes');
    this.rows = config.entities.map(config => {
      const row = el('div', 'control');
      const tile = el('span', 'mode-icon'); const glyph = icon('mdi:home-outline'); tile.append(glyph); tile.setAttribute('aria-hidden', 'true');
      const labels = el('div', 'labels'); const name = el('span', 'name'); const state = el('span', 'state');
      const toggle = button('Toggle mode', 'mdi:power', () => void this.toggle(config.entity));
      labels.append(name, state); row.append(tile, labels, toggle);
      return { config, row, glyph, name, state, toggle };
    });
    this.list.replaceChildren(...this.rows.map(r => r.row)); this.update();
  }
  set hass(value: Hass) { this.data = value; this.update(); }
  getCardSize() { return 3; }
  static getStubConfig() { return { entities: [{ entity: 'input_boolean.away_mode' }] }; }

  private async toggle(id: string) {
    const state = this.data?.states[id]?.state;
    if (this.busy.has(id) || !connected(this.data) || !['on', 'off'].includes(state || '')) return;
    this.busy.add(id); this.error.hidden = true; this.update();
    try { await this.data!.callService('input_boolean', state === 'on' ? 'turn_off' : 'turn_on', { entity_id: id }); }
    catch (err) {
      const message = `The mode didn't respond: ${(err as Error)?.message || 'try again'}`;
      setText(this.error, message); this.error.hidden = false; emitError(this, message);
    } finally { this.busy.delete(id); this.update(); }
  }
  private update() {
    let active = 0;
    for (const { config, row, glyph, name, state, toggle } of this.rows) {
      const entity = this.data?.states[config.entity];
      const label = config.name || entity?.attributes.friendly_name || config.entity.split('.')[1].replace(/_/g, ' ');
      const available = connected(this.data) && ['on', 'off'].includes(entity?.state || '');
      const on = available && entity?.state === 'on';
      if (on) active++;
      row.classList.toggle('on', on); setAttr(glyph, 'icon', entity?.attributes.icon || 'mdi:home-outline');
      setText(name, label); setText(state, available ? on ? 'On' : 'Off' : 'Unavailable');
      toggle.disabled = !available || this.busy.has(config.entity);
      toggle.setAttribute('aria-pressed', String(on)); toggle.classList.toggle('on', on);
      toggle.setAttribute('aria-label', `Turn ${on ? 'off' : 'on'} ${label}`); toggle.title = toggle.getAttribute('aria-label')!;
    }
    setText(this.summary, `${active} active`);
  }
}
