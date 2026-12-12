import {PAGE_BYTES,scanPage} from "./page.js";
import {code,hash,integer} from "./fields.js";
import {MAX_CASE,formBook,type CaseBytes} from "./cases.js";

export function compareCases(old:CaseBytes,fresh:CaseBytes,cap:number){
  const caseId=code(old.caseId);
  if(caseId!==code(fresh.caseId)) throw new RangeError("cannot compare different case labels");
  integer(cap,1,MAX_CASE*2,"case comparison budget");
  if(old.contents.length+fresh.contents.length>cap) throw new RangeError("case comparison budget exceeded");
  const before=formBook([old]),after=formBook([fresh]);
  const left=new Map<number,string>(),right=new Map<number,string>();
  for(const row of before.entries) left.set(row.physical.start,row.physical.digest);
  for(const row of after.entries) right.set(row.physical.start,row.physical.digest);
  const reviewed=[];
  for(const start of [...new Set([...left.keys(),...right.keys()])].sort((a,b)=>a-b)){
    const previous=left.get(start)??null;
    const current=right.get(start)??null;
    reviewed.push({start,end:start+PAGE_BYTES,previous,current,changed:previous!==current});
  }
  return {caseId,reviewed,before:before.issues,after:after.issues};
}
export function checkRange(input:CaseBytes,first:number,count:number){
  const caseId=code(input.caseId);
  integer(input.contents.length,0,MAX_CASE,"case length");
  integer(first,0,MAX_CASE/PAGE_BYTES-1,"starting physical page");
  integer(count,1,80,"inspection window page count");
  const pages=[];
  for(let i=first;i<first+count;i++){
    const start=i*PAGE_BYTES;
    const buf=input.contents.subarray(start,start+PAGE_BYTES);
    if(!buf.length) break;
    try{
      const data=scanPage(buf);
      pages.push({start,end:start+PAGE_BYTES,sequence:data.sequence,format:data.version,records:data.entries.length,
        digest:hash(buf),issues:data.problems});
    }catch(error){
      if(!(error instanceof Error)) throw error;
      pages.push({start,end:start+buf.length,error:error.message});
    }
  }
  return {caseId,pages};
}
