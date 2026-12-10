import { afterAll, afterEach, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';

// Native stream registration is permanent; isolate it from snapshot and ownership tests.
GlobalRegistrator.register({ url: 'http://localhost/' });
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => document.body.replaceChildren());
const { FlatwhiteCameraCard } = await import('../src/camera');
customElements.define('fw-camera-loader-test', FlatwhiteCameraCard);

  test('loads the native stream on a fresh dashboard and releases it off screen', async () => {
    const before = (window as any).loadCardHelpers;
    let loads = 0;
    (window as any).loadCardHelpers = async () => ({createCardElement: (cfg: any) => {
      loads++; expect(cfg.type).toBe('picture-entity');
      customElements.define('ha-camera-stream', class extends HTMLElement {});
    }});
    try {
      const card = document.createElement('fw-camera-loader-test') as any;
      card.setConfig({entity:'camera.garden'});document.body.append(card);card.visible=true;
      card.hass={states:{'camera.garden':{entity_id:'camera.garden',state:'idle',attributes:{}}},connection:{connected:true},callService:async()=>{}};
      const root=card.shadowRoot;
      for(let i=0;i<8;i++) await Promise.resolve();
      expect(loads).toBe(1); expect(root.querySelector('ha-camera-stream')).not.toBeNull();
      card.hass = card.hass; expect(loads).toBe(1);
      card.visible = false; card.hass = card.hass;
      expect(root.querySelector('ha-camera-stream')).toBeNull();
    } finally { (window as any).loadCardHelpers = before; }
  });
