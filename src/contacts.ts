import {connected,type Hass} from './types';

export interface Contact {entity:string;name:string;room?:string;}

export function contactState(hass:Hass|undefined,id:string){
  if(!connected(hass))return 'Unavailable';
  const state=hass?.states[id]?.state;
  if(id.startsWith('binary_sensor.'))return state==='on'?'Open':state==='off'?'Closed':'Unavailable';
  return state==='open'?'Open':state==='closed'?'Closed':state==='opening'?'Opening':state==='closing'?'Closing':'Unavailable';
}

export function openDuration(hass:Hass|undefined,id:string,now=Date.now()){
  // A cover's last_changed measures its current motion state, not how long it has been open.
  if(!id.startsWith('binary_sensor.')||contactState(hass,id)!=='Open')return '';
  const since=Date.parse(hass?.states[id]?.last_changed||'');
  if(!Number.isFinite(since)||since>now)return '';
  const minutes=Math.floor((now-since)/60000);
  return minutes<1?'just now':minutes<60?`${minutes} min`:`${Math.floor(minutes/60)}h${minutes%60?` ${minutes%60}m`:''}`;
}
