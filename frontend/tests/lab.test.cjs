const test=require('node:test');
const assert=require('node:assert/strict');
const {gzipSync}=require('node:zlib');
const {File}=require('node:buffer');
if(!globalThis.crypto)globalThis.crypto=require('node:crypto').webcrypto;
const {prepare,preview,delimited,numeric}=require('../modules/meteorium/lab-reader.js');
const file=(s,name='data.csv')=>new File([s],name);
const x={key:'rain',rule:'nonnegative'},y={key:'loss',rule:'nonnegative'};
const mapping={x,y,precision:null,missing:['-999']};

test('accept split quotes, embedded newlines, pipes and alternate column ordering', async()=>{
  async function* pieces(){for(const s of ['a,b\r','\n1,"two\nab"','"cd"\r\n2,0'])yield s;}
  const rows=[];
  for await(const row of delimited(pieces(),','))rows.push(row);
  assert.deepEqual(rows,[['a','b'],['1','two\nab"cd'],['2','0']]);
  const f=file('\ufeffrain,loss,comment\n0,0,"x,y"\n2.5,1,"x\nz"\n-999,100,extra\n3,a,b\n123,1');
  const t=file('loss\train\n2\t600\n3\t4','company.tsv');
  const g=file(gzipSync('{"rain":5,"loss":2}\n{"rain":3,"loss":null}'),'a.ndjson.gz');
  const {points,manifest}=await prepare([f,t,g,f],mapping);
  assert.deepEqual(points,[[0,0,1],[2.5,1,1],[600,2,1],[4,3,1],[5,2,1]]);
  assert.equal(manifest.stats.duplicate_files,1);
  assert.equal(manifest.stats.invalid,3);
  assert.equal(manifest.stats.malformed,1);
  assert.equal(manifest.stats.accepted,5);
  assert.equal(manifest.stats.read,9);
  assert.equal(manifest.max,600);
  assert.doesNotMatch(JSON.stringify(manifest),/company\.tsv|x,y/);
});
test('UTC join rejects missing, unmatched and conflicting company dates',async()=>{
  const opts={...mapping,date:'day',join:{snapshot_sha256:'b'.repeat(64),rows:[
    {date:'2024-03-01',loss:12},{date:'2024-03-02',loss:0}]}};
  const s='day,rain\n2024-03-01,0\n2024-03-02,2\n2024-02-30,9\n2024-03-03,9\n2024-03-01,0';
  const r=await prepare([file(s)],opts);
  assert.deepEqual(r.points,[[0,12,1],[2,0,1]]);
  assert.equal(r.manifest.stats.invalid,1);
  assert.equal(r.manifest.stats.unmatched,1);
  assert.equal(r.manifest.stats.duplicate,1);
  await assert.rejects(prepare([file(s+'\n2024-03-01,8')],opts),/Conflicting/);
});
test('fails closed on malformed rows, mixed schemas and excessive cardinality', async()=>{
  await assert.rejects(preview([file('a,a\n1,2')]),/unique/);
  await assert.rejects(preview([file('rain,loss\n1,"ab')]),/incomplete/);
  await assert.rejects(prepare([file('rain,other\n1,2')],mapping),/selected column/);
  const f=file('rain\n'+Array.from({length:12001},(_,i)=>i/100).join('\n'));
  await assert.rejects(prepare([f],{...mapping,y:null}),/12,000/);
  const r=await prepare([f],{...mapping,y:null,precision:0});
  assert.equal(r.manifest.stats.accepted,12001);
  assert.equal(r.points.length,121);
  assert.equal(r.manifest.stats.rounded,11880);
});
test('no blank, non-finite, formula or invalid physical inputs become zero',()=>{
  for(const val of ['',' ','N/A','NaN','Infinity','=2+2','0xFF','-1',false,[],null])
    assert.equal(numeric(val,'nonnegative',[]),null);
  assert.equal(numeric('0','nonnegative',[]),0);
  assert.equal(numeric('-2.1e1','temperature',[]),-21);
  assert.equal(numeric('-280','temperature',[]),null);
  assert.equal(numeric('120','percent',[]),null);
});
test('a batch larger than the API body limit produces a small deterministic population',async()=>{
  const a=file('rain,loss\n'+'0,0\n2,3\n'.repeat(150000));
  const b=file('rain,loss\n1,9\n2,3');
  assert.ok(a.size>1024*1024);
  const r=await prepare([a,b],mapping);
  assert.equal(r.manifest.stats.read,300002);
  assert.deepEqual(r.points,[[0,0,150000],[2,3,150001],[1,9,1]]);
  assert.ok(JSON.stringify(r).length<2048);
});
