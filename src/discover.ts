import type {CameraConfig} from './camera';
import type {ModesConfig} from './modes';
import type {Contact} from './contacts';
import type {PondConfig} from './pond';
import type {Hass} from './types';
import {discoverCameras} from './camera-discovery';
import {energyFromPreferences,type EnergySettings} from './energy-sources';
import {STELLANTIS,type CarKey,type TeslaConfig} from './tesla';
import type {Climate} from './climate';

/**
 * Zero-config: whatever the card's YAML leaves out is filled in from Home Assistant itself.
 * Rooms come from areas, lights and speakers from the areas their devices sit in, and each
 * appliance from the integration that provides it (La Marzocco, Tesla Fleet, Bambu Lab, Home
 * Connect, Ping, Speedtest, TechnitiumDNS, Tailscale). Anything set in YAML wins, key by key.
 */
export interface Room {id:string;name:string;icon:string;}
export interface Light {entity:string;name:string;room:string;icon?:string;door?:string;}
export interface Media {entity:string;name:string;room:string;}
export interface RoomSensor {entity:string;room:string;}
type Card='tv'|'coffee'|'dishwasher'|'vacuum'|'tesla'|'printer'|'network'|'energy'|'camera'|'humidifier'|'pond'|'thermostat';
/** Select exactly one Home Assistant car device; an unmatched selection never falls back to another car. */
export interface CarSelection {device:string;charger?:string;chargers?:Record<string,string>;}
export interface Discovered {
  contacts?:Contact[];
  room_sensors?:RoomSensor[];
  thermostat?:{entity:string;name?:string};
  modes?:ModesConfig;
  locks?:{entity:string;name:string;room?:string}[];water_bowl?:Light;weather?:string;coffee?:{entity:string};rooms?:Room[];lights?:Light[];media?:Media[];tv?:string;
  tesla?:TeslaConfig;vacuum?:string;printer?:{prefix:string;name?:string};dishwasher?:string;
  network?:{ping?:string;speedtest?:string;dns?:string;devices?:{prefix:string;name?:string;icon?:string}[]};
  energy?:EnergySettings;
  humidifier?:{entity:string;name?:string};
  pond?:PondConfig;
  camera?:CameraConfig;
  placement?:Partial<Record<Card,string>>;
  climate?:Climate[];
  /** A thermometer per room (area id → `sensor.*`), for the room's temperature. */
  temperatures?:Record<string,string>;
}

/**
 * The grid meter chosen in Settings → Energy. It comes from a websocket call, so it is loaded once
 * per connection and `onReady` runs when it arrives; until then discovery simply has no energy.
 */
let energyPrefs:any;let energyLoading:unknown;let energyWaiters=new Set<()=>void>();let energyFailed=false;
export function loadEnergy(hass:Hass,onReady:()=>void){
  if(!hass.callWS)return;const owner=hass.connection||hass.callWS;
  if(energyLoading===owner){if(energyPrefs===undefined&&!energyFailed)energyWaiters.add(onReady);return;}
  energyLoading=owner;energyPrefs=undefined;energyFailed=false;energyWaiters=new Set([onReady]);cache=undefined;
  hass.callWS({type:'energy/get_prefs'}).then(p=>{if(energyLoading!==owner)return;energyPrefs=p;cache=undefined;const ready=[...energyWaiters];energyWaiters.clear();for(const callback of ready)callback();},()=>{if(energyLoading===owner){energyFailed=true;energyWaiters.clear();}});
}


const ROOM_ICONS:[RegExp,string][]=[
  [/living|lounge|salon|soggiorno|wohnzimmer|sitting/i,'mdi:sofa-outline'],[/kitchen|cucina|küche|keuken|cuisine/i,'mdi:countertop-outline'],
  [/dining|pranzo/i,'mdi:silverware-fork-knife'],[/bed|camera|schlaf|chambre|slaap/i,'mdi:bed-outline'],[/bath|shower|toilet|wc|bagno|bad\b/i,'mdi:shower'],
  [/hall|entr|corridor|ingresso|flur|landing|stairs/i,'mdi:door-open'],[/office|studio|study|desk|work/i,'mdi:desk'],[/garage|carport/i,'mdi:garage-variant'],
  [/garden|terrace|balcon|patio|yard|outdoor|giardino/i,'mdi:flower-outline'],[/kid|child|nursery|baby/i,'mdi:teddy-bear'],[/laundry|utility/i,'mdi:washing-machine'],
  [/closet|wardrobe|dressing/i,'mdi:wardrobe-outline'],[/gym/i,'mdi:dumbbell'],[/attic|basement|cellar|storage/i,'mdi:archive-outline'],
];
const LIGHT_ICONS:[RegExp,string][]=[[/strip|led|tape/i,'mdi:led-strip-variant'],[/ceiling|pendant|chandelier/i,'mdi:ceiling-light-outline'],[/desk/i,'mdi:desk-lamp'],[/floor/i,'mdi:floor-lamp-outline'],[/lamp/i,'mdi:lamp-outline'],[/spot/i,'mdi:light-recessed'],[/wall|sconce/i,'mdi:wall-sconce-flat-outline'],[/bulb/i,'mdi:lightbulb-outline']];
const pick=(rules:[RegExp,string][],text:string,fallback:string)=>rules.find(([re])=>re.test(text))?.[1]??fallback;

/** The compact registry name mixes integration defaults with user overrides. */
export async function fetchLightNameOverrides(hass:Hass):Promise<ReadonlyMap<string,string>>{
  const ids=Object.keys(hass.entities||{}).filter(id=>id.startsWith('light.')&&hass.entities?.[id]?.name);
  const names=new Map<string,string>();
  if(!ids.length||!hass.callWS)return names;
  try{
    const entries=await hass.callWS({type:'config/entity_registry/get_entries',entity_ids:ids}) as Record<string,{name:string|null}|null>;
    for(const id of ids){const name=entries?.[id]?.name;if(typeof name==='string'&&name.trim())names.set(id,name);}
  }catch{/* Keep friendly names if the full registry is unavailable. */}
  return names;
}

let cache:{key:unknown[];exclude:string;car?:string;result:Discovered}|undefined;

export function discover(hass:Hass,exclude:string[]=[],car?:CarSelection,lightNames?:ReadonlyMap<string,string>):Discovered{
  const key=[hass.entities,hass.devices,hass.areas,hass.floors,Object.keys(hass.states).length,lightNames];
  const ex=exclude.join('|');
  if(cache&&cache.exclude===ex&&cache.car===car?.device&&cache.key.every((k,i)=>k===key[i]))return cache.result;
  const result=run(hass,new Set(exclude),car,lightNames);cache={key,exclude:ex,car:car?.device,result};return result;
}

function run(hass:Hass,exclude:Set<string>,car?:CarSelection,lightNames?:ReadonlyMap<string,string>):Discovered{
  const reg=hass.entities||{},devices=hass.devices||{},areas=hass.areas||{},floors=hass.floors||{};
  const ids=Object.keys(hass.states).filter(id=>!exclude.has(id));
  /** Entities a person would recognise: not hidden, not diagnostic or config. */
  const visible=(id:string)=>{const r=reg[id];return !r||(!r.hidden&&!r.entity_category);};
  const platform=(id:string)=>reg[id]?.platform as string|undefined;
  const device=(id:string)=>{const d=reg[id]?.device_id;return d?devices[d]:undefined;};
  const areaOf=(id:string):string|undefined=>{const a=reg[id]?.area_id||device(id)?.area_id;return a&&areas[a]&&!exclude.has(a)?a:undefined;};
  const friendly=(id:string)=>String(hass.states[id]?.attributes.friendly_name||id.split('.')[1].replace(/_/g,' '));
  /** "Living room Sofa lamp" in the Living room area reads as just "Sofa lamp". */
  const shortName=(id:string,area?:string)=>{const full=friendly(id).trim();const an=area?String(areas[area]?.name||''):'';if(an&&full.toLowerCase().startsWith(an.toLowerCase())){const rest=full.slice(an.length).replace(/^[\s\-–·:]+/,'');if(rest)return rest.charAt(0).toUpperCase()+rest.slice(1);}return full;};
  const prefixOf=(id:string,domain:string,suffix:string)=>id.startsWith(domain+'.')&&id.endsWith(suffix)?id.slice(domain.length+1,-suffix.length):undefined;
  /** First entity whose id has the shape, preferring one from the expected integration. */
  const find=(domain:string,suffix:string,platforms:string[]=[],ok:(id:string)=>boolean=()=>true)=>{const all=ids.filter(id=>prefixOf(id,domain,suffix)!==undefined&&ok(id));return all.find(id=>platforms.includes(platform(id)||''))||all[0];};
  const out:Discovered={};
  const modes=ids.filter(id=>id.startsWith('input_boolean.')&&visible(id)&&!reg[id]?.disabled_by&&
    (id==='input_boolean.christmas_lighting_enabled'||[id.split('.')[1],friendly(id)].some(name=>/^(?:alfred ?s? home alone|vacation mode|away mode|guest mode)$/.test(name.toLowerCase().replace(/['’]/g,'').replace(/_/g,' ').replace(/\s+/g,' ').trim()))));
  if(modes.length)out.modes={entities:modes.map(entity=>entity==='input_boolean.christmas_lighting_enabled'?{entity,name:'Holiday Season'}:{entity})};
  const placement:Partial<Record<Card,string>>={};const place=(card:Card,id?:string)=>{const a=id&&areaOf(id);if(a)placement[card]=a;};

  out.weather=ids.find(id=>id==='weather.forecast_home')||ids.find(id=>id.startsWith('weather.'));

  // The vacuum and the printer, found first: their own cameras (a map, a chamber camera) belong to their cards, not the camera card.
  const vacuum=ids.find(id=>id.startsWith('vacuum.')&&visible(id));
  const printer=find('sensor','_print_status',['bambu_lab']);
  const shown=new Set([vacuum,printer].map(id=>id&&reg[id]?.device_id).filter(Boolean));
  // A camera's floodlight and speaker belong to the camera card, not to Lights or Listening.
  const cameraDevices=new Set(ids.filter(id=>id.startsWith('camera.')&&!shown.has(reg[id]?.device_id)).map(id=>reg[id]?.device_id).filter(Boolean));
  const onCamera=(id:string)=>platform(id)==='tapo_control'||cameraDevices.has(reg[id]?.device_id);

  // Lights: every visible light in an area. Light groups are skipped: their members are already here.
  const lights:Light[]=[];
  for(const id of ids){if(!id.startsWith('light.')||!visible(id)||onCamera(id))continue;const e=hass.states[id];if(Array.isArray(e.attributes.entity_id)||e.attributes.is_hue_group)continue;const room=areaOf(id);if(!room)continue;const name=lightNames?.get(id)||shortName(id,room);lights.push({entity:id,name,room,icon:reg[id]?.icon||e.attributes.icon||pick(LIGHT_ICONS,name,'mdi:lightbulb-outline')});}
  if(lights.length)out.lights=lights;

  const locks=ids.filter(id=>id.startsWith('lock.')&&visible(id)&&!exclude.has(reg[id]?.area_id||device(id)?.area_id||'')).map(entity=>({entity,name:friendly(entity),room:areaOf(entity)}));
  if(locks.length)out.locks=locks;
  const contacts=ids.filter(id=>visible(id)&&!reg[id]?.disabled_by&&!exclude.has(reg[id]?.area_id||device(id)?.area_id||'')&&((id.startsWith('binary_sensor.')&&['door','window','opening','garage_door'].includes(hass.states[id]?.attributes.device_class))||(id.startsWith('cover.')&&['door','garage','gate'].includes(hass.states[id]?.attributes.device_class)))).map(entity=>({entity,name:friendly(entity),room:areaOf(entity)}));
  if(contacts.length)out.contacts=contacts;
  const bowl=ids.find(id=>id.startsWith('switch.')&&/water[ _]bowl/i.test(id+' '+friendly(id))&&visible(id)&&areaOf(id));
  if(bowl)out.water_bowl={entity:bowl,name:'Water bowl',room:areaOf(bowl)!,icon:'mdi:water'};

  // Speakers and TVs in an area.
  const media:Media[]=[];
  for(const id of ids){if(!id.startsWith('media_player.')||!visible(id)||onCamera(id))continue;const room=areaOf(id);if(!room)continue;media.push({entity:id,name:shortName(id,room),room});}
  if(media.length)out.media=media;

  // Air conditioners and heat pumps in an area.
  const climate:Climate[]=[];
  for(const id of ids){if(!id.startsWith('climate.')||!visible(id))continue;const room=areaOf(id);if(!room)continue;climate.push({entity:id,name:shortName(id,room),room});}
  if(climate.length)out.climate=climate;
  // A thermometer per room. One on its own device wins over the reading an air conditioner reports about itself.
  const climateDevices=new Set(climate.map(c=>reg[c.entity]?.device_id).filter(Boolean));
  const temperatures:Record<string,string>={};
  const thermometers=ids.filter(id=>id.startsWith('sensor.')&&visible(id)&&hass.states[id]?.attributes.device_class==='temperature'&&/°[CF]/.test(String(hass.states[id]?.attributes.unit_of_measurement||''))).sort((a,b)=>Number(climateDevices.has(reg[a]?.device_id))-Number(climateDevices.has(reg[b]?.device_id)));
  for(const id of thermometers){const room=areaOf(id);if(room&&!temperatures[room])temperatures[room]=id;}
  if(Object.keys(temperatures).length)out.temperatures=temperatures;
  out.tv=media.find(m=>hass.states[m.entity]?.attributes.device_class==='tv')?.entity;

  // Appliances, each found by the entities its integration creates.
  const coffee=ids.filter(id=>id.startsWith('switch.')&&platform(id)==='lamarzocco'&&visible(id)).sort((a,b)=>a.length-b.length)[0]||ids.find(id=>id.startsWith('switch.')&&/lmlm|coffee_machine|linea|micra/.test(id));
  if(coffee){out.coffee={entity:coffee};place('coffee',coffee);}
  // Integrations often name devices after the VIN. Keep explicit user names, otherwise prefer a readable model.
  const carName=(d:any):string|undefined=>{const user=d?.name_by_user?.trim();if(user)return user;const name=d?.name?.trim();const vin=(v:string)=>/^[A-HJ-NPR-Z0-9]{17}$/i.test(v);if(name&&!vin(name))return name;const model=d?.model?.trim();return model&&!vin(model)?model:undefined;};
  // Every car keeps its own entity mapping. car.device chooses the initially shown car.
  const vehicles:TeslaConfig[]=[];
  const teslaPlatforms=['tesla_fleet','teslemetry','tessie','tesla_custom'];
  const teslas=ids.filter(id=>prefixOf(id,'sensor','_battery_range')!==undefined).sort((a,b)=>Number(teslaPlatforms.includes(platform(b)||''))-Number(teslaPlatforms.includes(platform(a)||'')));
  for(const id of teslas){const d=device(id),deviceId=reg[id]?.device_id;if(deviceId&&vehicles.some(v=>v.device===deviceId))continue;vehicles.push({prefix:prefixOf(id,'sensor','_battery_range')!,device:deviceId,name:carName(d)});}
  // Stellantis names entities in the user's language: match translation_key within each device.
  const byKey=new Map<string,string>(Object.entries(STELLANTIS).map(([key,[domain,tk]])=>[`${domain}:${tk}`,key]));
  const cars=new Map<string,Partial<Record<CarKey,string>>>();
  for(const id of ids){const r=reg[id];if(r?.platform!=='stellantis_vehicles'||!r.translation_key)continue;const key=byKey.get(`${id.split('.')[0]}:${r.translation_key}`);if(!key)continue;const deviceId=r.device_id||'';if(!cars.has(deviceId))cars.set(deviceId,{});cars.get(deviceId)![key as CarKey]??=id;}
  for(const [deviceId,entities] of cars){if(!entities.level&&!entities.range)continue;const d=devices[deviceId];vehicles.push({make:'stellantis',device:deviceId||undefined,entities,name:carName(d)});}
  const selected=car?vehicles.find(v=>v.device===car.device):vehicles[0];
  if(selected){out.tesla={...selected,...(vehicles.length>1?{vehicles}:{})};const id=selected.entities?.level||selected.entities?.range||(selected.prefix?`sensor.${selected.prefix}_battery_range`:undefined);place('tesla',id);}
  if(vacuum){out.vacuum=vacuum;place('vacuum',vacuum);}
  if(printer){const d=device(printer);out.printer={prefix:prefixOf(printer,'sensor','_print_status')!,name:d?.name_by_user||undefined};place('printer',printer);}
  const isDish=(id:string)=>{const d=device(id);return /dish|geschirr|vaisselle|stoviglie|vaatwas|lavavajillas/i.test([id,friendly(id),d?.name,d?.name_by_user,d?.model].join(' '));};
  const dish=find('sensor','_operation_state',['home_connect'],isDish);
  if(dish){out.dishwasher=dish;place('dishwasher',dish);}

  // Network: shown when there is at least an internet check or a speed test.
  const ping=ids.find(id=>id.startsWith('binary_sensor.')&&platform(id)==='ping'&&/^binary_sensor\.\d/.test(id))||ids.find(id=>id.startsWith('binary_sensor.')&&platform(id)==='ping');
  const speed=find('sensor','_download',['speedtestdotnet'],id=>platform(id)==='speedtestdotnet'||id.startsWith('sensor.speedtest'));
  const dns=find('switch','_enable_ad_blocking',['technitiumdns']);
  if(ping||speed){
    const devs=ids.filter(id=>platform(id)==='tailscale'&&prefixOf(id,'binary_sensor','_client')!==undefined).map(id=>{const d=device(id);return {prefix:prefixOf(id,'binary_sensor','_client')!,name:d?.name_by_user||d?.name||undefined};});
    out.network={ping,speedtest:speed?prefixOf(speed,'sensor','_download'):undefined,dns:dns?prefixOf(dns,'switch','_enable_ad_blocking'):undefined,devices:devs.length?devs:undefined};
    place('network',ping||speed);
  }
  // Camera: a Tapo camera (tapo_control) first, for its controls; otherwise any camera, for the live view.
  // Cameras on a device another card already shows are left out: a robot vacuum's map, a 3D printer's chamber camera.
  const cameras=discoverCameras(hass,exclude).filter(c=>!shown.has(reg[c.entity]?.device_id)&&!exclude.has(reg[c.entity]?.area_id||device(c.entity)?.area_id||''));
  if(cameras.length){out.camera={...cameras[0],...(cameras.length>1?{cameras}:{})};place('camera',cameras[0].entity);}
  const humidifier=ids.find(id=>id.startsWith('humidifier.')&&visible(id)&&hass.states[id]?.attributes.device_class!=='dehumidifier');
  if(humidifier){out.humidifier={entity:humidifier};place('humidifier',humidifier);}
  const thermostat=ids.find(id=>id.startsWith('climate.')&&visible(id)&&!reg[id]?.disabled_by&&!exclude.has(reg[id]?.area_id||device(id)?.area_id||''));
  if(thermostat){out.thermostat={entity:thermostat};place('thermostat',thermostat);}
  // Appliance temperatures (boilers, batteries, bulbs) are not ambient room readings.
  const controlledDevices=new Set(Object.keys(hass.states).filter(id=>['climate','water_heater','switch','light','media_player','vacuum','fan','humidifier','cover','lock'].includes(id.split('.')[0])).map(id=>reg[id]?.device_id).filter(Boolean));
  const roomSensors=ids.filter(id=>id.startsWith('sensor.')&&visible(id)&&!reg[id]?.disabled_by&&['temperature','humidity'].includes(hass.states[id]?.attributes.device_class)&&!!areaOf(id)&&!shown.has(reg[id]?.device_id)&&!controlledDevices.has(reg[id]?.device_id)).map(entity=>({entity,room:areaOf(entity)!}));
  if(roomSensors.length)out.room_sensors=roomSensors;
  if(ids.includes('switch.backyard_pond')&&visible('switch.backyard_pond')){
    out.pond={entity:'switch.backyard_pond'};
    const backyard=Object.values(areas).find((a:any)=>!exclude.has(a.area_id)&&(/^back_?yard$/i.test(a.area_id)||/^backyard$/i.test(a.name))) as {area_id:string}|undefined;
    const room=backyard?.area_id||areaOf('switch.backyard_pond');
    if(room)placement.pond=room;
  }
  out.energy=energyFromPreferences(energyPrefs);
  if(Object.keys(placement).length)out.placement=placement;

  // Rooms: the areas that have something to show, in Home Assistant's own order (floor by floor when floors are set up).
  const used=new Set<string>([...lights.map(l=>l.room),...climate.map(c=>c.room),...cameras.map(c=>areaOf(c.entity)).filter((id):id is string=>!!id),...media.map(m=>m.room),...roomSensors.map(s=>s.room),...contacts.flatMap(c=>c.room?[c.room]:[]),...locks.flatMap(l=>l.room?[l.room]:[]),...(out.water_bowl?[out.water_bowl.room]:[]),...Object.values(placement) as string[]]);
  const level=(a:any)=>{const f=a.floor_id&&floors[a.floor_id];return f?Number(f.level??0):0;};
  const rooms=Object.values(areas).filter((a:any)=>used.has(a.area_id)).sort((a:any,b:any)=>level(a)-level(b)).map((a:any)=>({id:a.area_id as string,name:String(a.name),icon:a.icon||pick(ROOM_ICONS,String(a.name),'mdi:texture-box')}));
  if(rooms.length)out.rooms=rooms;
  return out;
}
