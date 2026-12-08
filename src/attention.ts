import {connected,type Hass} from './types';
import {humidifierBindings,type HumidifierConfig} from './humidifier';

export interface AttentionSource {entity:string;name?:string;active_states?:string[];}
export interface AttentionConfig {entities?:AttentionSource[];}
export interface AttentionItem {key:string;entity:string;title:string;detail:string;tone:string;icon:string;}
interface Devices {attention?:AttentionConfig;exclude?:string[];vacuum?:string;printer?:{prefix:string};humidifier?:HumidifierConfig;}
const HAZARDS:Record<string,[string,string]>={smoke:['Smoke detected','mdi:smoke-detector-alert'],carbon_monoxide:['Carbon monoxide detected','mdi:molecule-co'],gas:['Gas detected','mdi:gas-cylinder'],moisture:['Water leak detected','mdi:water-alert'],safety:['Safety alert','mdi:alert'],problem:['Needs attention','mdi:alert-circle'],tamper:['Tamper detected','mdi:shield-alert']};

export function validateAttention(config?:AttentionConfig){
  if(config?.entities!==undefined&&(!Array.isArray(config.entities)||config.entities.some(s=>!s||typeof s.entity!=='string'||!/^\w+\.[a-z0-9_]+$/.test(s.entity)||(s.active_states!==undefined&&(!Array.isArray(s.active_states)||s.active_states.some(state=>typeof state!=='string'))))))throw new Error('attention.entities must list entity IDs and optional active_states strings.');
}

export function attentionItems(hass:Hass|undefined,config:Devices):AttentionItem[]{
  if(!connected(hass))return [];
  const states=hass!.states,registry=hass!.entities||{},excluded=new Set(config.exclude||[]);
  const allowed=(id:string)=>{const entry=registry[id],area=entry?.area_id||hass?.devices?.[entry?.device_id]?.area_id;return !excluded.has(id)&&!excluded.has(area)&&!entry?.hidden&&!entry?.disabled_by;};
  const sources:AttentionSource[]=config.attention?.entities!==undefined?config.attention.entities:Object.keys(states).filter(id=>id.startsWith('binary_sensor.')&&HAZARDS[states[id]?.attributes.device_class]).map(entity=>({entity}));
  const items:AttentionItem[]=[];
  const add=(id:string,title:string,icon='mdi:alert-circle',tone='amber',name?:string)=>{
    if(!allowed(id)||items.some(i=>i.entity===id))return;
    const entry=registry[id],area=entry?.area_id||hass?.devices?.[entry?.device_id]?.area_id;
    items.push({key:`attention-${id}`,entity:id,title,detail:[name||states[id]?.attributes.friendly_name||id.split('.')[1].replace(/_/g,' '),hass?.areas?.[area]?.name].filter(Boolean).join(' · '),icon,tone});
  };
  for(const source of sources){
    const e=states[source.entity];if(!e)continue;
    const active=source.active_states||['on','error','problem','jammed','failed'];
    if(!active.includes(e.state)||['unknown','unavailable'].includes(e.state))continue;
    const kind=e.attributes.device_class,hazard=HAZARDS[kind];
    add(source.entity,hazard?.[0]||'Needs attention',hazard?.[1],['smoke','carbon_monoxide','gas','moisture'].includes(kind)?'red':'amber',source.name);
  }
  if(config.attention?.entities===undefined){
    if(config.vacuum&&states[config.vacuum]?.state==='error')add(config.vacuum,'Vacuum needs help','mdi:robot-vacuum');
    const printer=config.printer?`sensor.${config.printer.prefix}_print_status`:undefined;
    if(printer&&['failed','error'].includes(states[printer]?.state))add(printer,'Print needs attention','mdi:printer-3d-nozzle');
    if(config.humidifier){const tank=humidifierBindings(config.humidifier,hass).water_tank_empty;if(tank&&states[tank]?.state==='on')add(tank,'Water tank empty','mdi:water-alert','amber',config.humidifier.name||'Humidifier');}
    for(const id of Object.keys(states))if(id.startsWith('lock.')&&states[id].state==='jammed')add(id,'Lock jammed','mdi:lock-alert','red');
  }
  return items.sort((a,b)=>Number(b.tone==='red')-Number(a.tone==='red'));
}
