import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium,devices} from 'playwright';
import {serve} from './server.mjs';

const output='artifacts/e2e/camera-navigation';await mkdir(output,{recursive:true});
const server=await serve();const browser=await chromium.launch({headless:true});
try{
  for(const [name,options] of [['desktop',{viewport:{width:1280,height:900}}],['phone',devices['Pixel 7']]]){
    const context=await browser.newContext({...options,reducedMotion:'reduce'});const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(server.url+'/?nolens');await page.waitForFunction(()=>window.harness?.ready);
    await page.evaluate(()=>{
      const entity=(entity_id,state,attributes={})=>({entity_id,state,attributes});
      for(const id of ['one','two'])Object.assign(harness.states,{[`camera.${id}`]:entity(`camera.${id}`,'idle',{access_token:id}),[`switch.${id}_privacy`]:entity(`switch.${id}_privacy`,'off'),[`binary_sensor.${id}_motion`]:entity(`binary_sensor.${id}_motion`,'on')});
      harness.states['light.test']=entity('light.test','on',{supported_color_modes:['onoff']});
      harness.configure({discover:false,rooms:[{id:'kitchen',name:'Kitchen',icon:'mdi:silverware'}],lights:[{entity:'light.test',name:'Kitchen',room:'kitchen'}],camera:{entity:'camera.one',prefix:'one',name:'First',events:['binary_sensor.one_motion'],cameras:[{entity:'camera.one',prefix:'one',name:'First',events:['binary_sensor.one_motion']},{entity:'camera.two',prefix:'two',name:'Second',events:['binary_sensor.two_motion']}]},placement:{camera:'kitchen'},customise:{overview:{hidden:['lights']}}});
    });
    const home=page.locator('flatwhite-home-card');const camera=()=>home.locator('flatwhite-camera-card');
    await camera().locator('.camera-picker').selectOption('camera.two');
    assert.equal(await camera().locator('h2').textContent(),'Second');
    await camera().locator('.snapshot').waitFor({state:'attached'});assert.match(await camera().locator('.snapshot').getAttribute('src'),/camera.two\?/);
    assert.match(await home.locator('[data-key="camera"]').textContent(),/Second/);
    await page.screenshot({path:`${output}/${name}-camera.png`});
    await camera().locator('.privacy').click();assert.equal(await page.evaluate(()=>harness.calls.at(-1).data.entity_id),'switch.two_privacy');
    await home.locator('.nav-item').filter({hasText:'Kitchen'}).click();assert.equal(await camera().locator('.camera-picker').inputValue(),'camera.two');
    await home.locator('.nav-item').filter({hasText:'Overview'}).click();
    assert.equal(await home.locator('.lights-section').count(),0);await home.locator('[data-key="lights"] .activity-main').click();
    assert.equal(await home.locator('h1').textContent(),'Kitchen');assert.equal(await home.locator('.lights-section').count(),1);
    await page.evaluate(()=>{
      harness.states['lock.test']={entity_id:'lock.test',state:'unlocked',attributes:{}};
      harness.card.addEventListener('hass-more-info',e=>{harness.shown=e.detail.entityId;});
      harness.configure({discover:false,locks:[{entity:'lock.test',name:'Front door'}],customise:{overview:{hidden:['locks']}}});
    });
    await home.locator('[data-key="locks"] .activity-main').click();assert.equal(await page.evaluate(()=>harness.shown),'lock.test');
    assert.deepEqual(errors,[]);await context.close();console.log(`${name}: camera selection, stream/control isolation, room persistence, hidden-card navigation and native fallback passed`);
  }
}finally{await browser.close();await server.close();}
