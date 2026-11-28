#!/usr/bin/env node
// =============================================================================
// Debug helper: list recent n8n executions, or show what each node output in one.
//
//   node scripts/inspect-executions.mjs          # last 20 executions
//   node scripts/inspect-executions.mjs 42       # node-by-node output of execution 42
//
// Reads n8n's local SQLite database inside the container (read-only query).
// The same information is visible in the n8n UI under "Executions".
// =============================================================================
import { execFileSync } from 'node:child_process';

const CONTAINER = process.env.N8N_CONTAINER || 'leadflow-n8n';
const id = process.argv[2];
if (id && !/^\d+$/.test(id)) { console.error('Execution id must be a number'); process.exit(2); }

const script = `
const fs=require('fs'),p='/usr/local/lib/node_modules/n8n/node_modules/.pnpm/';
const find=(n)=>p+fs.readdirSync(p).find(d=>d.startsWith(n+'@'))+'/node_modules/'+n;
const sqlite=require(find('sqlite3')),flatted=require(find('flatted'));
const db=new sqlite.Database('/home/node/.n8n/database.sqlite',sqlite.OPEN_READONLY);
const ID=${id ? Number(id) : 'null'};
if(!ID){
  db.all("select e.id,e.mode,e.status,e.startedAt,w.name from execution_entity e left join workflow_entity w on w.id=e.workflowId order by e.id desc limit 20",(err,rows)=>{
    if(err)throw err;for(const r of rows.reverse())console.log(String(r.id).padStart(5),r.status.padEnd(8),r.mode.padEnd(8),new Date(r.startedAt).toISOString(),r.name);});
}else{
  db.get("select data from execution_data where executionId=?",[ID],(err,row)=>{
    if(err||!row){console.log('not found');return;}
    const d=flatted.parse(row.data),rd=d.resultData.runData;
    for(const [node,runs] of Object.entries(rd)){
      for(const run of runs){
        const outs=(run.data&&run.data.main)||[];
        console.log('\\n■ '+node+(run.error?'  ✖ '+run.error.message:''));
        outs.forEach((items,i)=>{if(items&&items.length)console.log('  output '+i+': '+JSON.stringify(items.map(x=>x.json)).slice(0,600));});
      }
    }
    if(d.resultData.error)console.log('\\nEXECUTION ERROR: '+d.resultData.error.message);
  });
}`;
process.stdout.write(execFileSync('docker', ['exec', CONTAINER, 'node', '-e', script]).toString());
