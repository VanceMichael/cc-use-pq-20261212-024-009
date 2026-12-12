import {mkdir,link,lstat,readdir,unlink,writeFile} from "node:fs/promises";
import {randomUUID} from "node:crypto";
import {join} from "node:path";
import {readJSON} from "../codec/files.js";
import {code,hashString,integer} from "../codec/fields.js";
import {readReceipt} from "./receipt.js";

const receiptName=/^([a-f0-9]{64})\.json$/;
async function ensure(directory:string){
  await mkdir(directory,{recursive:true,mode:0o700});
  if(!(await lstat(directory)).isDirectory()) throw new TypeError("receipt shelf is not a directory");
}
async function checked(directory:string,id:string){
  const path=join(directory,hashString(id)+".json");
  const info=await lstat(path);
  if(!info.isFile()) throw new TypeError("receipt is not a regular file");
  const receipt=readReceipt(await readJSON(path,6*1024*1024));
  if(receipt.stamp!==id) throw new Error("archive stamp is inconsistent with the requested receipt");
  return receipt;
}
export async function shelfReceipt(directory:string,raw:unknown){
  const receipt=readReceipt(raw);
  await ensure(directory);
  const path=join(directory,receipt.stamp+".json");
  const tmp=join(directory,"."+randomUUID());
  await writeFile(tmp,JSON.stringify(receipt)+"\n",{flag:"wx",mode:0o600});
  try{
    try{await link(tmp,path);}
    catch(error){
      if((error as NodeJS.ErrnoException).code!=="EEXIST") throw error;
      await checked(directory,receipt.stamp);
      return {created:false,id:receipt.stamp};
    }
    return {created:true,id:receipt.stamp};
  }finally{await unlink(tmp);}
}
export async function fetchReceipt(directory:string,id:string){
  await ensure(directory);
  return checked(directory,id);
}
export async function listShelf(directory:string,recipient:string,maximum:number){
  code(recipient);
  integer(maximum,1,300,"receipt shelf list size");
  await ensure(directory);
  const all=await readdir(directory,{withFileTypes:true});
  if(all.length>4000) throw new RangeError("receipt shelf contains too many files");
  const matches=[];
  for(const row of all){
    const match=receiptName.exec(row.name);
    if(!row.isFile()||!match)continue;
    const receipt=await checked(directory,match[1]);
    if(receipt.recipient===recipient) matches.push({id:receipt.stamp,lot:receipt.scope.lot,
      through:receipt.cutoff,size:receipt.size,period:[receipt.scope.start,receipt.scope.end]});
  }
  matches.sort((a,b)=>b.through-a.through||a.id.localeCompare(b.id,"en"));
  return {recipient,found:matches.length,items:matches.slice(0,maximum)};
}
