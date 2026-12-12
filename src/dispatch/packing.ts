import {positionKey,totalBytes,uniquePages,type CaseBook,type Physical} from "../codec/cases.js";
import {code,hash,integer,object} from "../codec/fields.js";
import {MINUTE} from "../codec/events.js";
import {parseScope,type Scope} from "../plant/window.js";
import {issueReceipt,readReceipt,type ProofReader,type Receipt} from "./receipt.js";

type Ask=Scope&{recipient:string;maximum:number};
function orders(raw:unknown):Ask[]{
  if(!Array.isArray(raw)||!raw.length||raw.length>60) throw new RangeError("unsupported delivery order count");
  const existing=new Set<string>();
  return raw.map(value=>{
    const o=object(value,["recipient","lot","start","end","maximum"]);
    const scope=parseScope({lot:o.lot,start:o.start,end:o.end});
    const recipient=code(o.recipient);
    const index=[recipient,scope.lot,scope.start,scope.end].join(":");
    if(existing.has(index)) throw new TypeError("delivery order repeats a recipient and interval");
    existing.add(index);
    return {...scope,recipient,maximum:integer(o.maximum,1,1024*1024,"recipient receipt capacity")};
  });
}
export async function packCase(book:CaseBook,raw:unknown,cutoff:number,budget:number,read:ProofReader){
  integer(budget,1,6*1024*1024,"total dispatch capacity");
  integer(cutoff,MINUTE,4_000_000_000,"dispatch time");
  const position=new Map<string,Physical>();
  const accepted:Receipt[]=[];
  const held:{order:Ask;reason:string}[]=[];
  let used=0;
  for(const order of orders(raw)){
    const {maximum,...scope}=order;
    const result=await issueReceipt(book,{...scope,cutoff,max:maximum},read);
    if(!result.issued){held.push({order,reason:result.reason});continue;}
    const newProof=result.receipt.proof.filter(item=>!position.has(positionKey(item)));
    const bytes=totalBytes(newProof);
    if(used+bytes>budget){held.push({order,reason:"case cannot carry all newly required pages"});continue;}
    used+=bytes;
    for(const item of newProof) position.set(positionKey(item),item);
    accepted.push(result.receipt);
  }
  return {cutoff,budget,used,accepted,held,packed:uniquePages(position.values())};
}
export async function reconcileCase(a:unknown,b:unknown,maximum:number,read:ProofReader){
  integer(maximum,1,4*1024*1024,"combined archive budget");
  const prior=readReceipt(a),fresh=readReceipt(b);
  if(prior.scope.lot!==fresh.scope.lot||prior.recipient!==fresh.recipient||prior.cutoff>fresh.cutoff){
    return {merged:false as const,reason:"receipts must describe the same lot, recipient and ordered times"};
  }
  const oldKeys=new Set(prior.proof.map(positionKey));
  const newKeys=new Set(fresh.proof.map(positionKey));
  const combined=uniquePages([...prior.proof,...fresh.proof]);
  const bytes=totalBytes(combined);
  if(bytes>maximum)return {merged:false as const,reason:"combined receipts exceed archive capacity",bytes};
  const confirmed:Physical[]=[];
  const missing:Physical[]=[];
  for(const ref of combined){
    const data=await read(ref);
    if(data && data.length===ref.end-ref.start && ref.digest===hash(data)) confirmed.push(ref);
    else missing.push(ref);
  }
  return {merged:true as const,prior:prior.scope,fresh:fresh.scope,confirmed,missing,
    shared:confirmed.filter(row=>oldKeys.has(positionKey(row))&&newKeys.has(positionKey(row))),bytes};
}
