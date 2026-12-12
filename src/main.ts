import {code,integer,object} from "./codec/fields.js";
import {fromFiles,manifest,readJSON} from "./codec/files.js";
import {MINUTE} from "./codec/events.js";
import {Workshop} from "./plant/ledger.js";
import {inspectLot} from "./plant/release.js";
import {compareLot,readyForRoom,roomReport} from "./plant/review.js";
import {inspectTransfer} from "./plant/transfer.js";
import {parseScope} from "./plant/window.js";
import {issueReceipt,recoverReceipt} from "./dispatch/receipt.js";
import {packCase} from "./dispatch/packing.js";
import {deskList} from "./dispatch/desk.js";
import {bridge} from "./dispatch/bridge.js";
import {recallBatch} from "./dispatch/recall.js";
import {triage} from "./plant/triage.js";
import {heldAudit} from "./plant/audit.js";
import {caseUsage,stationReview} from "./plant/retention.js";

const help=["node dist/src/main.js <command> <case-manifest.json> <options.json>",
  "commands: lot, rooms, compare, receipt, restore, transfer, allocate, pack, room-ready, triage, bridge, audit, usage, stations, recall"];
async function main(argv:string[]){
  const [command,cases,options]=argv;
  if(command==="--help"){console.log(help.join("\n"));return;}
  if(argv.length!==3) throw new RangeError(help[0]);
  const {book,read}=await fromFiles(await manifest(cases));
  const input=await readJSON(options,6*1024*1024);
  const x=object(input,["cutoff","request"]);
  const cutoff=integer(x.cutoff,MINUTE,4_000_000_000,"command cutoff");
  let outcome;
  switch(command){
    case "lot":{
      outcome=inspectLot(new Workshop(book,cutoff),parseScope(x.request));
      break;
    }
    case "rooms":{
      const r=object(x.request,["maximum"]);
      outcome=roomReport(book,cutoff,integer(r.maximum,1,250,"room count"));
      break;
    }
    case "compare":{
      const r=object(x.request,["scope","before","maximum"]);
      outcome=compareLot(book,r.scope,integer(r.before,MINUTE,cutoff,"original cutoff"),cutoff,
        integer(r.maximum,1,4*1024*1024,"comparison budget"));
      break;
    }
    case "receipt":{
      const r=object(x.request,["lot","start","end","recipient","max"]);
      outcome=await issueReceipt(book,{...r,cutoff},read);
      break;
    }
    case "restore":{
      outcome=await recoverReceipt(x.request,book,read);
      break;
    }
    case "transfer":{
      const r=object(x.request,["scope","maximum"]);
      outcome=inspectTransfer(book,r.scope,cutoff,integer(r.maximum,1,4*1024*1024,"transfer budget"));
      break;
    }
    case "room-ready":{
      outcome=readyForRoom(book,cutoff,x.request);
      break;
    }
    case "allocate":{
      const r=object(x.request,["orders","maximum"]);
      outcome=deskList(book,r.orders,cutoff,integer(r.maximum,1,4*1024*1024,"desk evidence budget"));
      break;
    }
    case "pack":{
      const r=object(x.request,["orders","maximum"]);
      outcome=await packCase(book,r.orders,cutoff,integer(r.maximum,1,6*1024*1024,"delivery evidence budget"),read);
      break;
    }
    case "bridge":{
      const r=object(x.request,["receipts","maximum"]);
      outcome=await bridge(book,r.receipts,cutoff,integer(r.maximum,1,8*1024*1024,"replacement evidence budget"),read);
      break;
    }
    case "triage":{
      const r=object(x.request,["tickets","maximum"]);
      outcome=triage(book,r.tickets,cutoff,integer(r.maximum,1,4*1024*1024,"triage evidence budget"));
      break;
    }
    case "recall":{
      const r=object(x.request,["receipts","maximum"]);
      outcome=await recallBatch(book,r.receipts,cutoff,integer(r.maximum,1,8*1024*1024,"recall evidence budget"),read);
      break;
    }
    case "audit":{
      const r=object(x.request,["room","maximum"]);
      outcome=heldAudit(book,cutoff,code(r.room),integer(r.maximum,1,250,"lots to audit"));
      break;
    }
    case "usage":{
      const r=object(x.request,["maximum"]);
      outcome=caseUsage(book,cutoff,integer(r.maximum,1,200,"lots to review"));
      break;
    }
    case "stations":{
      const r=object(x.request,["lot","maximum"]);
      outcome=stationReview(book,code(r.lot),cutoff,integer(r.maximum,1,120,"stations to review"));
      break;
    }
    default:throw new TypeError("unknown workshop command");
  }
  console.log(JSON.stringify({outcome,issues:book.issues},null,2));
}
main(process.argv.slice(2)).catch((error:unknown)=>{
  console.error(error instanceof Error?error.message:String(error));
  process.exitCode=1;
});
