import {totalBytes,uniquePages,type CaseBook,type Physical} from "../codec/cases.js";
import {code,integer,object} from "../codec/fields.js";
import {Workshop} from "./ledger.js";
import {inspectLot,type Segment} from "./release.js";
import {parseScope,type Scope} from "./window.js";

type Plan=Scope&{releaseRoom:string;receiptRoom:string;minGrade:number};
function parsePlan(input:unknown):Plan{
  const raw=object(input,["lot","start","end","releaseRoom","receiptRoom","minGrade"]);
  const scope=parseScope({lot:raw.lot,start:raw.start,end:raw.end});
  const releaseRoom=code(raw.releaseRoom),receiptRoom=code(raw.receiptRoom);
  if(releaseRoom===receiptRoom) throw new RangeError("transfer rooms must differ");
  return {...scope,releaseRoom,receiptRoom,minGrade:integer(raw.minGrade,1,3,"transfer minimum grade")};
}
function endpoint(row:Segment,minGrade:number){
  if(row.reasons.length) return {usable:false as const,reason:row.reasons.join("; ")};
  if(row.room===null||row.grade===null||row.grade<minGrade){
    return {usable:false as const,reason:"custody and minimum grade must both be confirmed"};
  }
  return {usable:true as const,room:row.room};
}
export function inspectTransfer(book:CaseBook,value:unknown,cutoff:number,allowance:number){
  const request=parsePlan(value);
  integer(allowance,1,4*1024*1024,"transfer evidence allowance");
  const result=inspectLot(new Workshop(book,cutoff),request);
  if(!result.known) return result;
  const move=[];
  const received=[];
  const held=[];
  const refs:Physical[]=[];
  for(const fragment of result.segments){
    const {start,end}=fragment;
    const status=endpoint(fragment,request.minGrade);
    if(!status.usable){
      held.push({start,end,reason:status.reason});
      continue;
    }
    if(status.room===request.releaseRoom) move.push({start,end});
    else if(status.room===request.receiptRoom) received.push({start,end});
    else{
      held.push({start,end,reason:"custody currently belongs to another room"});
      continue;
    }
    refs.push(...fragment.proof);
  }
  const proof=uniquePages(refs);
  const physical=totalBytes(proof);
  if(physical>allowance) return {known:false as const,lot:request.lot,reason:"transfer proof exceeds allowance",physical};
  return {known:true as const,request,cutoff,move,received,held,proof,physical};
}
