import {uniquePages,type Physical,type Trace} from "../codec/cases.js";
import {byKind,Workshop,type History} from "./ledger.js";
import {monitoring,type Band} from "./monitor.js";
import {boundaries,inside,spanSize,type Interval,type Scope} from "./window.js";

type Kind="clear"|"blocked";
export type Segment=Interval&{state:Kind;reasons:string[];room:string|null;grade:number|null;proof:Physical[]};
export type Inspection={known:true;lot:string;room:string;duration:number;window:Interval;segments:Segment[];proof:Physical[]}
  | {known:false;lot:string;reason:string};
type Track={proof:Trace[];value:number|string|null;reason:string|null};

function pledge(input:History,tick:number):Track{
  const entries=byKind(input,"pledge").filter(row=>inside(row.event,tick));
  if(!entries.length) return {proof:entries,value:null,reason:"no quality confirmation"};
  const grades=new Set(entries.map(row=>row.event.grade));
  if(grades.size!==1) return {proof:entries,value:null,reason:"quality confirmations disagree"};
  const grade=entries[0].event.grade;
  return {proof:entries,value:grade,reason:grade===0?"quality desk held the sample":null};
}
function holding(input:History,tick:number):Track{
  const entries=byKind(input,"holding").filter(row=>inside(row.event,tick));
  if(!entries.length) return {proof:entries,value:null,reason:"no custody receipt"};
  const rooms=new Set(entries.map(row=>row.event.room));
  if(rooms.size!==1||entries.some(row=>!row.event.received)){
    return {proof:entries,value:null,reason:"custody location is unresolved"};
  }
  return {proof:entries,value:entries[0].event.room,reason:null};
}
function conflicts(history:History,tick:number){
  const found=[];
  for(const value of history.conflicts){
    if(value.entries.some(({event})=>{
      if("start" in event)return inside(event,tick);
      return event.kind==="sample"&&event.tick===tick;
    })) found.push(value);
  }
  return found;
}
function monitorReason(band:Band){
  switch(band.state){
    case "stable":return null;
    case "gap":return "no covered reading";
    case "limit":return "recorded reading outside approval";
    case "disagreement":return "readings disagree at the same tick";
  }
}
function buildSegment(part:Interval,band:Band,history:History,open:Trace):Segment{
  const acceptance=pledge(history,part.start);
  const custody=holding(history,part.start);
  const pauses=byKind(history,"freeze").filter(row=>inside(row.event,part.start));
  const clashes=conflicts(history,part.start);
  const reasons=[monitorReason(band),acceptance.reason,custody.reason,
    pauses.length?"quality freeze covers this interval":null,
    clashes.length?"contradictory event revisions at this interval":null].filter((value):value is string=>value!==null);
  const references=[open,...band.samples,...acceptance.proof,...custody.proof,...pauses,...clashes.flatMap(row=>row.entries)];
  return {...part,state:reasons.length?"blocked":"clear",reasons,room:custody.value as string|null,
    grade:acceptance.value as number|null,proof:uniquePages(references.map(ref=>ref.physical))};
}
export function inspectLot(system:Workshop,scope:Scope):Inspection{
  const history=system.read(scope.lot);
  const openings=byKind(history,"opening");
  if(openings.length!==1||history.conflicts.some(row=>row.kind==="opening")){
    return {known:false,lot:scope.lot,reason:"a single confirmed process sheet is required"};
  }
  const definition=openings[0];
  const open=definition.event;
  if(scope.end>open.minutes) return {known:false,lot:scope.lot,reason:"requested period is outside the process sheet"};
  const bands=monitoring(history,open);
  const movement=history.active.flatMap(row=>"start" in row.event?[row.event]:[]);
  const contested=history.conflicts.flatMap(row=>row.entries.flatMap(({event})=>"start" in event?[event]:[]));
  const disputedTicks=history.conflicts.flatMap(row=>row.entries.flatMap(({event})=>event.kind==="sample"?[event.tick,event.tick+1]:[]));
  const partitions=boundaries(scope,[...bands,...movement,...contested],disputedTicks);
  if(movement.length+contested.length>1200) throw new RangeError("process interval inspection limit exceeded");
  let index=0;
  const segments=partitions.map(part=>{
    while(bands[index].end<=part.start) index++;
    return buildSegment(part,bands[index],history,definition);
  });
  return {known:true,lot:scope.lot,room:open.room,duration:open.minutes,window:{start:scope.start,end:scope.end},
    segments,proof:uniquePages(segments.flatMap(row=>row.proof))};
}
export function stateTotals(input:Segment[]){
  const result={clear:0,blocked:0};
  for(const row of input) result[row.state]+=spanSize(row);
  return result;
}
