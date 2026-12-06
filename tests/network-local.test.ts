import { afterAll, afterEach, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
GlobalRegistrator.register({ url: 'http://localhost/' });
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => document.body.replaceChildren());
const { FlatwhiteNetworkCard } = await import('../src/network');
customElements.define('fw-network-local-test', FlatwhiteNetworkCard);
const settle = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); };
function setup() {
  const card = document.createElement('fw-network-local-test') as FlatwhiteNetworkCard;
  card.setConfig({pi_hole:{switch:'switch.pi_hole',queries:'sensor.queries',blocked_percentage:'sensor.percent',clients:'sensor.clients'},connected_devices:'sensor.devices'});
  const calls: unknown[][] = [];
  const states = Object.fromEntries([['switch.pi_hole','on'],['sensor.queries','1000'],['sensor.percent','27.3'],['sensor.clients','unknown'],['sensor.devices','27']].map(([entity_id,state])=>[entity_id,{entity_id,state,attributes:{}}]));
  const hass = { states, locale: {language:'en-CA'}, connection:{connected:true},callService:async(...args:unknown[])=>{calls.push(args);} };
  document.body.append(card); card.hass = hass;
  return { card, root: card.shadowRoot!, hass, calls };
}
test('Pi-hole counters do not invent internet status and use the native pause service', async () => {
  const {root,calls} = setup();
  expect(root.textContent).toContain('27 devices connected'); expect(root.textContent).not.toContain('Internet down');
  expect(root.querySelector('.speeds')!.textContent).toContain('DNS queries');
  expect(root.querySelector('.speeds')!.textContent).toContain('—');
  expect((root.querySelector('.link') as HTMLElement).hidden).toBe(true);
  (root.querySelector('.pill') as HTMLElement).click(); await settle();
  expect(calls).toEqual([['pi_hole','disable',{entity_id:'switch.pi_hole',duration:'00:05:00'}]]);
});
test('unknown and disconnected Pi-hole controls cannot send commands', () => {
  const {card,root,hass,calls} = setup();
  hass.states['switch.pi_hole'].state='unknown'; card.hass={...hass};
  expect((root.querySelector('.toggle') as HTMLButtonElement).disabled).toBe(true);
  expect((root.querySelector('.pill') as HTMLElement).hidden).toBe(true);
  hass.states['switch.pi_hole'].state='on'; hass.connection.connected=false; card.hass={...hass};
  (root.querySelector('.pill') as HTMLElement).click(); (root.querySelector('.toggle') as HTMLElement).click();
  expect(calls).toEqual([]);
});
