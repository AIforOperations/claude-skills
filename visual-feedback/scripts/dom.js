// Resolve pin anchors and text edits against the rendered page. Needs the review server up.
// node dom.js <url> anchors   -> [{id,n,k,section,label}]
// node dom.js <url> edits     -> [{k,old,new}]  (old = source innerHTML before the edit was applied)
const fs=require('fs'),path=require('path'),os=require('os');
function pw(){for(const from of [__dirname,process.cwd()]){try{return require(require.resolve('playwright',{paths:[from]}))}catch(e){}}
  const root=path.join(os.homedir(),'.npm/_npx');
  for(const d of (fs.existsSync(root)?fs.readdirSync(root):[])){const p=path.join(root,d,'node_modules/playwright');if(fs.existsSync(p))return require(p)}
  throw new Error('Playwright not found: run `npx playwright install chromium` once')}
(async()=>{
  const [url,mode]=process.argv.slice(2);
  const {chromium}=pw();
  const args=['--disable-features=MacAppCodeSignClone'];
  // the installed Chrome if there is one, else Playwright's own Chromium (npx playwright install chromium)
  const browser=await chromium.launch({channel:'chrome',args}).catch(()=>chromium.launch({args}));
  try{
    const page=await browser.newPage({viewport:{width:1440,height:1000}});
    await page.goto(url,{waitUntil:'load'});
    await page.waitForFunction(()=>window.__review&&document.querySelector('#rbar'));
    await page.waitForTimeout(300);
    const out=await page.evaluate(mode=>{
      const R=window.__review,st=R.store;
      const tidy=el=>{const c=el.cloneNode(true);c.querySelectorAll('mark.cq').forEach(m=>m.replaceWith(...m.childNodes));
        c.querySelectorAll('[data-k]').forEach(n=>n.removeAttribute('data-k'));
        c.querySelectorAll('.chov,.pinned-on,.edited').forEach(n=>{n.classList.remove('chov','pinned-on','edited');if(!n.classList.length)n.removeAttribute('class')});
        c.normalize();return c.innerHTML};
      const shell=el=>{const c=el.cloneNode(false);c.removeAttribute('data-k');c.classList.remove('chov','pinned-on','edited');if(!c.classList.length)c.removeAttribute('class');const o=c.outerHTML;const i=o.lastIndexOf('</');return [o.slice(0,i),o.slice(i)]};
      if(mode==='edits')return Object.keys(st.edits||{}).map(k=>{const el=R.byK(k);if(!el)return {k,old:null,new:st.edits[k]};const [a,z]=shell(el);return {k,old:el.__orig,new:tidy(el),oldOuter:a+el.__orig+z,newOuter:a+tidy(el)+z}});
      return (st.pins||[]).map(p=>{const el=R.byK(p.k);let section='',label=p.k==='page'?'Page':'Anchor text changed';
        if(el){const t=(el.innerText||el.textContent).replace(/\s+/g,' ').trim();label=t.slice(0,80)+(t.length>80?'…':'');
          const s=el.closest('section,article,[id]');if(s){const h=s.querySelector('h1,h2,h3');section=(s.id?'#'+s.id+' ':'')+(h?(h.innerText||h.textContent).replace(/\s+/g,' ').trim().slice(0,60):'')}}
        return {id:p.id,n:p.n,k:p.k,section,label}});
    },mode);
    process.stdout.write(JSON.stringify(out));
  }finally{await browser.close()}
})().catch(e=>{console.error(e.message);process.exit(1)});
