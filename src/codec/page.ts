import {decodeEvent,encodeEvent,type Event} from "./events.js";
import {hash,integer,readShort,readWord,writeShort,writeWord,type Version} from "./fields.js";

export const PAGE_BYTES=1024;
const HEADER_BYTES=48;
const MAX_RECORDS=30;
const MAX_PAYLOAD=PAGE_BYTES-HEADER_BYTES;
const magic=Buffer.from("CELL");
const maxSequence=9_999_999;
type RawRecord={body:Buffer;offset:number;length:number};
export type PageProblem={offset:number;length:number;message:string};
export type PageScan={
  version:Version;
  sequence:number;
  entries:{event:Event;offset:number;length:number}[];
  problems:PageProblem[];
};
function sum(b:Buffer,size:number){
  return hash(Buffer.concat([b.subarray(0,16),b.subarray(HEADER_BYTES,HEADER_BYTES+size)]));
}
function pageFields(page:Buffer):{version:Version;sequence:number;count:number;end:number}{
  if(page.length!==PAGE_BYTES) throw new RangeError("incomplete physical page");
  if(!page.subarray(0,4).equals(magic)) throw new TypeError("unknown sample case page marker");
  const version=page[4];
  if(version!==1&&version!==2) throw new TypeError("unsupported sample case version");
  if(page[5]||page[14]||page[15]) throw new TypeError("unsupported envelope options");
  const size=integer(readShort(page,6,version),3,MAX_PAYLOAD,"page data length");
  const count=integer(readShort(page,12,version),1,MAX_RECORDS,"page record count");
  const sequence=integer(readWord(page,8,version),1,maxSequence,"page order");
  const end=HEADER_BYTES+size;
  if(page.subarray(16,48).toString("hex")!==sum(page,size)) throw new RangeError("page checksum does not match");
  if(page.subarray(end).some(byte=>byte!==0)) throw new RangeError("unused bytes in physical page are nonzero");
  return {version,count,sequence,end};
}
function slices(page:Buffer,end:number,count:number,version:Version){
  const result:RawRecord[]=[];
  let offset=HEADER_BYTES;
  for(let index=0;index<count;index++){
    if(offset+2>end) throw new RangeError("missing record length");
    const size=integer(readShort(page,offset,version),1,MAX_PAYLOAD-2,"record length");
    const next=offset+size+2;
    if(next>end) throw new RangeError("declared record runs past page payload");
    result.push({offset,length:next-offset,body:page.subarray(offset+2,next)});
    offset=next;
  }
  if(offset!==end) throw new RangeError("declared record count leaves surplus page bytes");
  return result;
}
export function scanPage(page:Buffer):PageScan {
  const {version,sequence,count,end}=pageFields(page);
  const entries:PageScan["entries"]=[];
  const problems:PageProblem[]=[];
  for(const {body,offset,length} of slices(page,end,count,version)){
    try {
      entries.push({event:decodeEvent(body,version),offset,length});
    }catch(error){
      if(!(error instanceof Error)) throw error;
      problems.push({offset,length,message:error.message});
    }
  }
  return {version,sequence,entries,problems};
}
export function wrapBodies(version:Version,sequence:number,bodies:Buffer[]){
  integer(version,1,2,"page version");
  integer(sequence,1,maxSequence,"page sequence");
  integer(bodies.length,1,MAX_RECORDS,"page record count");
  const size=bodies.reduce((sum,b)=>sum+b.length+2,0);
  integer(size,3,MAX_PAYLOAD,"occupied page bytes");
  const page=Buffer.alloc(PAGE_BYTES);
  magic.copy(page);
  page[4]=version;
  writeShort(page,size,6,version);
  writeWord(page,sequence,8,version);
  writeShort(page,bodies.length,12,version);
  let offset=HEADER_BYTES;
  for(const body of bodies){
    integer(body.length,1,MAX_PAYLOAD-2,"encoded record size");
    writeShort(page,body.length,offset,version);
    body.copy(page,offset+2);
    offset+=body.length+2;
  }
  Buffer.from(sum(page,size),"hex").copy(page,16);
  return page;
}
export function encodeCase(events:Event[],version:Version){
  integer(events.length,1,24000,"case event count");
  const pages:Buffer[]=[];
  let used=0;
  let bodies:Buffer[]=[];
  for(const event of events){
    const body=encodeEvent(event,version);
    if(bodies.length===MAX_RECORDS||used+body.length+2>MAX_PAYLOAD){
      pages.push(wrapBodies(version,pages.length+1,bodies));
      bodies=[];
      used=0;
    }
    bodies.push(body);
    used+=body.length+2;
  }
  if(bodies.length) pages.push(wrapBodies(version,pages.length+1,bodies));
  return Buffer.concat(pages);
}
