import {uniquePages,totalBytes,type CaseBook,type Physical} from "../codec/cases.js";
import type {Event} from "../codec/events.js";
import {code,integer} from "../codec/fields.js";
import {Workshop,byKind} from "./ledger.js";
import {monitoring} from "./monitor.js";
import {inspectLot} from "./release.js";

type CaseUsage={caseId:string;opened:number;confirmed:number;withheld:number;physical:Physical[]};
type OriginSummary={station:string;stable:number;limit:number;conflicting:number;physical:Physical[]};
export function stationReview(book:CaseBook,lot:string,through:number,maximum:number){
  code(lot);
  integer(maximum,1,120,"station report size");
  const workshop=new Workshop(book,through);
  const data=workshop.read(lot);
  const opened=byKind(data,"opening");
  if(opened.length!==1) return {known:false as const,reason:"process sheet is not recognized"};
  const perStation=new Map<string,OriginSummary>();
  const rows=monitoring(data,opened[0].event);
  let missing=0;
  for(const {start,end,samples,state} of rows){
    if(state==="gap"){
      missing+=end-start;
      continue;
    }
    const distinct=new Map<string,Physical[]>();
    for(const {event,physical} of samples){
      const key=event.station;
      const current=distinct.get(key);
      if(current) current.push(physical);
      else distinct.set(key,[physical]);
    }
    for(const [station,proof] of distinct){
      const summary=perStation.get(station)??{station,stable:0,limit:0,conflicting:0,physical:[]};
      if(state==="disagreement")summary.conflicting+=end-start;
      else summary[state]+=end-start;
      summary.physical.push(...proof);
      perStation.set(station,summary);
    }
  }
  const stations=[...perStation.values()].sort((a,b)=>a.station.localeCompare(b.station,"en")).map(({physical,...value})=>{
    const evidence=uniquePages(physical);
    return {...value,evidence,bytes:totalBytes(evidence)};
  });
  return {known:true as const,lot,through,missing,stations:stations.slice(0,maximum),omitted:Math.max(0,stations.length-maximum)};
}
export function caseUsage(book:CaseBook,cutoff:number,maximum:number){
  integer(maximum,1,200,"case usage lot limit");
  const workshop=new Workshop(book,cutoff);
  const lots=workshop.labels();
  const usage=new Map<string,CaseUsage>(book.cases.map(c=>[c.caseId,{caseId:c.caseId,opened:0,confirmed:0,withheld:0,physical:[]}]));
  for(const lot of lots.slice(0,maximum)){
    const openings=byKind(workshop.read(lot),"opening");
    if(openings.length!==1) continue;
    const [definition]=openings;
    const caseId=definition.physical.caseId;
    const opening=usage.get(caseId);
    if(opening) opening.opened++;
    const lotState=inspectLot(workshop,{lot,start:0,end:definition.event.minutes});
    if(!lotState.known)continue;
    for(const row of lotState.segments){
      const counted=new Map<string,Physical[]>();
      for(const reference of row.proof){
        const found=counted.get(reference.caseId);
        if(found)found.push(reference);
        else counted.set(reference.caseId,[reference]);
      }
      for(const [key,proof] of counted){
        const state=usage.get(key);
        if(!state)continue;
        if(row.state==="clear")state.confirmed+=row.end-row.start;
        else state.withheld+=row.end-row.start;
        state.physical.push(...proof);
      }
    }
  }
  const cases=[...usage.values()].map(({physical,...line})=>{
    const proof=uniquePages(physical);
    return {...line,bytes:totalBytes(proof),proof};
  });
  return {cutoff,reviewed:Math.min(maximum,lots.length),skipped:Math.max(0,lots.length-maximum),cases};
}
export function findRecord(book:CaseBook,lot:string,id:string,kind:Event["kind"],through:number,limit:number){
  code(lot);
  code(id);
  integer(limit,1,120,"record history limit");
  const all=book.entries.filter(row=>row.event.lot===lot&&row.event.id===id&&row.event.kind===kind&&row.event.seen<=through);
  all.sort((a,b)=>a.event.seen-b.event.seen||a.event.revision-b.event.revision||
    a.physical.caseId.localeCompare(b.physical.caseId,"en")||a.offset-b.offset);
  return {lot,id,kind,through,matched:all.length,records:all.slice(0,limit),
    material:uniquePages(all.slice(0,limit).map(row=>row.physical))};
}
