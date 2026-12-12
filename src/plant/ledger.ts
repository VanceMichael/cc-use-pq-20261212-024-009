import {code,integer} from "../codec/fields.js";
import {MINUTE,type Event} from "../codec/events.js";
import {type CaseBook,type Trace} from "../codec/cases.js";

export type At<K extends Event["kind"]>=Trace&{event:Extract<Event,{kind:K}>};
export type Conflict={lot:string;id:string;kind:Event["kind"];revision:number;entries:Trace[]};
export type History={active:Trace[];conflicts:Conflict[]};

function signature(row:Trace){
  return JSON.stringify(row.event);
}
function sequence(a:Trace,b:Trace){
  return b.event.revision-a.event.revision||b.event.seen-a.event.seen||
    a.physical.caseId.localeCompare(b.physical.caseId,"en")||a.offset-b.offset;
}
export function tableAt(input:readonly Trace[],cutoff:number):History{
  integer(cutoff,MINUTE,4_000_000_000,"observation cutoff");
  const slots=new Map<string,Trace[]>();
  for(const row of input){
    if(row.event.seen>cutoff) continue;
    const index=[row.event.kind,row.event.lot,row.event.id].join("/");
    const group=slots.get(index);
    if(group) group.push(row);
    else slots.set(index,[row]);
  }
  const active:Trace[]=[];
  const conflicts:Conflict[]=[];
  for(const group of slots.values()){
    group.sort(sequence);
    const premier=group[0];
    const same=group.filter(row=>row.event.revision===premier.event.revision);
    if(same.some(row=>signature(row)!==signature(premier))){
      const {lot,id,kind,revision}=premier.event;
      conflicts.push({lot,id,kind,revision,entries:same});
    }else active.push(premier);
  }
  return {active,conflicts};
}
export function byKind<K extends Event["kind"]>(history:History,kind:K):At<K>[]{
  return history.active.filter((row):row is At<K>=>row.event.kind===kind);
}
export class Workshop {
  private readonly lots=new Map<string,Trace[]>();
  constructor(book:CaseBook,readonly cutoff:number){
    integer(cutoff,MINUTE,4_000_000_000,"workshop observation cutoff");
    for(const row of book.entries){
      if(row.event.seen>cutoff) continue;
      const list=this.lots.get(row.event.lot);
      if(list) list.push(row);
      else this.lots.set(row.event.lot,[row]);
    }
  }
  labels(){return [...this.lots.keys()].sort();}
  read(lot:string){
    return tableAt(this.lots.get(code(lot))??[],this.cutoff);
  }
}
