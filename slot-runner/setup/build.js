// builds app.bin from slot-runner (runtime files only)
const fs=require('fs'),path=require('path');
const SRC='/workspace/work/slot-runner';
const want=['web','runner.js','slots.js','browser.js','package.json','shared','node_modules/playwright-core'];
const files=[];
const walk=(rel)=>{const a=path.join(SRC,rel);const st=fs.statSync(a);if(st.isDirectory())for(const n of fs.readdirSync(a))walk(path.join(rel,n));else files.push(rel);};
want.forEach(walk);
const bufs=files.map(f=>fs.readFileSync(path.join(SRC,f)));
const head=Buffer.from(JSON.stringify({version:require(SRC+'/package.json').version,files:files.map((f,i)=>[f.split(path.sep).join('/'),bufs[i].length])}));
const n=Buffer.alloc(4);n.writeUInt32LE(head.length);
fs.writeFileSync('app.bin',Buffer.concat([n,head,...bufs]));
console.log(files.length,'files',fs.statSync('app.bin').size);
