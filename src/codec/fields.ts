import {createHash} from "node:crypto";

const codePattern=/^[A-Z][A-Z0-9-]{0,31}$/;
const utf8=new TextDecoder("utf-8",{fatal:true});

export function integer(input:unknown,min:number,max:number,name:string):number {
  if(typeof input!=="number"||!Number.isSafeInteger(input)||input<min||input>max){
    throw new RangeError(name+" is outside its allowed range");
  }
  return input;
}
export function code(input:unknown):string{
  if(typeof input!=="string"||!codePattern.test(input)) throw new TypeError("invalid workshop identifier");
  return input;
}
export function words(input:unknown,max:number):string{
  if(typeof input!=="string"||!input.trim()||Buffer.byteLength(input)>max||/[\p{Cc}\p{Cs}]/u.test(input)){
    throw new TypeError("invalid workshop label");
  }
  return input;
}
export function object(input:unknown,keys:readonly string[]):Record<string,unknown>{
  if(!input||typeof input!=="object"||Array.isArray(input)) throw new TypeError("a workshop object is required");
  const value=input as Record<string,unknown>;
  if(Object.keys(value).length!==keys.length||keys.some(key=>!Object.hasOwn(value,key))){
    throw new TypeError("workshop object has missing or extra fields");
  }
  return value;
}
export function hash(input:Uint8Array):string{
  return createHash("sha256").update(input).digest("hex");
}
export function hashString(input:unknown):string{
  if(typeof input!=="string"||!/^[a-f0-9]{64}$/.test(input)) throw new TypeError("invalid physical digest");
  return input;
}
export type Version=1|2;
const epoch=1_000_000;

export function readShort(b:Buffer,at:number,v:Version){
  return v===1?b.readUInt16LE(at):b.readUInt16BE(at);
}
export function readWord(b:Buffer,at:number,v:Version){
  return v===1?b.readUInt32LE(at):b.readUInt32BE(at);
}
export function writeShort(b:Buffer,n:number,at:number,v:Version){
  if(v===1)b.writeUInt16LE(n,at);
  else b.writeUInt16BE(n,at);
}
export function writeWord(b:Buffer,n:number,at:number,v:Version){
  if(v===1)b.writeUInt32LE(n,at);
  else b.writeUInt32BE(n,at);
}
export class Cursor {
  private position=0;
  constructor(private readonly data:Buffer,readonly version:Version){}
  take(bytes:number):Buffer{
    if(this.position+bytes>this.data.length) throw new RangeError("record field runs past its declared boundary");
    const start=this.position;
    this.position+=bytes;
    return this.data.subarray(start,this.position);
  }
  byte(){return this.take(1)[0];}
  short(){return readShort(this.take(2),0,this.version);}
  word(){return readWord(this.take(4),0,this.version);}
  clock(){return integer(this.word()+(this.version===1?epoch:0),epoch,4_000_000_000,"event observation time");}
  identifier(){return code(utf8.decode(this.take(this.byte())));}
  label(max:number){return words(utf8.decode(this.take(this.byte())),max);}
  done(){
    if(this.position!==this.data.length) throw new RangeError("unexpected data after record");
  }
}
export class RecordWriter{
  private data:Buffer[]=[];
  constructor(readonly version:Version){}
  byte(number:number){
    this.data.push(Buffer.of(integer(number,0,255,"byte")));
  }
  short(number:number){
    const chunk=Buffer.alloc(2);
    writeShort(chunk,integer(number,0,65535,"short"),0,this.version);
    this.data.push(chunk);
  }
  word(number:number){
    const chunk=Buffer.alloc(4);
    writeWord(chunk,integer(number,0,4_294_967_295,"word"),0,this.version);
    this.data.push(chunk);
  }
  clock(n:number){this.word(integer(n,epoch,4_000_000_000,"event time")-(this.version===1?epoch:0));}
  identifier(s:string){this.label(code(s),32);}
  label(s:string,max:number){
    const b=Buffer.from(words(s,max));
    this.byte(b.length);
    this.data.push(b);
  }
  body(){return Buffer.concat(this.data);}
}
