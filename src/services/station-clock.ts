import {useEffect,useState} from 'react';
const dayFmt=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Athens',year:'numeric',month:'2-digit',day:'2-digit'});
export const stationDay=(value:Date|string|number)=>{const d=new Date(value);return Number.isFinite(d.getTime())?dayFmt.format(d):''};
export function useStationDay(){
 const [day,setDay]=useState(()=>stationDay(Date.now()));
 useEffect(()=>{
  const tick=()=>{if(!document.hidden)setDay(stationDay(Date.now()))};
  const timer=window.setInterval(tick,60000);
  document.addEventListener('visibilitychange',tick);
  return()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',tick)};
 },[]);
 return day;
}
