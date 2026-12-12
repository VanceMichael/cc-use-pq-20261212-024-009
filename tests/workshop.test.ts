import test from "node:test";
import assert from "node:assert/strict";
import {formBook} from "../src/codec/cases.js";
import {Workshop,byKind} from "../src/plant/ledger.js";
import {inspectLot,stateTotals} from "../src/plant/release.js";
import {measurements} from "../src/plant/monitor.js";
import {compareLot,readyForRoom,roomReport} from "../src/plant/review.js";
import {inspectTransfer} from "../src/plant/transfer.js";
import {triage} from "../src/plant/triage.js";
import {caseUsage,findRecord,stationReview} from "../src/plant/retention.js";
import {heldAudit} from "../src/plant/audit.js";
import {brokenTail,clock,custody,feed,fixtureLot,material,opened,pause,quality,right,sample} from "../examples/fixtures.js";

const asOf=clock+65;
function approved(){
  return new Workshop(formBook(feed()),asOf);
}
function view(book:ReturnType<typeof formBook>,cutoff=asOf){
  const result=inspectLot(new Workshop(book,cutoff),right());
  assert.ok(result.known);
  return result;
}

test("release waits for grade and physical custody after stable readings",()=>{
  const book=formBook(feed());
  const early=view(book,clock+19);
  assert.equal(early.segments[0].state,"blocked");
  assert.deepEqual(early.segments[0].reasons,["no quality confirmation","no custody receipt"]);
  const middle=view(book,clock+24);
  assert.deepEqual(middle.segments[0].reasons,["no custody receipt"]);
  const later=view(book,clock+25);
  assert.deepEqual(stateTotals(later.segments),{clear:90,blocked:0});
  assert.equal(later.proof.length,4);
  assert.deepEqual(later.window,{start:0,end:90});
});

test("old reading expiry is a gap, not evidence the reading remains in bounds",()=>{
  const files=feed().filter(row=>row.caseId!=="PROCESS-A");
  files.push(material("LIMIT",[sample(15,50),sample(70,63)],2));
  const book=formBook(files);
  const w=new Workshop(book,asOf).read(fixtureLot);
  const stats=measurements(w,opened());
  assert.deepEqual(stats.minutes,{stable:30,limit:20,gap:40,disagreement:0});
  assert.deepEqual(stats.bands.map(b=>[b.start,b.end,b.state]),[[0,15,"gap"],[15,45,"stable"],[45,70,"gap"],[70,90,"limit"]]);
  const current=view(book);
  assert.deepEqual(stateTotals(current.segments),{clear:30,blocked:60});
  assert.deepEqual(current.segments.at(-1)?.reasons,["recorded reading outside approval"]);
});

test("an exact repeat is distinct from contradictory observations at a revision",()=>{
  const repeated=material("REPEAT",[sample(30,51)]);
  const same=new Workshop(formBook([...feed(),repeated]),asOf).read(fixtureLot);
  assert.deepEqual(same.conflicts,[]);
  assert.equal(byKind(same,"sample").length,3);
  const different=material("DIFFERENT",[sample(30,78)],2);
  const book=formBook([...feed(),repeated,different]);
  const disputed=new Workshop(book,asOf).read(fixtureLot);
  assert.equal(disputed.conflicts[0].id,"READ-30");
  assert.equal(disputed.conflicts[0].entries.length,3);
  assert.equal(view(book).segments.find(row=>row.start===30)?.state,"blocked");
});

test("newer accepted readings change current status without rewriting a past observation",()=>{
  const future=material("LATE",[{...sample(30,77),revision:2,seen:clock+50}]);
  const book=formBook([...feed(),future]);
  const prior=view(book,clock+49);
  const next=view(book,clock+50);
  assert.deepEqual(stateTotals(prior.segments),{clear:90,blocked:0});
  assert.deepEqual(stateTotals(next.segments),{clear:60,blocked:30});
  const current=compareLot(book,right(),clock+49,clock+50,8192);
  assert.ok(current.compared);
  assert.deepEqual(current.changes.map(row=>[row.start,row.end]),[[30,60]]);
  assert.equal(compareLot(book,right(),clock+49,clock+50,current.size-1).compared,false);
});

test("unrelated rooms with the same event identifiers do not lose custody or data",()=>{
  const second=feed("LOT-BETA","B");
  const other=material("OTHER-HOLD",[pause(15,48,"LOT-BETA")]);
  const book=formBook([...feed(),...second,other]);
  const workshop=new Workshop(book,asOf);
  assert.deepEqual(workshop.labels(),["LOT-ALPHA","LOT-BETA"]);
  const current=inspectLot(workshop,right("LOT-BETA"));
  assert.ok(current.known);
  assert.equal(stateTotals(current.segments).blocked,33);
  assert.equal(stateTotals(view(book).segments).blocked,0);
  assert.equal(inspectLot(workshop,right("LOT-GAMMA")).known,false);
});

test("room preparation distinguishes low quality and valid custody elsewhere",()=>{
  const replacement=material("QC-B",[{...quality(0,90,1),revision:2,seen:clock+45}]);
  const raw={...right(),room:"CELLAR-A",minGrade:2};
  const low=readyForRoom(formBook([...feed(),replacement]),asOf,raw);
  assert.ok(low.known);
  assert.equal(low.usable.length,0);
  assert.deepEqual(low.held[0].why,["sample has a lower grade"]);
  const moved=material("MOVE",[{...custody(0,90,"CELLAR-B"),revision:2,seen:clock+50}]);
  const where=readyForRoom(formBook([...feed(),moved]),asOf,raw);
  assert.ok(where.known);
  assert.deepEqual(where.held[0].why,["material is held in a different room"]);
});

test("transfer classifies actual custody and preserves waiting intervals",()=>{
  const change=material("ACK",[{...custody(0,30,"CELLAR-B"),id:"SECOND",seen:clock+50},pause(40,50)]);
  const request={...right(),releaseRoom:"CELLAR-A",receiptRoom:"CELLAR-B",minGrade:2};
  const first=inspectTransfer(formBook(feed()),request,asOf,8192);
  assert.ok(first.known);
  assert.equal(first.received.length,0);
  assert.equal(first.move.length,3);
  const conflict=inspectTransfer(formBook([...feed(),change]),request,asOf,8192);
  assert.ok(conflict.known);
  assert.equal(conflict.move[0].start,30);
  assert.match(conflict.held[0].reason,/custody/);
  assert.equal(inspectTransfer(formBook([...feed(),change]),request,asOf,100).known,false);
});

test("held report and case attribution share the same physical data",()=>{
  const files=[...feed(),material("REVIEW",[pause(25,75)])];
  const book=formBook(files);
  const rooms=roomReport(book,asOf,1);
  assert.equal(rooms.info[0].room,"CELLAR-A");
  assert.equal(rooms.info[0].blocked,50);
  const audit=heldAudit(book,asOf,"CELLAR-A",5);
  assert.equal(audit.outcomes[0].minutes,50);
  assert.deepEqual(audit.outcomes[0].lots,[fixtureLot]);
  const attr=caseUsage(book,asOf,5);
  assert.equal(attr.cases.find(row=>row.caseId==="REVIEW")?.withheld,50);
  assert.equal(attr.cases.find(row=>row.caseId==="PLAN-A")?.opened,1);
});

test("station history preserves expired coverage separately from contradictory readings",()=>{
  const second={...sample(30,58),id:"ANOTHER",station:"STATION-BLUE"};
  const files=[...feed(),material("CONTRAST",[second]),brokenTail(material("BAD",[sample(20,50)]))];
  const book=formBook(files);
  const data=stationReview(book,fixtureLot,asOf,3);
  assert.ok(data.known);
  assert.equal(data.missing,0);
  assert.equal(data.stations.find(row=>row.station==="STATION-BLUE")?.conflicting,30);
  assert.equal(data.stations.find(row=>row.station==="STATION-RED")?.stable,60);
  assert.equal(findRecord(book,fixtureLot,"ANOTHER","sample",asOf,15).matched,1);
  assert.equal(findRecord(book,fixtureLot,"READ-20","sample",asOf,15).matched,0);
});

test("triage keeps a real approved fragment instead of treating the full request as successful",()=>{
  const book=formBook([...feed(),material("FREEZE",[pause(30,60)])]);
  const request={...right(),ticket:"TICKET",room:"CELLAR-A",minGrade:1};
  const result=triage(book,[request],asOf,4096);
  assert.equal(result.used,4096);
  assert.deepEqual(result.decisions[0].ready,[{start:0,end:30},{start:60,end:90}]);
  assert.equal(result.decisions[0].missing,30);
  assert.deepEqual(result.decisions[0].held[0].reasons,["quality freeze covers this interval"]);
  const smaller=triage(book,[request],asOf,4095);
  assert.equal(smaller.decisions[0].ready.length,0);
  assert.equal(smaller.decisions[0].missing,90);
});

test("interval limits refuse out of scope requests without changing the work book",()=>{
  const w=approved();
  assert.deepEqual(w.labels(),[fixtureLot]);
  assert.equal(inspectLot(w,{lot:fixtureLot,start:0,end:91}).known,false);
  const old=inspectLot(w,right());
  assert.ok(old.known);
  assert.equal(old.duration,90);
  assert.equal(old.room,"CELLAR-A");
  assert.deepEqual(old.window,{start:0,end:90});
  assert.equal(old.segments.length,3);
});

test("a second process sheet is reviewable without accepting ambiguous opening facts",()=>{
  const later={...opened(),room:"CELLAR-B",id:"SECOND",seen:clock+55};
  const book=formBook([...feed(),material("SHEET",[later],2)]);
  const valid=inspectLot(new Workshop(book,clock+53),right());
  assert.ok(valid.known);
  assert.equal(valid.room,"CELLAR-A");
  const current=inspectLot(new Workshop(book,clock+55),right());
  assert.ok(!current.known);
  assert.match(current.reason,/single confirmed/);
  assert.deepEqual(roomReport(book,clock+55,5).unknown,[fixtureLot]);
  assert.equal(caseUsage(book,clock+55,5).cases.find(row=>row.caseId==="SHEET")?.opened,0);
});

test("hold windows use a half-open boundary for incidents at the point of custody",()=>{
  const p=material("HOLD",[pause(30,40)]);
  const book=formBook([...feed(),p]);
  const system=new Workshop(book,asOf);
  const before=inspectLot(system,{lot:fixtureLot,start:20,end:30});
  const exact=inspectLot(system,{lot:fixtureLot,start:30,end:40});
  const after=inspectLot(system,{lot:fixtureLot,start:40,end:51});
  assert.ok(before.known&&exact.known&&after.known);
  assert.deepEqual(stateTotals(before.segments),{clear:10,blocked:0});
  assert.deepEqual(stateTotals(exact.segments),{clear:0,blocked:10});
  assert.deepEqual(stateTotals(after.segments),{clear:11,blocked:0});
});
