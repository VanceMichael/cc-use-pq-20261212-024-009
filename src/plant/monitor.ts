import {byKind,type At,type History} from "./ledger.js";
import {type Interval} from "./window.js";

export type Band=Interval&{state:"stable"|"limit"|"gap"|"disagreement";samples:At<"sample">[]};

function observation(rows:At<"sample">[],opening:At<"opening">["event"]){
  if(new Set(rows.map(row=>row.event.value)).size!==1) return "disagreement" as const;
  const {value}=rows[0].event;
  return value<opening.lower||value>opening.upper?"limit" as const:"stable" as const;
}
export function monitoring(history:History,opening:At<"opening">["event"]):Band[]{
  const observed=new Map<number,At<"sample">[]>();
  for(const row of byKind(history,"sample")){
    const {tick}=row.event;
    if(tick>=opening.minutes) continue;
    const found=observed.get(tick);
    if(found) found.push(row);
    else observed.set(tick,[row]);
  }
  const ticks=[...observed.keys()].sort((a,b)=>a-b);
  const cuts=ticks.map((start,i)=>{
    const next=ticks[i+1]??opening.minutes;
    const samples=observed.get(start)??[];
    const end=Math.min(next,start+opening.gap);
    return {stable:{start,end,state:observation(samples,opening),samples},next};
  });
  const output:Band[]=[];
  if((ticks[0]??opening.minutes)>0) output.push({start:0,end:ticks[0]??opening.minutes,state:"gap",samples:[]});
  for(const {stable,next} of cuts){
    output.push(stable);
    if(stable.end<next) output.push({start:stable.end,end:next,state:"gap",samples:[]});
  }
  return output;
}
export function measurements(history:History,opening:At<"opening">["event"]){
  const bands=monitoring(history,opening);
  const minutes={stable:0,limit:0,gap:0,disagreement:0};
  for(const band of bands) minutes[band.state]+=band.end-band.start;
  return {minutes,bands,codes:history.conflicts.filter(row=>row.kind==="sample").map(row=>row.id).sort()};
}
