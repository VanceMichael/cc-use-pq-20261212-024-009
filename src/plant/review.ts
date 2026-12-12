import type {CaseBook,Physical} from "../codec/cases.js";
import {totalBytes,uniquePages} from "../codec/cases.js";
import {integer,code,object} from "../codec/fields.js";
import {Workshop,byKind} from "./ledger.js";
import {inspectLot,stateTotals,type Segment} from "./release.js";
import {boundaries,inside,parseScope,type Scope} from "./window.js";

export function roomReport(book:CaseBook,cutoff:number,maximum:number){
  integer(maximum,1,250,"room report entry count");
  const workshop=new Workshop(book,cutoff);
  const info=[];
  const unknown=[];
  for(const lot of workshop.labels().slice(0,maximum)){
    const profile=byKind(workshop.read(lot),"opening");
    if(profile.length!==1){
      unknown.push(lot);
      continue;
    }
    const outcome=inspectLot(workshop,{lot,start:0,end:profile[0].event.minutes});
    if(!outcome.known){unknown.push(lot);continue;}
    info.push({lot,room:outcome.room,...stateTotals(outcome.segments),pageBytes:totalBytes(outcome.proof)});
  }
  return {cutoff,info,unknown,omitted:Math.max(0,workshop.labels().length-maximum)};
}
function status(row:Segment|undefined){
  return row?[row.state,row.room,row.grade,row.reasons.join(",")].join("|"):null;
}
export function compareLot(book:CaseBook,raw:unknown,before:number,after:number,max:number){
  const scope=parseScope(raw);
  integer(after,before,4_000_000_000,"current review cutoff");
  integer(max,1,4*1024*1024,"comparison evidence budget");
  const prior=inspectLot(new Workshop(book,before),scope);
  const current=inspectLot(new Workshop(book,after),scope);
  if(!prior.known||!current.known) return {compared:false as const,prior,current};
  const changes=[];
  const refs:Physical[]=[];
  for(const part of boundaries(scope,[...prior.segments,...current.segments])){
    const a=prior.segments.find(row=>inside(row,part.start));
    const b=current.segments.find(row=>inside(row,part.start));
    if(status(a)===status(b)) continue;
    changes.push({...part,old:status(a),next:status(b)});
    refs.push(...(a?.proof??[]),...(b?.proof??[]));
  }
  const proof=uniquePages(refs);
  const size=totalBytes(proof);
  if(size>max) return {compared:false as const,reason:"comparison exceeds independent evidence budget",size};
  return {compared:true as const,changes,proof,size,scope,before,after};
}
type StationRequest=Scope&{room:string;minGrade:number};
function stationRequest(raw:unknown):StationRequest{
  const o=object(raw,["lot","room","start","end","minGrade"]);
  return {...parseScope({lot:o.lot,start:o.start,end:o.end}),room:code(o.room),minGrade:integer(o.minGrade,1,3,"grade threshold")};
}
export function readyForRoom(book:CaseBook,cutoff:number,raw:unknown){
  const scope=stationRequest(raw);
  const result=inspectLot(new Workshop(book,cutoff),scope);
  if(!result.known) return result;
  const usable=[];
  const held=[];
  for(const row of result.segments){
    const detail={start:row.start,end:row.end,room:row.room,grade:row.grade};
    if(row.state!=="clear") held.push({...detail,why:row.reasons});
    else if(row.room!==scope.room) held.push({...detail,why:["material is held in a different room"]});
    else if((row.grade??0)<scope.minGrade) held.push({...detail,why:["sample has a lower grade"]});
    else usable.push(detail);
  }
  return {known:true as const,lot:result.lot,scope,usable,held,proof:result.proof,size:totalBytes(result.proof)};
}
