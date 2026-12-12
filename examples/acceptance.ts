import assert from "node:assert/strict";
import {formBook} from "../src/codec/cases.js";
import {compareLot} from "../src/plant/review.js";
import {inspectTransfer} from "../src/plant/transfer.js";
import {issueReceipt,recoverReceipt} from "../src/dispatch/receipt.js";
import {bridge} from "../src/dispatch/bridge.js";
import {brokenTail,clock,custody,feed,material,pause,reader,receiptRequest,right} from "./fixtures.js";

const files=[...feed(),material("RECHECK",[pause(30,60)]),
  brokenTail(material("NEXT-ROOM",[{...custody(0,90,"CELLAR-B"),revision:2,seen:clock+40}],2))];
const book=formBook(files);
assert.equal(book.issues.length,1);
const method={...right(),releaseRoom:"CELLAR-A",receiptRoom:"CELLAR-B",minGrade:2};
const transfer=inspectTransfer(book,method,clock+65,8192);
assert.ok(transfer.known);
assert.deepEqual(transfer.move,[[0,30],[60,90]].map(([start,end])=>({start,end})));
assert.deepEqual(transfer.received,[]);
const decision=compareLot(book,right(),clock+28,clock+65,8192);
assert.ok(decision.compared);
assert.deepEqual(decision.changes.map(row=>[row.start,row.end]),[[30,60]]);
const earlier=await issueReceipt(book,{...receiptRequest(),cutoff:clock+28},reader(files));
assert.ok(earlier.issued);
const complete=await issueReceipt(book,receiptRequest(),reader(files));
assert.equal(complete.issued,false);
const partial=await issueReceipt(book,{...receiptRequest(),end:30},reader(files));
assert.ok(partial.issued);
const recovered=await recoverReceipt(earlier.receipt,book,reader(files));
assert.ok(recovered.verified);
const oneShort=await issueReceipt(book,{...receiptRequest(),end:30,max:partial.receipt.size-1},reader(files));
assert.equal(oneShort.issued,false);
const migrated=await bridge(book,[{prior:earlier.receipt,limit:8192,recipient:"OUTLET-B"}],clock+65,8192,reader(files));
assert.equal(migrated.completed.length,0);
console.log(JSON.stringify({retained:recovered.receipt.scope,wait:transfer.held,ready:transfer.move,bytes:partial.receipt.size,
  shortTail:book.issues[0]}));
