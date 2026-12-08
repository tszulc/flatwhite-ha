import {expect,test} from 'bun:test';
import {contactState,openDuration} from '../src/contacts';

test('contact duration uses a valid open timestamp and never implies freshness',()=>{
  const now=Date.parse('2026-12-08T12:00:00Z');
  const entity={entity_id:'binary_sensor.door',state:'on',attributes:{},last_changed:'2026-12-08T10:46:00Z'};
  const hass={states:{[entity.entity_id]:entity},callService:async()=>undefined};
  expect(contactState(hass,entity.entity_id)).toBe('Open');expect(openDuration(hass,entity.entity_id,now)).toBe('1h 14m');
  entity.last_changed='invalid';expect(openDuration(hass,entity.entity_id,now)).toBe('');
  entity.last_changed='2026-12-09T12:00:00Z';expect(openDuration(hass,entity.entity_id,now)).toBe('');
  entity.state='off';expect(contactState(hass,entity.entity_id)).toBe('Closed');expect(openDuration(hass,entity.entity_id,now)).toBe('');
  expect(contactState({...hass,connection:{connected:false}},entity.entity_id)).toBe('Unavailable');
  expect(contactState(hass,'binary_sensor.missing')).toBe('Unavailable');
});

test('garage covers are read-only statuses without a misleading open duration',()=>{
  const hass={states:{'cover.garage':{entity_id:'cover.garage',state:'closing',attributes:{},last_changed:'2026-12-08T10:00:00Z'}},callService:async()=>undefined};
  expect(contactState(hass,'cover.garage')).toBe('Closing');expect(openDuration(hass,'cover.garage')).toBe('');
});
