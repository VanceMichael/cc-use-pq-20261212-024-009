import {PAGE_BYTES,scanPage} from "./page.js";
import {code,hash,integer} from "./fields.js";
import type {Event} from "./events.js";

export const MAX_CASE=12*1024*1024;
export const TOTAL_CASE=32*1024*1024;
export type Physical={caseId:string;page:number;start:number;end:number;digest:string};
export type Trace={event:Event;physical:Physical;offset:number;length:number};
export type Issue={caseId:string;start:number;end:number;message:string};
export type CaseBytes={caseId:string;contents:Buffer};
export type CaseBook={cases:{caseId:string;bytes:number;accepted:number}[];entries:Trace[];issues:Issue[]};

export function ordered<T extends {caseId:string}>(inputs:T[]){
  integer(inputs.length,1,24,"case count");
  const labels=new Set<string>();
  for(const input of inputs){
    const label=code(input.caseId);
    if(labels.has(label)) throw new TypeError("duplicate case name");
    labels.add(label);
  }
  return [...inputs].sort((a,b)=>a.caseId.localeCompare(b.caseId,"en"));
}
export function emptyBook():CaseBook{
  return {cases:[],entries:[],issues:[]};
}
export function recordCase(book:CaseBook,caseId:string,input:Buffer){
  integer(input.length,0,MAX_CASE,"case length");
  const report=(start:number,end:number,message:string)=>{
    if(book.issues.length<8000) book.issues.push({caseId,start,end,message});
  };
  const begin=book.entries.length;
  const pages=new Set<number>();
  for(let offset=0;offset<input.length;offset+=PAGE_BYTES){
    const data=input.subarray(offset,offset+PAGE_BYTES);
    if(data.length<PAGE_BYTES){
      report(offset,input.length,"release case ends inside a page");
      break;
    }
    let page;
    try{
      page=scanPage(data);
    }catch(error){
      if(!(error instanceof Error)) throw error;
      report(offset,offset+PAGE_BYTES,error.message);
      continue;
    }
    if(pages.has(page.sequence)){
      report(offset,offset+PAGE_BYTES,"physical case page number repeats");
      continue;
    }
    pages.add(page.sequence);
    const physical={caseId,page:page.sequence,start:offset,end:offset+PAGE_BYTES,digest:hash(data)};
    for(const bad of page.problems) report(offset+bad.offset,offset+bad.offset+bad.length,bad.message);
    if(book.entries.length+page.entries.length>75_000) throw new RangeError("decoded event limit exceeded");
    for(const row of page.entries){
      book.entries.push({event:row.event,physical,offset:offset+row.offset,length:row.length});
    }
  }
  book.cases.push({caseId,bytes:input.length,accepted:book.entries.length-begin});
}
export function formBook(inputs:CaseBytes[]){
  integer(inputs.reduce((sum,row)=>sum+row.contents.length,0),0,TOTAL_CASE,"combined case length");
  const result=emptyBook();
  for(const source of ordered(inputs)) recordCase(result,source.caseId,source.contents);
  return result;
}
export function positionKey(row:Physical){
  return [row.caseId,row.start,row.end,row.page,row.digest].join(":");
}
export function uniquePages(values:Iterable<Physical>){
  const labels=new Map<string,Physical>();
  for(const row of values) labels.set(positionKey(row),row);
  return [...labels.values()].sort((a,b)=>a.caseId.localeCompare(b.caseId,"en")||a.start-b.start||a.page-b.page);
}
export function totalBytes(values:Physical[]){
  return values.reduce((sum,row)=>sum+row.end-row.start,0);
}
