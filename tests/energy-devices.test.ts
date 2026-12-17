import { afterAll, afterEach, expect, test } from 'bun:test';
import { GlobalRegistrator } from '@happy-dom/global-registrator';
GlobalRegistrator.register({ url: 'http://localhost/' });
afterAll(() => GlobalRegistrator.unregister());
afterEach(() => document.body.replaceChildren());
const { FlatwhiteEnergyCard } = await import('../src/energy');
const { energyFromPreferences } = await import('../src/energy-sources');
const { anchorDay, windowFor } = await import('../src/energy-range');
customElements.define('fw-energy-devices-test', FlatwhiteEnergyCard);

test('device labels use device names and omit meter suffixes without changing amounts', () => {
  const card=document.createElement('fw-energy-devices-test') as any;
  card.setConfig({statistic:'sensor.lights',statistics:['sensor.lights']});
  card.data={states:{'sensor.lights':{attributes:{friendly_name:'Xmas Tree Extra Lights Electric Consumption [Wh]'}}}};
  expect(card.deviceName('sensor.lights')).toBe('Xmas Tree Extra Lights');
  expect(card.deviceReadout({'sensor.lights':.048},(v:number)=>String(v*1000),'Wh')).toBe('\nXmas Tree Extra Lights: 48 Wh');
  card.data.states['sensor.lights'].attributes.friendly_name='65" Neo QLED Total Energy';
  expect(card.deviceName('sensor.lights')).toBe('65" Neo QLED');
  card.data.states['sensor.lights'].attributes.friendly_name='Pond Electric Consumption [kWh]';
  expect(card.deviceName('sensor.lights')).toBe('Pond');
  card.data.entities={'sensor.lights':{device_id:'lights'}};
  card.data.devices={lights:{name:'Original device',name_by_user:'Xmas Tree Extra Lights'}};
  expect(card.deviceName('sensor.lights')).toBe('Xmas Tree Extra Lights');
  card.disconnectedCallback();
});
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
test('device and grid views prefer the newest reported day, with a complete-day opt-out', () => {
  const previous=new Date(2026,11,3).getTime(), latest=new Date(2026,11,5).getTime(), hour=3600000;
  const hours=(day:number,n:number,kwh:number)=>Array.from({length:n},(_,i)=>({start:day+i*hour,change:kwh}));
  for(const value of [0,0.02]){const hourly=[...hours(previous,24,0.1),...hours(latest,12,value)];
    expect(anchorDay(hourly,[])?.day).toBe(latest);expect(anchorDay(hourly,[],false)?.day).toBe(previous);expect(anchorDay(hourly,[],true)).toEqual({day:latest,complete:false});}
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
  expect(card.nodes.flowHost.hidden).toBe(true);
  expect(card.nodes.flowHost.children.length).toBe(0);
  expect(card.nodes.compare.hidden).toBe(true);
  card.disconnectedCallback();
});

test('device breakdown follows the selected period and keeps missing readings distinct from zero', async () => {
  const card=document.createElement('fw-energy-devices-test') as any;
  card.setConfig({statistic:'sensor.tv',statistics:['sensor.tv','sensor.pond','sensor.missing'],bands:false});
  const today=new Date();today.setHours(0,0,0,0);
  card.hourly=[{start:+today,change:0.2,devices:{'sensor.tv':0.15,'sensor.pond':0.05}}];card.daily=[{start:+today,change:0.2}];card.fetchedAt=Date.now();
  const requests: any[]=[];
  card.hass={states:{'sensor.tv':{attributes:{friendly_name:'Television'}}},locale:{language:'en-IE'},callService:async()=>{},callWS:async(msg:any)=>{
    requests.push(msg);
    return {'sensor.tv':[{start:+today,change:0.15}],'sensor.pond':[{start:+today,change:0.05},{start:+today+3600000,change:0}]};
  }};
  const settle=async()=>{for(let i=0;i<10;i++)await Promise.resolve();};
  await settle();
  const totals=()=>card.nodes.deviceLegend.textContent;
  expect(totals()).toBe('Television150 Whsensor.pond50 Whsensor.missingNo reading');
  const segments=card.nodes.hourBars.firstElementChild.querySelectorAll('.seg');
  expect(Number(segments[0].style.flexGrow)).toBeCloseTo(.75);
  expect(Number(segments[1].style.flexGrow)).toBeCloseTo(.25);
  expect(segments[2].hidden).toBe(true);
  expect(card.nodes.hourBars.firstElementChild.getAttribute('aria-label')).toContain('Television: 150 Wh');
  card.selected=+today;card.render();
  expect(card.nodes.readout.querySelector('.readout-value').textContent.split('\n').slice(1)).toEqual(['Television: 150 Wh','sensor.pond: 50 Wh']);
  expect(card.deviceReadout({'sensor.tv':0},String,'Wh')).toBe('');
  expect(card.deviceReadout({'sensor.tv':0,'sensor.pond':.05},(v:number)=>String(v*1000),'Wh')).toBe('\nsensor.pond: 50 Wh');
  expect(totals()).not.toContain('Home consumption');
  for(const view of ['week','month'] as const){
    card.view=view;card.render();await settle();
    const period=windowFor(view,+today,0);
    const request=requests.find(r=>Date.parse(r.start_time)===card.shownRange(+today).from && r.statistic_ids.includes('sensor.missing'));
    expect(request).toBeDefined();
    expect(Date.parse(request.end_time)).toBeLessThanOrEqual(period.to);
    expect(totals()).toContain('Television150 Wh');
    const bar=card.nodes.rangeBars.lastElementChild;
    expect(bar.getAttribute('aria-label')).not.toContain('sensor.missing');
    card.selected=+today;card.render();
    expect(card.nodes.readout.querySelector('.readout-value').textContent.split('\n').slice(1)).toEqual(['Television: 150 Wh','sensor.pond: 50 Wh']);
    expect(Number(bar.querySelector('.stack').children[1].style.flexGrow)).toBeCloseTo(.25);
  }
  card.disconnectedCallback();
});

test('energy units follow the highest bar, including the 5 kWh boundary and range changes', async () => {
  const card=document.createElement('fw-energy-devices-test') as any;
  card.setConfig({statistic:'sensor.tv',statistics:['sensor.tv'],bands:false});
  const today=new Date();today.setHours(0,0,0,0);
  card.hourly=[{start:+today,change:0.6}];card.daily=[{start:+today,change:0.6}];card.fetchedAt=Date.now();
  let peak=5;
  card.hass={states:{},callService:async()=>{},callWS:async()=>({'sensor.tv':[{start:+today,change:peak}]})};
  expect(card.nodes.unit.textContent).toBe('Wh');
  expect(card.nodes.kwh.textContent).toBe('600');
  expect(card.nodes.hourBars.firstElementChild.getAttribute('aria-label')).toContain('600 Wh');
  for(const view of ['week','month'] as const){
    card.view=view;
    const range=card.shownRange(+today);
    for(const value of [5,5.001,0]){
      peak=value;
      await card.windows.load(range.from,range.to,true);
      card.render();
      const unit=value<=5?'Wh':'kWh';
      expect(card.nodes.unit.textContent).toBe(unit);
      expect(card.nodes.kwh.textContent).toBe(value<=5?(value*1000).toLocaleString(card.locale()):'5.0');
      expect(card.nodes.rangeBars.lastElementChild.getAttribute('aria-label')).toContain(unit);
      expect(card.nodes.avg.getAttribute('title')).toContain(unit);
    }
  }
  card.disconnectedCallback();
});

test('an old meter cannot repopulate the summary or a cached window', async () => {
  const card = document.createElement('fw-energy-devices-test') as any;
  const old = Promise.withResolvers<any>();
  const start = Date.now() - 3600000;
  card.setConfig({ statistic: 'sensor.old' });
  card.data = { states: {}, callWS: async (msg: any) => msg.statistic_ids[0] === 'sensor.old'
    ? old.promise : { 'sensor.new': [{start, change: 2}] } };
  const summary = card.refresh();
  const window = card.loadWindow(1, 2);
  card.setConfig({ statistic: 'sensor.new' });
  await card.loadWindow(1, 2);
  old.resolve({ 'sensor.old': [{start, change: 99}] });
  await Promise.all([summary, window]);
  expect(card.hourly[0].change).toBe(2);
  expect(card.cached(1, 2).hourly[0].change).toBe(2);
});
