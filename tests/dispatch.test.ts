import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,readdir,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {formBook,totalBytes} from "../src/codec/cases.js";
import {issueReceipt,readReceipt,recoverReceipt} from "../src/dispatch/receipt.js";
import {deskList} from "../src/dispatch/desk.js";
import {packCase,reconcileCase} from "../src/dispatch/packing.js";
import {bridge} from "../src/dispatch/bridge.js";
import {reviewRecall,recallBatch} from "../src/dispatch/recall.js";
import {shelfReceipt,fetchReceipt,listShelf} from "../src/dispatch/shelf.js";
import {clock,custody,feed,fixtureLot,material,pause,quality,reader,receiptRequest,right} from "../examples/fixtures.js";

async function prepared(){
  const files=feed();
  const book=formBook(files);
  const read=reader(files);
  const request=receiptRequest();
  const outcome=await issueReceipt(book,request,read);
  assert.ok(outcome.issued);
  return {files,book,read,request,receipt:outcome.receipt};
}

test("complete receipts retain exact original physical page positions",async()=>{
  const {book,read,receipt}=await prepared();
  assert.equal(receipt.size,4096);
  assert.equal(receipt.proof.length,4);
  assert.equal(receipt.proof.every(ref=>ref.start===0&&ref.end===1024),true);
  assert.equal(receipt.parts.length,3);
  assert.deepEqual(receipt.parts.map(part=>part.end),[30,60,90]);
  assert.deepEqual(readReceipt(JSON.parse(JSON.stringify(receipt))),receipt);
  assert.ok((await recoverReceipt(receipt,book,read)).verified);
  assert.throws(()=>readReceipt({...receipt,stamp:"f".repeat(64)}),/stamp/);
});

test("changing an archived page invalidates verification even with a correct receipt",async()=>{
  const {files,book,receipt}=await prepared();
  const changed=material("QC-A",[quality(0,90,3)],2);
  const read=reader(files.map(file=>file.caseId===changed.caseId?changed:file));
  const verified=await recoverReceipt(receipt,book,read);
  assert.equal(verified.verified,false);
  assert.deepEqual(verified.receipt.scope,right());
  const missing=await recoverReceipt(receipt,book,async()=>null);
  assert.equal(missing.verified,false);
  const wrong=[...receipt.proof,receipt.proof[0]];
  assert.throws(()=>readReceipt({...receipt,proof:wrong}),/repeats/);
});

test("one byte less than a receipt cap blocks a physically complete issue",async()=>{
  const {book,read,request,receipt}=await prepared();
  const exact=await issueReceipt(book,{...request,max:receipt.size},read);
  assert.ok(exact.issued);
  assert.equal(exact.receipt.stamp,receipt.stamp);
  const smaller=await issueReceipt(book,{...request,max:receipt.size-1},read);
  assert.ok(!smaller.issued);
  assert.match(smaller.reason,/allowance/);
  const cold=await issueReceipt(book,{...request,cutoff:clock},read);
  assert.ok(!cold.issued);
  assert.deepEqual(cold.ready,[]);
});

test("combined transport does not count a reused physical page twice",async()=>{
  const {files,receipt}=await prepared();
  const sources=[...files,...feed("LOT-BETA","B")];
  const book=formBook(sources),read=reader(sources);
  const orders=[{...right(),recipient:"OUTLET-A",maximum:8192},
    {...right(),recipient:"OUTLET-B",maximum:8192},{...right("LOT-BETA"),recipient:"OUTLET-C",maximum:8192}];
  const packed=await packCase(book,orders,clock+65,receipt.size,read);
  assert.deepEqual(packed.accepted.map(row=>row.recipient),["OUTLET-A","OUTLET-B"]);
  assert.equal(packed.used,receipt.size);
  assert.equal(packed.held[0].order.lot,"LOT-BETA");
  assert.equal(totalBytes(packed.packed),packed.used);
  const full=await packCase(book,orders,clock+65,receipt.size*2,read);
  assert.equal(full.accepted.length,3);
  assert.equal(full.used,receipt.size*2);
});

test("failures in independent requests conserve remaining physical allocation",()=>{
  const book=formBook(feed());
  const orders=[{...right(),code:"TICKET-HIGH",recipient:"SHOP",minGrade:3},
    {...right(),code:"TICKET-LOW",recipient:"SHOP",minGrade:2}];
  const report=deskList(book,orders,clock+65,4096);
  assert.deepEqual(report.accepted.map(row=>row.code),["TICKET-LOW"]);
  assert.deepEqual(report.held.map(row=>row.entry.code),["TICKET-HIGH"]);
  assert.equal(report.held[0].clear,0);
  assert.equal(report.used,4096);
  assert.throws(()=>deskList(book,[orders[0],orders[0]],clock+65,4096),/repeats/);
  const tight=deskList(book,orders,clock+65,4095);
  assert.equal(tight.accepted.length,0);
  assert.equal(tight.used,0);
});

test("replacement transport requires both historical and new independent evidence",async()=>{
  const {files,receipt}=await prepared();
  const supplies=[...files,material("SECOND",[{...custody(0,90,"CELLAR-B"),revision:2,seen:clock+69}],2)];
  const book=formBook(supplies);
  const request={prior:receipt,recipient:"OUTLET-A",limit:8192};
  const result=await bridge(book,[request],clock+80,5120,reader(supplies));
  assert.equal(result.completed.length,1);
  assert.equal(result.physical,5120);
  assert.equal(result.completed[0].current.parts[0].room,"CELLAR-B");
  const oldAbsent=reader(supplies.filter(row=>row.caseId!=="STORAGE-A"));
  const missing=await bridge(book,[request],clock+80,5120,oldAbsent);
  assert.match(missing.held[0].reason,/previous receipt/);
  assert.equal(missing.held[0].missing?.length,1);
  const tooSmall=await bridge(book,[request],clock+80,5119,reader(supplies));
  assert.equal(tooSmall.completed.length,0);
});

test("bundle reconciliation distinguishes old and new evidence after custody changes",async()=>{
  const {files,receipt,request}=await prepared();
  const next=[...files,material("LATE",[{...custody(0,90,"CELLAR-B"),revision:2,seen:clock+69}])];
  const book=formBook(next);
  const read=reader(next);
  const current=await issueReceipt(book,{...request,cutoff:clock+75},read);
  assert.ok(current.issued);
  const comparison=await reconcileCase(receipt,current.receipt,5120,read);
  assert.ok(comparison.merged);
  assert.equal(comparison.shared.length,3);
  assert.equal(comparison.confirmed.length,5);
  assert.equal(comparison.missing.length,0);
  const small=await reconcileCase(receipt,current.receipt,5119,read);
  assert.equal(small.merged,false);
});

test("recall can hold a real subinterval without changing a previously issued certificate",async()=>{
  const {files,receipt}=await prepared();
  const next=[...files,material("RECHECK",[{...pause(25,55),seen:clock+70}])];
  const book=formBook(next);
  const read=reader(next);
  const outcome=await reviewRecall(book,receipt,clock+85,8192,read);
  assert.ok(outcome.known);
  assert.equal(outcome.archived,true);
  assert.deepEqual(outcome.steps.map(row=>[row.start,row.end,row.current]),[[0,25,"kept"],[25,55,"wait"],[55,90,"kept"]]);
  assert.equal(outcome.bytes,5120);
  const packed=await recallBatch(book,[receipt],clock+85,outcome.bytes,read);
  assert.equal(packed.ready.length,1);
  assert.equal(packed.ready[0].changing,30);
  const lower=await recallBatch(book,[receipt],clock+85,outcome.bytes-1,read);
  assert.equal(lower.held.length,1);
});

test("local archive publishes one stable receipt even when two processes have the same result",async()=>{
  const {receipt}=await prepared();
  const folder=await mkdtemp(join(tmpdir(),"receipt-shelf-"));
  try{
    const both=await Promise.all([shelfReceipt(folder,receipt),shelfReceipt(folder,receipt)]);
    assert.equal(both.filter(row=>row.created).length,1);
    assert.equal(both.every(row=>row.id===receipt.stamp),true);
    assert.deepEqual(await fetchReceipt(folder,receipt.stamp),receipt);
    const catalog=await listShelf(folder,"OUTLET-A",20);
    assert.equal(catalog.found,1);
    assert.equal(catalog.items[0].lot,fixtureLot);
    assert.deepEqual(await readdir(folder),[receipt.stamp+".json"]);
    await writeFile(join(folder,receipt.stamp+".json"),JSON.stringify({}));
    await assert.rejects(()=>fetchReceipt(folder,receipt.stamp),/missing or extra/);
  }finally{await rm(folder,{recursive:true,force:true});}
});
