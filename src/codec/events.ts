import {Cursor,RecordWriter,integer,type Version} from "./fields.js";

export const MINUTE=1_000_000;
export const MAX_TICK=2880;
type Base={id:string;lot:string;seen:number;revision:number};
export type Opening=Base&{kind:"opening";room:string;minutes:number;lower:number;upper:number;gap:number;label:string};
export type Sample=Base&{kind:"sample";tick:number;value:number;station:string};
export type Pledge=Base&{kind:"pledge";start:number;end:number;grade:number;operator:string};
export type Holding=Base&{kind:"holding";start:number;end:number;room:string;received:boolean};
export type Freeze=Base&{kind:"freeze";start:number;end:number;reason:string};
export type Event=Opening|Sample|Pledge|Holding|Freeze;

function readCommon(c:Cursor):Base{
  return {id:c.identifier(),lot:c.identifier(),seen:c.clock(),revision:integer(c.short(),1,4096,"revision")};
}
function span(c:Cursor){
  const start=integer(c.short(),0,MAX_TICK-1,"span start");
  const end=integer(c.short(),start+1,MAX_TICK,"span end");
  return {start,end};
}
export function decodeEvent(data:Buffer,version:Version):Event{
  const c=new Cursor(data,version);
  const tag=c.byte();
  const common=readCommon(c);
  let result:Event;
  switch(tag){
    case 1:{
      const room=c.identifier();
      const minutes=integer(c.short(),1,MAX_TICK,"declared process duration");
      const lower=integer(c.short(),0,999,"minimum simulated reading");
      const upper=integer(c.short(),lower,999,"maximum simulated reading");
      const gap=integer(c.short(),1,MAX_TICK,"maximum coverage gap");
      const label=c.label(75);
      result={...common,kind:"opening",room,minutes,lower,upper,gap,label};
      break;
    }
    case 2:{
      const tick=integer(c.short(),0,MAX_TICK-1,"sensor time");
      const value=integer(c.short(),0,999,"simulated reading");
      result={...common,kind:"sample",tick,value,station:c.identifier()};
      break;
    }
    case 3:{
      const interval=span(c);
      const grade=integer(c.byte(),0,3,"test grade");
      result={...common,kind:"pledge",...interval,grade,operator:c.identifier()};
      break;
    }
    case 4:{
      const interval=span(c);
      const room=c.identifier();
      result={...common,kind:"holding",...interval,room,received:integer(c.byte(),0,1,"received flag")===1};
      break;
    }
    case 5:{
      const interval=span(c);
      result={...common,kind:"freeze",...interval,reason:c.label(90)};
      break;
    }
    default:throw new TypeError("unknown process record kind");
  }
  c.done();
  return result;
}
const tags={opening:1,sample:2,pledge:3,holding:4,freeze:5} as const;
export function encodeEvent(value:Event,version:Version):Buffer{
  const writer=new RecordWriter(version);
  writer.byte(tags[value.kind]);
  writer.identifier(value.id);
  writer.identifier(value.lot);
  writer.clock(value.seen);
  writer.short(value.revision);
  switch(value.kind){
    case "opening":
      writer.identifier(value.room);
      writer.short(value.minutes);
      writer.short(value.lower);
      writer.short(value.upper);
      writer.short(value.gap);
      writer.label(value.label,75);
      break;
    case "sample":
      writer.short(value.tick);
      writer.short(value.value);
      writer.identifier(value.station);
      break;
    case "pledge":
      writer.short(value.start);
      writer.short(value.end);
      writer.byte(value.grade);
      writer.identifier(value.operator);
      break;
    case "holding":
      writer.short(value.start);
      writer.short(value.end);
      writer.identifier(value.room);
      writer.byte(value.received?1:0);
      break;
    case "freeze":
      writer.short(value.start);
      writer.short(value.end);
      writer.label(value.reason,90);
      break;
  }
  const body=writer.body();
  decodeEvent(body,version);
  return body;
}
