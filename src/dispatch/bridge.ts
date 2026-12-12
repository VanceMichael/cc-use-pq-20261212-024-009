import {code,hash,integer,object} from "../codec/fields.js";
import {uniquePages,positionKey,totalBytes,type CaseBook,type Physical} from "../codec/cases.js";
import {issueReceipt,readReceipt,type ProofReader,type Receipt} from "./receipt.js";
import {MINUTE} from "../codec/events.js";

type Move={past:Receipt;limit:number;recipient:string};
function requests(input:unknown):Move[]{
  if(!Array.isArray(input)||!input.length||input.length>25) throw new RangeError("bridge must name between one and 25 receipts");
  const used=new Set<string>();
  return input.map(raw=>{
    const row=object(raw,["prior","limit","recipient"]);
    const past=readReceipt(row.prior);
    if(used.has(past.stamp)) throw new RangeError("bridge repeats the previous receipt");
    used.add(past.stamp);
    return {past,limit:integer(row.limit,1,1024*1024,"replacement receipt capacity"),recipient:code(row.recipient)};
  });
}
async function readable(row:Physical,read:ProofReader){
  const data=await read(row);
  return data?.length===row.end-row.start&&hash(data)===row.digest;
}
export async function bridge(book:CaseBook,input:unknown,at:number,budget:number,read:ProofReader){
  integer(at,MINUTE,4_000_000_000,"bridge observation time");
  integer(budget,1,8*1024*1024,"bridge transport capacity");
  const material=new Map<string,Physical>();
  const completed=[];
  const held=[];
  let physical=0;
  for(const request of requests(input)){
    const {past,recipient,limit}=request;
    if(at<past.cutoff){held.push({old:past.stamp,reason:"new observation predates receipt"});continue;}
    const missing=[];
    for(const row of past.proof) if(!await readable(row,read)) missing.push(row);
    if(missing.length){
      held.push({old:past.stamp,reason:"previous receipt is missing physical evidence",missing});
      continue;
    }
    const current=await issueReceipt(book,{...past.scope,cutoff:at,recipient,max:limit},read);
    if(!current.issued){
      held.push({old:past.stamp,reason:current.reason});
      continue;
    }
    const keep=uniquePages([...past.proof,...current.receipt.proof]).filter(row=>!material.has(positionKey(row)));
    const extra=totalBytes(keep);
    if(extra+physical>budget){
      held.push({old:past.stamp,reason:"not enough space for independent old and new receipts",extra});
      continue;
    }
    physical+=extra;
    for(const row of keep) material.set(positionKey(row),row);
    completed.push({past:past.stamp,current:current.receipt,extra});
  }
  return {at,budget,physical,completed,held,proof:uniquePages(material.values())};
}
