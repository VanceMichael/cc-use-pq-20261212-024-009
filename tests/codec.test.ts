import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {formBook,totalBytes,uniquePages,MAX_CASE} from "../src/codec/cases.js";
import {encodeEvent,decodeEvent} from "../src/codec/events.js";
import {scanPage,encodeCase,wrapBodies,PAGE_BYTES} from "../src/codec/page.js";
import {boundedFile,fromFiles,manifest} from "../src/codec/files.js";
import {checkRange,compareCases} from "../src/codec/inspection.js";
import {writeShort} from "../src/codec/fields.js";
import {clock,sample,opened,quality,pause,custody,feed,material,brokenTail} from "../examples/fixtures.js";

test("the two storage revisions decode to identical complete business events",()=>{
  const values=[opened(),sample(0),quality(),custody(),pause(14,18)];
  for(const event of values){
    const old=encodeEvent(event,1),fresh=encodeEvent(event,2);
    assert.notDeepEqual(old,fresh);
    assert.deepEqual(decodeEvent(old,1),event);
    assert.deepEqual(decodeEvent(fresh,2),event);
    assert.throws(()=>decodeEvent(old.subarray(0,-1),1));
  }
  assert.deepEqual(scanPage(encodeCase(values,1)).entries.map(row=>row.event),values);
  assert.deepEqual(scanPage(encodeCase(values,2)).entries.map(row=>row.event),values);
});

test("invalid record semantics have exact offsets and preserve succeeding records",()=>{
  const valid=encodeEvent(sample(30),2);
  const bad=Buffer.from(valid);
  bad[0]=0;
  const raw=wrapBodies(2,4,[bad,valid]);
  const inspected=scanPage(raw);
  assert.equal(inspected.sequence,4);
  assert.equal(inspected.problems.length,1);
  assert.equal(inspected.problems[0].offset,48);
  assert.equal(inspected.problems[0].length,valid.length+2);
  assert.equal(inspected.entries[0].offset,48+valid.length+2);
  assert.deepEqual(inspected.entries[0].event,sample(30));
});

test("damaged page magic does not shift the boundary of the next page",()=>{
  const first=wrapBodies(1,1,[encodeEvent(sample(0),1)]);
  first[1]=0;
  const next=wrapBodies(2,2,[encodeEvent(sample(15),2)]);
  const result=formBook([{caseId:"SAMPLES",contents:Buffer.concat([first,next])}]);
  assert.equal(result.issues.length,1);
  assert.deepEqual([result.issues[0].start,result.issues[0].end],[0,PAGE_BYTES]);
  assert.equal(result.entries.length,1);
  assert.equal(result.entries[0].physical.start,PAGE_BYTES);
  assert.equal(result.entries[0].physical.page,2);
});

test("physical short tails do not produce complete records",()=>{
  const a=wrapBodies(1,1,[encodeEvent(opened(),1)]);
  const b=wrapBodies(2,2,[encodeEvent(sample(0),2)]);
  const contents=Buffer.concat([a,b.subarray(0,-23)]);
  const result=formBook([{caseId:"WORK",contents}]);
  assert.equal(result.entries.length,1);
  assert.equal(result.cases[0].bytes,contents.length);
  assert.equal(result.issues[0].message,"release case ends inside a page");
  assert.deepEqual([result.issues[0].start,result.issues[0].end],[PAGE_BYTES,contents.length]);
  assert.equal(result.entries[0].event.kind,"opening");
});

test("page numbers repeat only within a physical case",()=>{
  const a=wrapBodies(1,1,[encodeEvent(sample(0),1)]);
  const b=wrapBodies(2,1,[encodeEvent(sample(15),2)]);
  const result=formBook([{caseId:"BOX-A",contents:Buffer.concat([a,b])},{caseId:"BOX-B",contents:b}]);
  assert.equal(result.issues.length,1);
  assert.match(result.issues[0].message,/repeats/);
  assert.equal(result.issues[0].caseId,"BOX-A");
  assert.deepEqual(result.entries.map(row=>[row.physical.caseId,row.physical.page]),[["BOX-A",1],["BOX-B",1]]);
  assert.equal(totalBytes(uniquePages(result.entries.map(row=>row.physical))),2*PAGE_BYTES);
});

test("format validates reserved fields, count, checksums and physical padding",()=>{
  const raw=encodeCase([sample(15)],1);
  const altered=(offset:number,value:number)=>{
    const copy=Buffer.from(raw);
    copy[offset]=value;
    return copy;
  };
  assert.throws(()=>scanPage(altered(4,3)),/version/);
  assert.throws(()=>scanPage(altered(5,1)),/options/);
  assert.throws(()=>scanPage(altered(12,0)),/count/);
  assert.throws(()=>scanPage(altered(16,raw[16]^1)),/checksum/);
  assert.throws(()=>scanPage(altered(PAGE_BYTES-1,1)),/unused bytes/);
});

test("valid checksum cannot substitute for a correct record payload",()=>{
  const short=encodeEvent(sample(30),1).subarray(0,-1);
  const extra=Buffer.concat([encodeEvent(sample(30),1),Buffer.of(7)]);
  const page=wrapBodies(1,1,[short,extra,encodeEvent(sample(60),1)]);
  const result=scanPage(page);
  assert.equal(result.entries.length,1);
  assert.match(result.problems[0].message,/boundary/);
  assert.match(result.problems[1].message,/after record/);
  assert.deepEqual(result.entries[0].event,sample(60));
  assert.ok(result.problems[1].offset>result.problems[0].offset);
});

test("archive uses a stable order independent of manifest order",()=>{
  const files=feed();
  const first=formBook(files);
  const next=formBook([...files].reverse());
  assert.deepEqual(next,first);
  assert.deepEqual(first.cases.map(c=>c.caseId),["PLAN-A","PROCESS-A","QC-A","STORAGE-A"]);
  assert.throws(()=>formBook([files[0],files[0]]),/duplicate/);
  assert.throws(()=>formBook([{caseId:"LOWER",contents:Buffer.alloc(MAX_CASE+1)}]),/length/);
  assert.throws(()=>formBook([]),/count/);
});

test("numeric boundaries and signed textual lengths are checked",()=>{
  const raw=encodeCase([sample(30)],1);
  writeShort(raw,1000,6,1);
  assert.throws(()=>scanPage(raw),/page data length/);
  assert.throws(()=>encodeEvent(sample(2880),2),/sensor time/);
  assert.throws(()=>encodeEvent(sample(0,-1),1),/short/);
  assert.throws(()=>encodeEvent({...opened(),label:"a\u0002b"},2),/label/);
  assert.throws(()=>encodeEvent({...opened(),seen:clock-1},1),/event time/);
});

test("some changed bytes cannot reclaim a region from an independent case",()=>{
  const src=material("TANK",[sample(30),sample(60)],2);
  const second=material("TANK",[sample(30),sample(60,52)],2);
  const change=compareCases(src,second,2048);
  assert.equal(change.reviewed.length,1);
  assert.equal(change.reviewed[0].changed,true);
  assert.deepEqual(change.before,[]);
  assert.deepEqual(change.after,[]);
  assert.throws(()=>compareCases(src,{...second,caseId:"OTHER"},2048),/labels/);
  assert.throws(()=>compareCases(src,second,2047),/budget/);
});

test("inspection shows both occupied pages and exact short trailing bytes",()=>{
  const first=wrapBodies(1,1,[encodeEvent(sample(30),1)]);
  const next=wrapBodies(2,2,[encodeEvent(sample(60),2)]);
  const result=checkRange({caseId:"INPUT",contents:Buffer.concat([first,next.subarray(0,150)])},0,3);
  assert.equal(result.pages.length,2);
  assert.equal(result.pages[0].records,1);
  assert.equal(result.pages[0].format,1);
  assert.equal(result.pages[1].end,1174);
  assert.match(result.pages[1].error??"",/incomplete/);
  assert.throws(()=>checkRange({caseId:"INPUT",contents:first},0,81),/count/);
});

test("offline file loader locates physical evidence while preserving exact expected checksum",async()=>{
  const folder=await mkdtemp(join(tmpdir(),"cellar-codec-"));
  try{
    const path=join(folder,"source.cell");
    const index=join(folder,"case.json");
    const file=material("LOCAL",[sample(45)],2);
    await writeFile(path,file.contents);
    await writeFile(index,JSON.stringify([{caseId:file.caseId,path}]));
    const result=await fromFiles(await manifest(index));
    assert.deepEqual(result.book,formBook([file]));
    const reference=result.book.entries[0].physical;
    assert.deepEqual(await result.read(reference),file.contents);
    assert.equal(await result.read({...reference,start:1,end:1025}),null);
    await writeFile(path,brokenTail(file).contents);
    assert.equal(await result.read(reference),null);
    await assert.rejects(()=>boundedFile(index,1),/byte limit/);
  }finally{await rm(folder,{recursive:true,force:true});}
});

test("constructor makes bounded pages for enough readings to span multiple generations",()=>{
  const values=Array.from({length:190},(_,i)=>sample(i));
  for(const version of [1,2] as const){
    const data=encodeCase(values,version);
    assert.equal(data.length%PAGE_BYTES,0);
    assert.ok(data.length>4*PAGE_BYTES);
    const prepared=formBook([{caseId:"BULK",contents:data}]);
    assert.deepEqual(prepared.issues,[]);
    assert.deepEqual(prepared.entries.map(row=>row.event),values);
    const physical=uniquePages(prepared.entries.map(row=>row.physical));
    assert.deepEqual(physical.map(row=>row.page),Array.from({length:physical.length},(_,i)=>i+1));
    assert.equal(totalBytes(physical),data.length);
  }
});

test("different physical pages with equal decoded readings have separate physical identities",()=>{
  const first=material("BLUE",[sample(70)],1);
  const second=material("RED",[sample(70)],2);
  const report=formBook([first,second]);
  assert.deepEqual(report.entries[0].event,report.entries[1].event);
  const [a,b]=report.entries.map(row=>row.physical);
  assert.equal(a.page,b.page);
  assert.equal(a.start,b.start);
  assert.notEqual(a.digest,b.digest);
  assert.equal(uniquePages([a,b]).length,2);
});

test("unaddressable file paths and repeated custody labels are rejected offline",async()=>{
  const folder=await mkdtemp(join(tmpdir(),"cellar-index-"));
  try{
    const input=join(folder,"input.json");
    await writeFile(input,JSON.stringify([{caseId:"VALID",path:""}]));
    await assert.rejects(()=>manifest(input),/case file path/);
    const loop=[{caseId:"VALID",path:"/case"},{caseId:"VALID",path:"/other"}];
    await writeFile(input,JSON.stringify(loop));
    await assert.rejects(()=>manifest(input),/duplicate/);
    await writeFile(input,Buffer.of(0xf0,0x80,0x80));
    await assert.rejects(()=>manifest(input),/utf-8/i);
    await assert.rejects(()=>boundedFile(folder,100_000),/regular file/);
  }finally{await rm(folder,{recursive:true,force:true});}
});
