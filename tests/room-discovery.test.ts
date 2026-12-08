import {afterAll,describe,expect,test} from 'bun:test';
import {GlobalRegistrator} from '@happy-dom/global-registrator';
GlobalRegistrator.register({url:'http://localhost/'});
afterAll(()=>GlobalRegistrator.unregister());
const {discover}=await import('../src/discover');

describe('room sensor and thermostat discovery',()=>{
  const makeHass=()=>({
    states:Object.fromEntries([
      ['climate.home','heat',{}],
      ['sensor.temperature','21',{device_class:'temperature',unit_of_measurement:'°C'}],
      ['sensor.humidity','42',{device_class:'humidity',unit_of_measurement:'%'}],
      ['sensor.diagnostic','99',{device_class:'temperature'}],
    ].map(([entity_id,state,attributes])=>[entity_id,{entity_id,state,attributes}])),
    areas:{kitchen:{area_id:'kitchen',name:'Kitchen'}},
    entities:{'climate.home':{device_id:'thermostat'},'sensor.temperature':{area_id:'kitchen'},'sensor.humidity':{device_id:'thermostat'},'sensor.diagnostic':{area_id:'kitchen',entity_category:'diagnostic'}},
    devices:{thermostat:{area_id:'kitchen'}},callService:async()=>undefined,
  });
  test('discovers climate placement and sensor-only rooms, respecting exclusions',()=>{
    const hass=makeHass();const found=discover(hass as any);
    expect(found.thermostat).toEqual({entity:'climate.home'});expect(found.placement?.thermostat).toBe('kitchen');
    expect(found.room_sensors?.map(s=>s.entity)).toEqual(['sensor.temperature','sensor.humidity']);
    expect(found.rooms?.[0].id).toBe('kitchen');
    expect(discover(hass as any,['kitchen']).room_sensors).toBeUndefined();
    expect(discover(hass as any,['climate.home']).thermostat).toBeUndefined();
    delete (hass.states as any)['climate.home'];expect(discover({...hass} as any).rooms?.[0].id).toBe('kitchen');
  });
});
