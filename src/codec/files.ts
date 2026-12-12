import {open} from "node:fs/promises";
import {MAX_CASE,TOTAL_CASE,emptyBook,ordered,recordCase,type Physical} from "./cases.js";
import {code,hash,integer,object} from "./fields.js";
import {PAGE_BYTES,scanPage} from "./page.js";

type CaseFile={caseId:string;path:string};
export async function boundedFile(path:string,limit:number){
  const handle=await open(path,"r");
  try{
    const first=await handle.stat();
    if(!first.isFile()||first.size>limit) throw new RangeError("input is not a regular file within its byte limit");
    const buffer=Buffer.alloc(first.size+1);
    let count=0;
    while(count<buffer.length){
      const {bytesRead}=await handle.read(buffer,count,buffer.length-count,count);
      if(!bytesRead) break;
      count+=bytesRead;
    }
    const next=await handle.stat();
    if(count!==first.size||first.ctimeMs!==next.ctimeMs||first.mtimeMs!==next.mtimeMs){
      throw new Error("input changed during the read");
    }
    return buffer.subarray(0,count);
  }finally{await handle.close();}
}
export async function readJSON(path:string,limit=64*1024):Promise<unknown>{
  const content=await boundedFile(path,limit);
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(content));
}
export async function manifest(path:string){
  const value=await readJSON(path);
  if(!Array.isArray(value)) throw new TypeError("case manifest must be an array of file entries");
  const entries=value.map(raw=>{
    const row=object(raw,["caseId","path"]);
    if(typeof row.path!=="string"||!row.path||row.path.length>4096||row.path.includes("\0")){
      throw new TypeError("invalid case file path");
    }
    return {caseId:code(row.caseId),path:row.path};
  });
  return ordered(entries);
}
export async function fromFiles(entries:CaseFile[]){
  const book=emptyBook();
  const paths=new Map<string,string>();
  let total=0;
  for(const {caseId,path} of ordered(entries)){
    const bytes=await boundedFile(path,Math.min(MAX_CASE,TOTAL_CASE-total));
    total+=bytes.length;
    recordCase(book,caseId,bytes);
    paths.set(caseId,path);
  }
  async function read(row:Physical){
    const path=paths.get(row.caseId);
    if(!path||!Number.isSafeInteger(row.start)||row.start<0||row.start%PAGE_BYTES||
      row.end!==row.start+PAGE_BYTES||row.end>MAX_CASE) return null;
    let handle;
    try{handle=await open(path,"r");}
    catch(error){
      if((error as NodeJS.ErrnoException).code==="ENOENT") return null;
      throw error;
    }
    try{
      if(!(await handle.stat()).isFile()) return null;
      const result=Buffer.alloc(PAGE_BYTES);
      let count=0;
      while(count<result.length){
        const {bytesRead}=await handle.read(result,count,result.length-count,row.start+count);
        if(!bytesRead) return null;
        count+=bytesRead;
      }
      if(hash(result)!==row.digest||scanPage(result).sequence!==row.page) return null;
      return result;
    }finally{await handle.close();}
  }
  return {book,read};
}
export function safeMaximum(value:unknown){
  return integer(value,1,TOTAL_CASE,"physical proof budget");
}
