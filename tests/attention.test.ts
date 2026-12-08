import {afterAll,expect,test} from 'bun:test';
import {GlobalRegistrator} from '@happy-dom/global-registrator';
GlobalRegistrator.register({url:'http://localhost/'});afterAll(()=>GlobalRegistrator.unregister());
const {attentionItems,validateAttention}=await import('../src/attention');
const ent=(entity_id:string,state:string,device_class?:string)=>({entity_id,state,attributes:{device_class,friendly_name:entity_id}});
const makeHass=()=>({states:Object.fromEntries([
  ent('binary_sensor.leak','on','moisture'),ent('binary_sensor.smoke','off','smoke'),ent('binary_sensor.motion','on','motion'),
  ent('vacuum.robot','error'),ent('lock.front','jammed'),ent('binary_sensor.tank','on'),
].map(e=>[e.entity_id,e])),callService:async()=>undefined});

test('only active hazards and known faults appear; unknown and disconnected are not safe readings',()=>{
  const hass=makeHass();const config={vacuum:'vacuum.robot',humidifier:{entity:'humidifier.home',water_tank_empty:'binary_sensor.tank'}};
  expect(attentionItems(hass,config).map(i=>i.entity)).toEqual(['binary_sensor.leak','lock.front','vacuum.robot','binary_sensor.tank']);
  hass.states['binary_sensor.leak'].state='unavailable';expect(attentionItems(hass,{}).map(i=>i.entity)).not.toContain('binary_sensor.leak');
  expect(attentionItems({...hass,connection:{connected:false}},config)).toEqual([]);
  expect(attentionItems(hass,{...config,attention:{entities:[]}})).toEqual([]);
  expect(attentionItems(hass,{exclude:['binary_sensor.leak','lock.front']})).toEqual([]);
});

test('explicit conditions and names work and malformed configuration is rejected',()=>{
  const hass=makeHass();hass.states['binary_sensor.motion'].state='on';
  const items=attentionItems(hass,{attention:{entities:[{entity:'binary_sensor.motion',name:'Driveway',active_states:['on']}]}});
  expect(items.length).toBe(1);expect(items[0].detail).toBe('Driveway');
  expect(()=>validateAttention({entities:[{entity:'invalid'}]})).toThrow();
  expect(()=>validateAttention({entities:[{entity:'sensor.valid',active_states:'on' as any}]})).toThrow();
});

test('excludes hidden, disabled and excluded-area sources including inferred tank bindings',()=>{
  const hass={...makeHass(),entities:{'binary_sensor.leak':{area_id:'kitchen'},'lock.front':{hidden:true},'humidifier.home':{device_id:'humidifier'},'binary_sensor.tank':{device_id:'humidifier',translation_key:'water_tank_empty'}},areas:{kitchen:{name:'Kitchen'}}};
  expect(attentionItems(hass,{exclude:['kitchen'],humidifier:{entity:'humidifier.home'}}).map(i=>i.entity)).toEqual(['binary_sensor.tank']);
});

test('maintenance uses percentage batteries, deduplicates a device and reuses refill events',()=>{
  const hass={...makeHass(),states:Object.fromEntries([
    {...ent('sensor.lock_battery','12','battery'),attributes:{device_class:'battery',unit_of_measurement:'%',friendly_name:'Front lock'}},
    ent('binary_sensor.lock_battery_low','on','battery'),
    {...ent('sensor.voltage','2.9','battery'),attributes:{device_class:'battery',unit_of_measurement:'V'}},
    {...ent('sensor.bad_battery','unavailable','battery'),attributes:{device_class:'battery',unit_of_measurement:'%'}},
    ent('sensor.dish_salt_lack','present'),ent('sensor.dish_rinse_aid_nearly_empty','confirmed'),
  ].map(e=>[e.entity_id,e])),entities:{'sensor.lock_battery':{device_id:'lock'},'binary_sensor.lock_battery_low':{device_id:'lock'}}};
  const items=attentionItems(hass,{dishwasher:'sensor.dish_operation_state'});
  expect(items.map(i=>i.title)).toEqual(['Low battery · 12%','Salt needs refilling','Rinse aid needs refilling']);
  hass.states['sensor.lock_battery'].state='80';hass.states['binary_sensor.lock_battery_low'].state='off';
  hass.states['sensor.dish_salt_lack'].state='unavailable';hass.states['sensor.dish_rinse_aid_nearly_empty'].state='off';
  expect(attentionItems(hass,{dishwasher:'sensor.dish_operation_state'})).toEqual([]);
});
