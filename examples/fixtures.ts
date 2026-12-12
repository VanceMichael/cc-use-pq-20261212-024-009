import {type CaseBytes,type Physical} from "../src/codec/cases.js";
import {encodeCase} from "../src/codec/page.js";
import {hash,type Version} from "../src/codec/fields.js";
import {type Event,type Freeze,type Holding,type Opening,type Pledge,type Sample,MINUTE} from "../src/codec/events.js";

export const clock=MINUTE;
export const fixtureLot="LOT-ALPHA";
export function opened(lot=fixtureLot,room="CELLAR-A"):Opening{
  return {kind:"opening",id:"PLAN",lot,seen:clock,revision:1,room,minutes:90,lower:40,upper:60,gap:30,label:"模拟留样"};
}
export function sample(tick:number,value=50,lot=fixtureLot,station="STATION-RED"):Sample{
  return {kind:"sample",id:"READ-"+tick,lot,revision:1,seen:clock+10,tick,value,station};
}
export function quality(start=0,end=90,grade=2,lot=fixtureLot):Pledge{
  return {kind:"pledge",id:"GRADE",lot,revision:1,seen:clock+20,start,end,grade,operator:"QC-DESK"};
}
export function custody(start=0,end=90,room="CELLAR-A",lot=fixtureLot):Holding{
  return {kind:"holding",id:"CUSTODY",lot,revision:1,seen:clock+25,start,end,room,received:true};
}
export function pause(start:number,end:number,lot=fixtureLot):Freeze{
  return {kind:"freeze",id:"RECHECK",lot,revision:1,seen:clock+30,start,end,reason:"等待仪器复扫"};
}
export function material(caseId:string,events:Event[],version:Version=1):CaseBytes{
  return {caseId,contents:encodeCase(events,version)};
}
export function feed(lot=fixtureLot,suffix="A"){
  return [
    material("PLAN-"+suffix,[opened(lot)]),
    material("PROCESS-"+suffix,[sample(0,50,lot),sample(30,51,lot),sample(60,49,lot)],2),
    material("QC-"+suffix,[quality(0,90,2,lot)],2),
    material("STORAGE-"+suffix,[custody(0,90,"CELLAR-A",lot)]),
  ];
}
export function reader(files:CaseBytes[]){
  const sources=new Map(files.map(file=>[file.caseId,file.contents]));
  return async (input:Physical)=>{
    const result=sources.get(input.caseId)?.subarray(input.start,input.end);
    return result&&hash(result)===input.digest?result:null;
  };
}
export function brokenTail(file:CaseBytes){
  return {...file,contents:file.contents.subarray(0,file.contents.length-1)};
}
export function right(lot=fixtureLot){
  return {lot,start:0,end:90};
}
export function receiptRequest(lot=fixtureLot,recipient="OUTLET-A"){
  return {lot,start:0,end:90,recipient,cutoff:clock+65,max:8192};
}
