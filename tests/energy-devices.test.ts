import { afterAll, afterEach, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
GlobalRegistrator.register({ url: 'http://localhost/' });
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => document.body.replaceChildren());
const { FlatwhiteEnergyCard } = await import('../src/energy');
const { energyFromPreferences } = await import('../src/energy-sources');
const { anchorDay } = await import('../src/energy-range');
customElements.define('fw-energy-devices-test', FlatwhiteEnergyCard);
test('device-only preferences use unique top-level meters and preserve grid precedence', () => {
  const device_consumption = [{stat_consumption:'sensor.tv'}, {stat_consumption:'sensor.pond'}, {stat_consumption:'sensor.tv'}, {stat_consumption:'sensor.child',included_in_stat:'sensor.pond'}];
  const devices=energyFromPreferences({device_consumption})!;
  expect(devices.statistic).toBe('sensor.tv'); expect(devices.statistics).toEqual(['sensor.tv','sensor.pond']); expect(devices.bands).toBe(false);
  const grid=energyFromPreferences({device_consumption,energy_sources:[{type:'grid',flow_from:[{stat_energy_from:'sensor.grid'}]}]})!;
  expect(grid.statistic).toBe('sensor.grid'); expect(grid.statistics).toBeUndefined();
  expect(energyFromPreferences({device_consumption:[]})).toBeUndefined();
});
test('aggregates available changes once per meter without inventing missing readings', async () => {
  const card=document.createElement('fw-energy-devices-test') as any;
  card.setConfig({statistic:'sensor.tv',statistics:['sensor.tv','sensor.pond','sensor.tv'],bands:false});
  let requested: string[]=[];
  card.data={callWS:async(msg:any)=>{requested=msg.statistic_ids;return {
    'sensor.tv':[{start:1000,change:0.2},{start:2000,change:null},{start:4000,change:0},{start:5000,change:-1}],
    'sensor.pond':[{start:1000,change:0.1},{start:3000,change:0.4},{start:2000,change:'unknown'}],
  };}};
  const result=await card.stats('sensor.tv','hour',0,10000);
  expect(requested).toEqual(['sensor.tv','sensor.pond']); expect(result.map((p:any)=>p.start)).toEqual([1000,3000,4000]);
  expect(result[0].change).toBeCloseTo(0.3); expect(result[1].change).toBe(0.4); expect(result[2].change).toBe(0);
});
test('device mode prefers its newest partial or zero-use day without changing delayed grid meters', () => {
  const previous=new Date(2026,11,3).getTime(), latest=new Date(2026,11,5).getTime(), hour=3600000;
  const hours=(day:number,n:number,kwh:number)=>Array.from({length:n},(_,i)=>({start:day+i*hour,change:kwh}));
  for(const value of [0,0.02]){const hourly=[...hours(previous,24,0.1),...hours(latest,12,value)];
    expect(anchorDay(hourly,[])?.day).toBe(previous);expect(anchorDay(hourly,[],true)).toEqual({day:latest,complete:false});}
});
test('device-only totals are labelled and do not show a whole-home flow diagram or comparisons', () => {
  const card=document.createElement('fw-energy-devices-test') as any;
  const config=energyFromPreferences({device_consumption:[{stat_consumption:'sensor.tv'}]})!;
  card.setConfig(config);
  const today=new Date();today.setHours(0,0,0,0);
  card.hourly=[{start:today.getTime(),change:0.2}];card.daily=[{start:today.getTime(),change:0.2}];card.fetchedAt=Date.now();
  card.hass={states:{},callService:async()=>{},callWS:async()=>({})};
  expect(card.nodes.coverage.textContent).toContain('not whole-home consumption');
  expect(card.nodes.gridLabel.textContent).toBe('Monitored devices');
  expect(card.nodes.flowHost.hidden).toBe(true);expect(card.nodes.compare.hidden).toBe(true);
});
