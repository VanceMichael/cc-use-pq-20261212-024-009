import {type CaseBook,totalBytes,uniquePages,type Physical} from "../codec/cases.js";
import {integer} from "../codec/fields.js";
import {MINUTE} from "../codec/events.js";
import {Workshop} from "../plant/ledger.js";
import {inspectLot,type Segment} from "../plant/release.js";
import {boundaries,inside,spanSize} from "../plant/window.js";
import {readReceipt,recoverReceipt,type ProofReader} from "./receipt.js";

type Span={start:number;end:number;current:"kept"|"wait"|"moved"|"grade";basis:string};
function disposition(previous:ReturnType<typeof readReceipt>["parts"][number],next:Segment){
  if(next.state==="blocked") return {current:"wait" as const,basis:next.reasons.join("; ")};
  if(previous.room!==next.room) return {current:"moved" as const,basis:"approved material now belongs to a different room"};
  if(previous.grade!==next.grade) return {current:"grade" as const,basis:"quality grade differs from the issued receipt"};
  return {current:"kept" as const,basis:"current evidence agrees with the original release"};
}
export async function reviewRecall(book:CaseBook,raw:unknown,cutoff:number,max:number,read:ProofReader){
  const previous=readReceipt(raw);
  integer(cutoff,previous.cutoff,4_000_000_000,"recall review cutoff");
  integer(max,1,4*1024*1024,"recall evidence capacity");
  const original=await recoverReceipt(previous,book,read);
  const next=inspectLot(new Workshop(book,cutoff),previous.scope);
  if(!next.known){
    return {known:false as const,archived:original.verified,reason:next.reason,original:previous.stamp};
  }
  const steps:Span[]=[];
  const refs:Physical[]=[...previous.proof];
  for(const span of boundaries(previous.scope,[...previous.parts,...next.segments])){
    const prior=previous.parts.find(row=>inside(row,span.start));
    const updated=next.segments.find(row=>inside(row,span.start));
    if(!prior||!updated) throw new Error("recall review encountered an unexplained interval");
    const decision=disposition(prior,updated);
    refs.push(...updated.proof);
    const last=steps.at(-1);
    if(last?.current===decision.current&&last.basis===decision.basis) last.end=span.end;
    else steps.push({...span,...decision});
  }
  const material=uniquePages(refs);
  const bytes=totalBytes(material);
  if(bytes>max) return {known:false as const,archived:original.verified,reason:"recall proof exceeds capacity",bytes};
  return {known:true as const,archived:original.verified,original:previous.stamp,cutoff,steps,bytes,material};
}
export async function recallBatch(book:CaseBook,raw:unknown,cutoff:number,budget:number,read:ProofReader){
  if(!Array.isArray(raw)||!raw.length||raw.length>36) throw new RangeError("recall list length is unsupported");
  integer(cutoff,MINUTE,4_000_000_000,"batch recall time");
  integer(budget,1,8*1024*1024,"whole recall capacity");
  const checked=new Set<string>();
  const ready=[];
  const held=[];
  let material:Physical[]=[];
  for(const item of raw){
    const receipt=readReceipt(item);
    if(checked.has(receipt.stamp)) throw new TypeError("recall receipt repeats");
    checked.add(receipt.stamp);
    const outcome=await reviewRecall(book,receipt,cutoff,Math.min(4*1024*1024,budget),read);
    if(!outcome.known){held.push({receipt:receipt.stamp,reason:outcome.reason});continue;}
    const next=uniquePages([...material,...outcome.material]);
    if(totalBytes(next)>budget){held.push({receipt:receipt.stamp,reason:"joint schedule has insufficient recall capacity"});continue;}
    material=next;
    ready.push({receipt:receipt.stamp,archived:outcome.archived,steps:outcome.steps,
      changing:outcome.steps.filter(row=>row.current!=="kept").reduce((sum,row)=>sum+spanSize(row),0)});
  }
  return {cutoff,budget,ready,held,material,bytes:totalBytes(material)};
}
