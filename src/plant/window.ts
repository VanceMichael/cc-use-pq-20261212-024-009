import {code,integer,object} from "../codec/fields.js";
import {MAX_TICK} from "../codec/events.js";

export type Interval={start:number;end:number};
export type Scope=Interval&{lot:string};
export function parseScope(raw:unknown):Scope{
  const input=object(raw,["lot","start","end"]);
  const start=integer(input.start,0,MAX_TICK-1,"first process tick");
  const end=integer(input.end,start+1,MAX_TICK,"last process tick");
  return {lot:code(input.lot),start,end};
}
export function intersection(a:Interval,b:Interval):Interval|null{
  const start=Math.max(a.start,b.start);
  const end=Math.min(a.end,b.end);
  return start<end?{start,end}:null;
}
export function spanSize(row:Interval){return row.end-row.start;}
export function inside(interval:Interval,tick:number){return interval.start<=tick&&tick<interval.end;}
export function boundaries(window:Interval,entries:Interval[],ticks:number[]=[]){
  const cuts=new Set([window.start,window.end]);
  for(const row of entries){
    const common=intersection(row,window);
    if(common){
      cuts.add(common.start);
      cuts.add(common.end);
    }
  }
  for(const tick of ticks)if(window.start<tick&&tick<window.end) cuts.add(tick);
  const ordered=[...cuts].sort((a,b)=>a-b);
  return ordered.slice(0,-1).map((start,i)=>({start,end:ordered[i+1]}));
}
