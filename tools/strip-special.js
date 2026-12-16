// 去除 /* SPECIAL:BEGIN */ ... /* SPECIAL:END */ 块与 changelog，供送审版构建
const fs=require('fs'),path=require('path');
const T=process.argv[2];
if(!T) { console.error('usage: strip-special.js <dir>'); process.exit(2); }
function walk(d){
  for(const f of fs.readdirSync(d)){
    const p=path.join(d,f);
    const st=fs.statSync(p);
    if(st.isDirectory()) walk(p);
    else if(/\.(js|mjs)$/.test(f) || f==='manifest'){
      let s=fs.readFileSync(p,'utf8');
      if(f==='manifest') { /* 保留 changelog 供送审继承 */ }
      else s=s.replace(/\/\* SPECIAL:BEGIN \*\/[\s\S]*?\/\* SPECIAL:END \*\//g,'');
      fs.writeFileSync(p,s);
    }
  }
}
walk(T);
console.log('review: SPECIAL blocks removed; changelog kept');
