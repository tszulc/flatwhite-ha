import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium,devices} from 'playwright';
import {serve} from './server.mjs';

const output='artifacts/e2e/home-status';
await mkdir(output,{recursive:true});
const server=await serve();
const browser=await chromium.launch({headless:true});
try {
  for(const [name,options] of [['desktop',{viewport:{width:1280,height:900}}],['phone',devices['Pixel 7']]]){
    const context=await browser.newContext({...options,reducedMotion:'reduce'});const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(server.url+'/?nolens');await page.waitForFunction(()=>window.harness?.ready);
    await page.evaluate(()=>{
      const entity=(entity_id,state,attributes={})=>({entity_id,state,attributes});
      Object.assign(harness.states,{
        'person.test':entity('person.test','home',{friendly_name:'Sam'}),'lock.test':entity('lock.test','unlocked'),
        'light.test':entity('light.test','on',{supported_color_modes:['onoff']}),
        'binary_sensor.test_leak':entity('binary_sensor.test_leak','on',{device_class:'moisture',friendly_name:'Kitchen leak'}),
        'sensor.test_battery':entity('sensor.test_battery','10',{device_class:'battery',unit_of_measurement:'%',friendly_name:'Door sensor'}),
        'sensor.test_temperature':entity('sensor.test_temperature','21.5',{device_class:'temperature',unit_of_measurement:'°C'}),
        'binary_sensor.test_door':{...entity('binary_sensor.test_door','on'),last_changed:new Date(Date.now()-14*60000).toISOString()},
      });
      harness.configure({discover:false,people:['person.test'],locks:[{entity:'lock.test',name:'Front door',room:'kitchen'}],rooms:[{id:'kitchen',name:'Kitchen',icon:'mdi:silverware'}],lights:[{entity:'light.test',name:'Kitchen',room:'kitchen'}],contacts:[{entity:'binary_sensor.test_door',name:'Back door',room:'kitchen'}],room_sensors:[{entity:'sensor.test_temperature',room:'kitchen'}]});
    });
    const home=page.locator('flatwhite-home-card');
    const keys=await home.locator('.activities').evaluate(e=>[...e.children].map(n=>n.dataset.key||'presence'));
    assert.deepEqual(keys.slice(0,5),['presence','locks','attention-binary_sensor.test_leak','attention-sensor.test_battery','lights']);
    assert.match(await home.locator('.rooms-card .room-detail').first().textContent(),/21.5°C/);
    await page.screenshot({path:`${output}/${name}-attention.png`});
    await home.locator('[data-key="attention-binary_sensor.test_leak"]').scrollIntoViewIfNeeded();
    await page.screenshot({path:`${output}/${name}-needs-attention.png`});
    await page.evaluate(()=>harness.patch('binary_sensor.test_leak','off'));
    assert.equal(await home.locator('[data-key="attention-binary_sensor.test_leak"]').count(),0);
    await page.evaluate(()=>harness.patch('light.test','unavailable'));
    assert.match(await home.locator('.summary').textContent(),/1 light unavailable/);
    await home.locator('[aria-label="Open Kitchen"]').click();
    assert.match(await home.locator('.contacts-card').textContent(),/Open · 14 min/);
    assert.equal(await home.locator('.contacts-card .activity-control,.contacts-card .power-toggle').count(),0);
    await page.screenshot({path:`${output}/${name}-room.png`});
    assert.deepEqual(errors,[]);await context.close();console.log(`${name}: attention order, clearing, availability and contacts passed`);
  }
} finally {await browser.close();await server.close();}
