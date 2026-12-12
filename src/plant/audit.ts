import {type Physical,type CaseBook,totalBytes,uniquePages} from "../codec/cases.js";
import {code,integer} from "../codec/fields.js";
import {Workshop,byKind} from "./ledger.js";
import {inspectLot, type Segment} from "./release.js";

type Problem={reason:string;minutes:number;lots:Set<string>;proof:Physical[]};
function note(byReason:Map<string,Problem>,lot:string,part:Segment){
  for(const reason of part.reasons){
    const state=byReason.get(reason)??{reason,minutes:0,lots:new Set(),proof:[]};
    state.minutes+=part.end-part.start;
    state.lots.add(lot);
    state.proof.push(...part.proof);
    byReason.set(reason,state);
  }
}
export function heldAudit(book:CaseBook,cutoff:number,room:string,cap:number){
  code(room);
  integer(cap,1,250,"audit lot cap");
  const workshop=new Workshop(book,cutoff);
  const names=workshop.labels();
  const problems=new Map<string,Problem>();
  const missing=[];
  let checked=0;
  for(const lot of names){
    const openings=byKind(workshop.read(lot),"opening");
    if(openings.length!==1){
      missing.push(lot);
      continue;
    }
    const {event}=openings[0];
    if(event.room!==room) continue;
    if(checked>=cap) break;
    checked++;
    const result=inspectLot(workshop,{lot,start:0,end:event.minutes});
    if(!result.known){
      missing.push(lot);
      continue;
    }
    for(const part of result.segments) if(part.state==="blocked")note(problems,lot,part);
  }
  const outcomes=[...problems.values()].map(({reason,minutes,lots,proof})=>{
    const source=uniquePages(proof);
    return {reason,minutes,lots:[...lots].sort(),bytes:totalBytes(source),source};
  }).sort((a,b)=>b.minutes-a.minutes||a.reason.localeCompare(b.reason,"en"));
  return {room,cutoff,checked,max:cap,missing,outcomes};
}
