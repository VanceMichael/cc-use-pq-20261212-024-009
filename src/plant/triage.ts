import {code,integer,object} from "../codec/fields.js";
import {positionKey,uniquePages,totalBytes,type CaseBook,type Physical} from "../codec/cases.js";
import {Workshop} from "./ledger.js";
import {inspectLot} from "./release.js";
import {parseScope,spanSize,type Interval,type Scope} from "./window.js";

type Questions=Scope&{ticket:string;room:string;minGrade:number};
function receive(input:unknown):Questions[]{
  if(!Array.isArray(input)||!input.length||input.length>40) throw new RangeError("unsupported triage list count");
  const tickets=new Set<string>();
  return input.map(value=>{
    const row=object(value,["ticket","lot","start","end","room","minGrade"]);
    const ticket=code(row.ticket);
    if(tickets.has(ticket)) throw new RangeError("triage ticket repeats");
    tickets.add(ticket);
    return {...parseScope({lot:row.lot,start:row.start,end:row.end}),ticket,room:code(row.room),
      minGrade:integer(row.minGrade,1,3,"minimum grade")};
  });
}
type Held=Interval&{reasons:string[]};
type Decision={ticket:string;lot:string;ready:Interval[];held:Held[];missing:number;additional:number};
export function triage(book:CaseBook,raw:unknown,cutoff:number,limit:number){
  integer(limit,1,4*1024*1024,"triage total allowance");
  const system=new Workshop(book,cutoff);
  const material=new Map<string,Physical>();
  const decisions:Decision[]=[];
  let used=0;
  for(const request of receive(raw)){
    const state=inspectLot(system,request);
    const decision:Decision={ticket:request.ticket,lot:request.lot,ready:[],held:[],missing:0,additional:0};
    if(!state.known){
      decision.held.push({start:request.start,end:request.end,reasons:[state.reason]});
      decision.missing=request.end-request.start;
      decisions.push(decision);
      continue;
    }
    for(const row of state.segments){
      const {start,end}=row;
      const reasons=[...row.reasons];
      if(row.room!==request.room)reasons.push("room is not an authorized recipient");
      if((row.grade??0)<request.minGrade)reasons.push("quality is below the processing floor");
      if(reasons.length){
        decision.held.push({start,end,reasons});
        continue;
      }
      const newProof=row.proof.filter(item=>!material.has(positionKey(item)));
      const extra=totalBytes(newProof);
      if(used+extra>limit){
        decision.held.push({start,end,reasons:["insufficient capacity for the actual new physical pages"]});
        continue;
      }
      decision.additional+=extra;
      used+=extra;
      decision.ready.push({start,end});
      for(const item of newProof) material.set(positionKey(item),item);
    }
    decision.missing=decision.held.reduce((sum,row)=>sum+spanSize(row),0);
    decisions.push(decision);
  }
  return {cutoff,limit,used,decisions,proof:uniquePages(material.values())};
}
