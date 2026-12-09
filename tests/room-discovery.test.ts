import {afterAll,describe,expect,test} from 'bun:test';
import {GlobalRegistrator} from '@happy-dom/global-registrator';
GlobalRegistrator.register({url:'http://localhost/'});
afterAll(()=>GlobalRegistrator.unregister());
const {discover,fetchLightNameOverrides}=await import('../src/discover');

describe('room sensor and thermostat discovery',()=>{
  test('lights prefer confirmed overrides over device-prefixed friendly names',async()=>{
    const names=['Xmas House Lights','Yard Xmas Lights'];
    const ids=['light.house','light.yard'];
    const hass={
      states:Object.fromEntries(ids.map((id,i)=>[id,{entity_id:id,state:'off',attributes:{friendly_name:`Socket ${i+1} ${names[i]}`}}])),
      entities:Object.fromEntries(ids.map((id,i)=>[id,{area_id:'front_yard',name:names[i]}])),
      areas:{front_yard:{area_id:'front_yard',name:'Frontyard'}},callService:async()=>undefined,
    };
    const callWS=async(message:Record<string,unknown>)=>{
      expect(message).toEqual({type:'config/entity_registry/get_entries',entity_ids:ids});
      return {'light.house':{name:names[0]},'light.yard':{name:names[1]}};
    };
    const initial=discover(hass).lights?.map(l=>l.name);
    expect(initial).toEqual(['Socket 1 Xmas House Lights','Socket 2 Yard Xmas Lights']);
    const overrides=await fetchLightNameOverrides({...hass,callWS});
    expect(discover(hass,[],undefined,overrides).lights?.map(l=>l.name)).toEqual(names);
    const unavailable=await fetchLightNameOverrides({...hass,callWS:async()=>{throw new Error('unavailable');}});
    expect(discover(hass,[],undefined,unavailable).lights?.map(l=>l.name)).toEqual(initial);
    expect(discover({...hass,entities:{'light.house':{area_id:'front_yard'},'light.yard':{area_id:'front_yard',name:''}}}).lights?.map(l=>l.name)).toEqual(['Socket 1 Xmas House Lights','Socket 2 Yard Xmas Lights']);
  });
  test('keeps ordinary lights with an integration default distinct and preserves their icons',async()=>{
    const hass={
      states:{
        'light.chandelier':{entity_id:'light.chandelier',state:'off',attributes:{friendly_name:'Dining Room Chandelier Light'}},
        'light.floor_lamp':{entity_id:'light.floor_lamp',state:'off',attributes:{friendly_name:'Dining Room Floor Lamp'}},
      },
      entities:{'light.chandelier':{area_id:'dining',name:'Light'},'light.floor_lamp':{area_id:'dining',name:'Light'}},
      areas:{dining:{area_id:'dining',name:'Dining Room'}},callService:async()=>undefined,
    };
    const overrides=await fetchLightNameOverrides({...hass,callWS:async()=>({
      'light.chandelier':{name:null,original_name:'Light'},
      'light.floor_lamp':{name:'',original_name:'Light'},
    })});
    expect(discover(hass,[],undefined,overrides).lights?.map(({name,icon})=>({name,icon}))).toEqual([
      {name:'Chandelier Light',icon:'mdi:ceiling-light-outline'},
      {name:'Floor Lamp',icon:'mdi:floor-lamp-outline'},
    ]);
  });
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
    expect(found.room_sensors?.map(s=>s.entity)).toEqual(['sensor.temperature']);
    expect(found.rooms?.[0].id).toBe('kitchen');
    expect(discover(hass as any,['kitchen']).room_sensors).toBeUndefined();
    expect(discover(hass as any,['climate.home']).thermostat).toBeUndefined();
    delete (hass.states as any)['climate.home'];expect(discover({...hass} as any).rooms?.[0].id).toBe('kitchen');
  });
  test('boiler temperatures are not guessed to be ambient readings, even if their switch is excluded',()=>{
    const hass=makeHass();Object.assign(hass.states,{'switch.espresso':{entity_id:'switch.espresso',state:'on',attributes:{}},'sensor.boiler':{entity_id:'sensor.boiler',state:'95',attributes:{device_class:'temperature',unit_of_measurement:'°C'}}});
    Object.assign(hass.entities,{'switch.espresso':{device_id:'espresso'},'sensor.boiler':{device_id:'espresso'}});Object.assign(hass.devices,{espresso:{area_id:'kitchen'}});
    expect(discover(hass as any,['switch.espresso']).room_sensors?.map(s=>s.entity)).toEqual(['sensor.temperature']);
  });
  test('contacts discover independently of lights and create their own rooms',()=>{
    const hass=makeHass();hass.states={
      'binary_sensor.back':{entity_id:'binary_sensor.back',state:'on',attributes:{device_class:'door',friendly_name:'Back door'}},
      'cover.garage':{entity_id:'cover.garage',state:'closed',attributes:{device_class:'garage'}},
      'binary_sensor.motion':{entity_id:'binary_sensor.motion',state:'on',attributes:{device_class:'motion'}},
    } as any;
    hass.entities={'binary_sensor.back':{area_id:'kitchen'}} as any;
    expect(discover(hass as any).contacts?.map(c=>c.entity)).toEqual(['binary_sensor.back','cover.garage']);
    expect(discover(hass as any).rooms?.[0].id).toBe('kitchen');
    expect(discover(hass as any,['kitchen']).contacts?.map(c=>c.entity)).toEqual(['cover.garage']);
  });
});
