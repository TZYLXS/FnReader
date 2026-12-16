// 校验送审版包内不含特供功能字符串
const fs=require('fs'),tar=require('node:zlib');
// no external tar lib: use child? Implement minimal via system tar is easier in bash; this file just prints checks from extracted dir
const path=require('path'),{execFileSync}=require('child_process');
const fpk=process.argv[2];
const tmp=path.join(require('os').tmpdir(),'review-check-'+Date.now());
fs.mkdirSync(tmp,{recursive:true});
execFileSync('tar',['xf',fpk,'-C',tmp]);
const app=path.join(tmp,'app.tgz');
execFileSync('tar',['xzf',app,'-C',tmp]);
const read=(p)=>{try{return fs.readFileSync(p,'utf8')}catch{return ''}};
const web=read(path.join(tmp,'web','app.js'));
const srv=read(path.join(tmp,'server','server.bundle.js'))+read(path.join(tmp,'server','parse-worker.bundle.js'));
const bad=[];
for(const s of ['SPECIAL:','function renderStore','应用商店']) if(web.includes(s)) bad.push('web:'+s);
for(const s of ['/api/m/client/','client-apk','/api/client/apk','storeLinks']) if(srv.includes(s)) bad.push('server:'+s);
const manifest=read(path.join(tmp,'manifest'));

if(bad.length){console.error('review package still contains:',bad.join(', '));process.exit(1);}
for (const f of ['server/server.bundle.js','server/parse-worker.js']) {
  try { execFileSync(process.execPath, ['--check', path.join(tmp,f)]); }
  catch (e) { console.error('syntax error in', f, String(e.stderr || e.message).slice(0,300)); process.exit(1); }
}
console.log('review package clean');
execFileSync('rm',['-rf',tmp]);
