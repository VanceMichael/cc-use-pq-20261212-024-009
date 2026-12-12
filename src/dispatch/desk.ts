import {object,code,integer} from "../codec/fields.js";
import {totalBytes,uniquePages,positionKey,type CaseBook,type Physical} from "../codec/cases.js";
import {Workshop} from "../plant/ledger.js";
import {inspectLot} from "../plant/release.js";
import {parseScope,spanSize,type Scope} from "../plant/window.js";

type Plan=Scope&{code:string;recipient:string;minGrade:number};
type Slot={code:string;lot:string;recipient:string;approved:number;bytes:number;source:Physical[]};
function parse(raw:unknown):Plan[]{
  if(!Array.isArray(raw)||!raw.length||raw.length>80) throw new RangeError("unsupported desk queue count");
  const keys=new Set<string>();
  return raw.map(request=>{
    const row=object(request,["code","recipient","lot","start","end","minGrade"]);
    const destination=code(row.code);
    if(keys.has(destination)) throw new RangeError("desk request number repeats");
    keys.add(destination);
    return {code:destination,recipient:code(row.recipient),minGrade:integer(row.minGrade,1,3,"desk grade"),
      ...parseScope({lot:row.lot,start:row.start,end:row.end})};
  });
}
export function deskList(book:CaseBook,raw:unknown,cutoff:number,maximum:number){
  integer(maximum,1,4*1024*1024,"desk proof capacity");
  const requests=parse(raw);
  const depot=new Workshop(book,cutoff);
  const known=new Set<string>();
  const accepted:Slot[]=[];
  const held=[];
  const proof:Physical[]=[];
  let used=0;
  for(const entry of requests){
    const state=inspectLot(depot,entry);
    if(!state.known){
      held.push({entry,reason:state.reason,clear:0});
      continue;
    }
    const selected=state.segments.filter(part=>part.state==="clear"&&(part.grade??0)>=entry.minGrade);
    const clear=selected.reduce((sum,part)=>sum+spanSize(part),0);
    if(clear!==entry.end-entry.start){
      held.push({entry,reason:"requested window lacks a full grade confirmation",clear});
      continue;
    }
    const additional=state.proof.filter(row=>!known.has(positionKey(row)));
    const bytes=totalBytes(additional);
    if(used+bytes>maximum){
      held.push({entry,reason:"remaining desk capacity cannot fit the evidence",clear});
      continue;
    }
    for(const row of additional) known.add(positionKey(row));
    used+=bytes;
    proof.push(...additional);
    accepted.push({code:entry.code,lot:entry.lot,recipient:entry.recipient,approved:clear,bytes,source:state.proof});
  }
  return {cutoff,maximum,used,accepted,held,proof:uniquePages(proof)};
}
