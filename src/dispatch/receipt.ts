import {MAX_CASE,totalBytes,uniquePages,positionKey,type CaseBook,type Physical} from "../codec/cases.js";
import {code,hash,hashString,integer,object} from "../codec/fields.js";
import {MINUTE} from "../codec/events.js";
import {PAGE_BYTES,scanPage} from "../codec/page.js";
import {Workshop} from "../plant/ledger.js";
import {inspectLot} from "../plant/release.js";
import {parseScope,type Scope} from "../plant/window.js";

const maxPages=1024;
export type ProofReader=(row:Physical)=>Promise<Buffer|null>;
type Request=Scope&{recipient:string;cutoff:number;max:number};
type ClearPart={start:number;end:number;room:string;grade:number;pages:string[]};
type Body={format:"CELLAR-DELIVERY-1";scope:Scope;recipient:string;cutoff:number;size:number;parts:ClearPart[];proof:Physical[]};
export type Receipt=Body&{stamp:string};

function stamp(value:Body){return hash(Buffer.from(JSON.stringify(value)));}
function ask(value:unknown):Request{
  const input=object(value,["lot","start","end","recipient","cutoff","max"]);
  return {...parseScope({lot:input.lot,start:input.start,end:input.end}),recipient:code(input.recipient),
    cutoff:integer(input.cutoff,MINUTE,4_000_000_000,"receipt cutoff"),
    max:integer(input.max,1,maxPages*PAGE_BYTES,"receipt evidence allowance")};
}
async function available(ref:Physical,read:ProofReader){
  const blob=await read(ref);
  return blob&&blob.length===PAGE_BYTES&&hash(blob)===ref.digest&&scanPage(blob).sequence===ref.page;
}
export async function issueReceipt(book:CaseBook,request:unknown,read:ProofReader){
  const {recipient,cutoff,max,...scope}=ask(request);
  const inspected=inspectLot(new Workshop(book,cutoff),scope);
  if(!inspected.known) return {issued:false as const,reason:inspected.reason};
  const blockers=inspected.segments.filter(row=>row.state!=="clear");
  if(blockers.length){
    return {issued:false as const,reason:"process still has held intervals",blockers,
      ready:inspected.segments.filter(row=>row.state==="clear").map(row=>[row.start,row.end])};
  }
  const size=totalBytes(inspected.proof);
  if(size>max) return {issued:false as const,reason:"physical evidence exceeds receipt allowance",size};
  for(const item of inspected.proof){
    if(!await available(item,read)) return {issued:false as const,reason:"physical evidence is absent or changed",ref:item};
  }
  const parts=inspected.segments.map(({start,end,room,grade,proof}):ClearPart=>{
    if(room===null||grade===null||grade===0) throw new Error("approved material lacks a room or grade");
    return {start,end,room,grade,pages:proof.map(positionKey)};
  });
  const body:Body={format:"CELLAR-DELIVERY-1",scope,recipient,cutoff,size,parts,proof:inspected.proof};
  return {issued:true as const,receipt:{...body,stamp:stamp(body)}};
}
function proofEntry(value:unknown):Physical{
  const raw=object(value,["caseId","page","start","end","digest"]);
  const start=integer(raw.start,0,MAX_CASE-PAGE_BYTES,"physical start");
  if(start%PAGE_BYTES||start+PAGE_BYTES!==raw.end) throw new RangeError("unbalanced physical page extent");
  return {caseId:code(raw.caseId),page:integer(raw.page,1,9_999_999,"page sequence"),start,end:start+PAGE_BYTES,digest:hashString(raw.digest)};
}
function parsePart(value:unknown,begin:number,end:number,keys:Set<string>):ClearPart{
  const raw=object(value,["start","end","room","grade","pages"]);
  if(raw.start!==begin) throw new RangeError("receipt parts must cover a continuous window");
  if(!Array.isArray(raw.pages)||!raw.pages.length||raw.pages.length>keys.size||
    new Set(raw.pages).size!==raw.pages.length||raw.pages.some(page=>typeof page!=="string"||!keys.has(page))){
    throw new RangeError("receipt part includes unknown physical evidence");
  }
  return {start:begin,end:integer(raw.end,begin+1,end,"receipt part end"),room:code(raw.room),
    grade:integer(raw.grade,1,3,"receipt quality grade"),pages:raw.pages};
}
export function readReceipt(raw:unknown):Receipt{
  const value=object(raw,["format","scope","recipient","cutoff","size","parts","proof","stamp"]);
  if(value.format!=="CELLAR-DELIVERY-1") throw new TypeError("unknown receipt format");
  if(!Array.isArray(value.parts)||!value.parts.length||value.parts.length>2880||
    !Array.isArray(value.proof)||!value.proof.length||value.proof.length>maxPages){
    throw new TypeError("receipt parts or proof count is outside limits");
  }
  const scope=parseScope(value.scope);
  const proof=value.proof.map(proofEntry);
  const keys=new Set(proof.map(positionKey));
  if(keys.size!==proof.length||new Set(proof.map(row=>row.caseId+":"+row.start)).size!==proof.length){
    throw new RangeError("receipt evidence repeats physical storage");
  }
  const size=integer(value.size,1,maxPages*PAGE_BYTES,"receipt physical size");
  if(totalBytes(proof)!==size) throw new RangeError("receipt physical size differs");
  let start=scope.start;
  const parts=value.parts.map(rawPart=>{
    const next=parsePart(rawPart,start,scope.end,keys);
    start=next.end;
    return next;
  });
  if(start!==scope.end||new Set(parts.flatMap(row=>row.pages)).size!==proof.length){
    throw new RangeError("receipt has missing coverage or unused evidence");
  }
  const body:Body={format:value.format,scope,recipient:code(value.recipient),
    cutoff:integer(value.cutoff,MINUTE,4_000_000_000,"receipt time"),size,parts,proof};
  if(stamp(body)!==value.stamp) throw new RangeError("receipt stamp differs");
  return {...body,stamp:value.stamp as string};
}
export async function recoverReceipt(raw:unknown,book:CaseBook,read:ProofReader){
  const receipt=readReceipt(raw);
  const renewed=await issueReceipt(book,{...receipt.scope,recipient:receipt.recipient,cutoff:receipt.cutoff,max:receipt.size},read);
  if(!renewed.issued||renewed.receipt.stamp!==receipt.stamp){
    return {verified:false as const,receipt,reason:"archived release differs from source at its original time"};
  }
  return {verified:true as const,receipt,proof:uniquePages(receipt.proof)};
}
