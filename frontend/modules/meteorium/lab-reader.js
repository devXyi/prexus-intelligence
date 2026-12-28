/* Dedicated worker. The only output for the engine is a validated numeric population. */
'use strict';
const BLOCK=1024*1024, LIMIT=2*1024*BLOCK, MAX_FIELDS=256, MAX_RECORD=BLOCK;
const textBytes=new TextEncoder();
const hex=data=>Array.from(new Uint8Array(data),b=>b.toString(16).padStart(2,'0')).join('');
const sha=async bytes=>hex(await crypto.subtle.digest('SHA-256',bytes));
const fingerprint=async obj=>sha(textBytes.encode(JSON.stringify(obj)));
function check(ok,message){if(!ok)throw Error(message);}
async function identify(file){
  const blocks=[];
  for(let p=0;p<file.size;p+=BLOCK)blocks.push(await sha(await file.slice(p,p+BLOCK).arrayBuffer()));
  return fingerprint({version:'sha256-1MiB-v1',bytes:file.size,blocks});
}
function format(file){
  const match=/\.(csv|tsv|jsonl|ndjson)(\.gz)?$/i.exec(file.name);
  check(match,'Choose CSV, TSV, JSONL or NDJSON files. Gzip is supported.');
  return {kind:match[1].toLowerCase(),gzip:!!match[2]};
}
async function* chunks(file,meter){
  let source=file.stream();
  if(format(file).gzip){
    check(typeof DecompressionStream!=='undefined','Unpack gzip files before importing in this browser.');
    source=source.pipeThrough(new DecompressionStream('gzip'));
  }
  const reader=source.getReader(), decoder=new TextDecoder('utf-8',{fatal:true});
  try{
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      meter.bytes+=value.byteLength;
      check(meter.bytes<=LIMIT,'Expanded data exceeds 2 GiB. Split the batch.');
      yield decoder.decode(value,{stream:true});
    }
    yield decoder.decode();
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}

// RFC 4180 quoting, including embedded line breaks and escapes split across chunks.
async function* delimited(source,sep){
  let row=[],field='',quoted=false,after=false,cr=false,count=0;
  for await(const part of source){
    for(let i=0;i<part.length;i++){
      const ch=part[i];
      if(cr){cr=false;if(ch==='\n')continue;}
      check(++count<=MAX_RECORD,'A record exceeds 1 MiB.');
      if(quoted){
        if(ch==='"'){quoted=false;after=true;}else field+=ch;
        continue;
      }
      if(after&&ch==='"'){field+='"';quoted=true;after=false;continue;}
      if(ch===sep||ch==='\n'||ch==='\r'){
        check(row.length<MAX_FIELDS,'More than 256 columns.');
        row.push(field);field='';after=false;
        if(ch!==sep){
          if(row.length>1||row[0].trim())yield row;
          row=[];count=0;cr=ch==='\r';
        }
      }else if(ch==='"'&&!after&&!field){quoted=true;}
      else{
        check(!after&&ch!=='"','Invalid CSV quoting. Close or escape each quote.');
        field+=ch;
      }
    }
  }
  check(!quoted,'An incomplete quoted field was found.');
  if(row.length||field||after){check(row.length<MAX_FIELDS,'More than 256 columns.');yield [...row,field];}
}
async function* jsonLines(source){
  let tail='';
  for await(const part of source){
    const lines=(tail+part).split('\n');tail=lines.pop();
    check(tail.length<=MAX_RECORD,'A JSON record exceeds 1 MiB.');
    for(const line of lines)if(line.trim())yield parseObject(line);
  }
  if(tail.trim())yield parseObject(tail);
}
function parseObject(line){
  check(line.length<=MAX_RECORD,'A JSON record exceeds 1 MiB.');
  let obj;
  try{obj=JSON.parse(line);}catch{throw Error('Malformed JSON line. Use one object per line.');}
  check(obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length<=MAX_FIELDS,'Expected a JSON object with up to 256 fields.');
  return obj;
}
function headers(keys){
  check(keys.length&&keys.every(k=>k.trim()===k&&k.length&&k.length<=160&&!/[\x00-\x1f]/.test(k))&&new Set(keys).size===keys.length,
    'Column names must be unique and non-empty, up to 160 characters.');
  return keys;
}
async function* records(file,meter){
  const {kind}=format(file);
  const stream=chunks(file,meter);
  let keys;
  if(kind==='jsonl'||kind==='ndjson'){
    for await(const obj of jsonLines(stream)){
      if(!keys){keys=headers(Object.keys(obj));yield {keys};}
      yield keys.map(k=>Object.hasOwn(obj,k)?obj[k]:null);
    }
  }else{
    for await(const row of delimited(stream,kind==='tsv'?'\t':',')){
      if(!keys){keys=headers(row.map(v=>v.trim()));yield {keys};}
      else yield row.length===keys.length?row:null;
    }
  }
  check(keys,'Empty file. Check the source.');
}
function filesOK(files){
  check(files.length&&files.length<=2000,'Select 1–2,000 files in one batch.');
  let size=0;
  for(const f of files){format(f);size+=f.size;}
  check(size<=LIMIT,'Selected files exceed 2 GiB. Split the batch.');
  return size;
}
async function preview(files){
  const size=filesOK(files),examples=[];
  let keys;
  for await(const record of records(files[0],{bytes:0})){
    if(record?.keys && !Array.isArray(record))keys=record.keys;
    else if(record){
      examples.push(record.map(x=>x==null?'':String(x).slice(0,70)));
      if(examples.length===3)break;
    }
  }
  check(examples.length,'The first file has no complete rows.');
  return {keys,examples,size,count:files.length};
}
function numeric(value,rule,missing){
  if(value==null || typeof value!=='number'&&typeof value!=='string')return null;
  const v=String(value).trim();
  if(v===''||missing.includes(v)||!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(v))return null;
  const n=Number(v);
  if(!Number.isFinite(n)||Math.abs(n)>1e15)return null;
  if(rule==='nonnegative'&&n<0||rule==='temperature'&&n< -273.15||rule==='percent'&&(n<0||n>100))return null;
  return n;
}
function isoDay(v){
  const s=String(v??'').trim();
  return /^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s?s:null;
}
async function prepare(files,config,progress=()=>{}){
  filesOK(files);
  const {x,y,identity,date,join,precision,missing}=config;
  check(x.key&&(!y||x.key!==y.key||join),'Select distinct numeric fields.');
  const publicDays=join?new Map(join.rows.map(r=>[r.date,r[y.key]])):null;
  const ids=new Map(), seen=new Set(), groups=new Map(),sources=[];
  const stats={files:0,duplicate_files:0,bytes:0,read:0,accepted:0,invalid:0,duplicate:0,unmatched:0,malformed:0,rounded:0};
  const meter={bytes:0};
  let min=Infinity,max=-Infinity;
  for(let i=0;i<files.length;i++){
    const f=files[i];
    progress({file:i+1,files:files.length,read:stats.read});
    const hash=await identify(f);
    if(seen.has(hash)){stats.duplicate_files++;continue;}
    seen.add(hash);
    const source={digest:hash,bytes:f.size,format:format(f),rows:0};
    sources.push(source);stats.files++;
    let ix,iy,id;
    for await(const row of records(f,meter)){
      if(row&&!Array.isArray(row)){
        const keys=row.keys;
        const index=k=>{const a=keys.indexOf(k);check(a!==-1,'File '+(i+1)+' lacks a selected column. Match headers across files.');return a;};
        ix=index(x.key);iy=y&&!join?index(y.key):null;id=join?index(date):identity?index(identity):null;
        continue;
      }
      check(++stats.read<=20000000,'This batch exceeds 20 million rows. Split it into smaller populations.');
      source.rows++;
      if(stats.read%50000===0)progress({file:i+1,files:files.length,read:stats.read});
      if(!row){stats.malformed++;continue;}
      const a=numeric(row[ix],x.rule,missing);
      const key=join?isoDay(row[id]):id===null?null:String(row[id]??'').trim();
      if(id!==null&&(!key||key.length>128||typeof row[id]==='object')){stats.invalid++;continue;}
      if(join&&!publicDays.has(key)){stats.unmatched++;continue;}
      const b=y?numeric(join?publicDays.get(key):row[iy],y.rule,join?[]:missing):null;
      if(a===null||y&&b===null){stats.invalid++;continue;}
      if(id!==null){
        const values=JSON.stringify([a,b]);
        if(ids.has(key)){
          check(ids.get(key)===values,join?'Conflicting values for one date. Aggregate company data to one row per UTC day.':'The same record ID has conflicting values.');
          stats.duplicate++;continue;
        }
        check(ids.size<250000,'The ID check supports 250,000 unique records. Split files or pre-deduplicate.');
        ids.set(key,values);
      }
      const round=v=>v===null||precision==null?v:Number(v.toFixed(precision));
      const left=round(a),right=round(b);
      if(a!==left||b!==right)stats.rounded++;
      const group=JSON.stringify([left,right]);
      if(!groups.has(group)){
        check(groups.size<12000,'Over 12,000 distinct pairs. Select rounding explicitly, filter or split your population.');
        groups.set(group,[left,right,0]);
      }
      groups.get(group)[2]++;
      stats.accepted++;
      min=Math.min(min,left);max=Math.max(max,left);
    }
    check(source.rows>0,'File '+(i+1)+' has no records.');
  }
  stats.bytes=meter.bytes;
  check(stats.accepted>=2,'Fewer than two valid rows. Check the mapping, missing codes and UTC dates.');
  const metadata={...config,join:join?.snapshot_sha256??null};
  const points=Array.from(groups.values());
  const manifest={schema:'meteorium-import-v1',sources,metadata,stats,min,max,population_sha256:await fingerprint(points)};
  return {manifest,manifest_sha256:await fingerprint(manifest),points};
}
if(typeof module!=='undefined')module.exports={prepare,preview,delimited,numeric,identify,records};
else self.onmessage=async ({data})=>{
  try{
    const {action,files,config}=data;
    const result=action==='preview'?await preview(files):await prepare(files,config,progress=>postMessage({progress}));
    postMessage({result});
  }catch(e){postMessage({error:e.message||'Cannot read the selected files.'});}
};
