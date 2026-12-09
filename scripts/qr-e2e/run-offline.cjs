const { chromium } = require('playwright'); const fs=require('fs');
const S=process.argv[2]; const seed=JSON.parse(fs.readFileSync(`${S}/qr/seed.json`)); const BASE='http://localhost:3313';
async function open(t){const b=await chromium.launch({args:['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-video-capture=${S}/qr/y4m/${t}.y4m`]});
const ctx=await b.newContext({permissions:['camera'],viewport:{width:420,height:860}});const p=await ctx.newPage();const o={b,ctx,p,resp:[],errs:[],failed:[]};
p.on('pageerror',e=>o.errs.push(String(e).slice(0,200)));p.on('requestfailed',r=>o.failed.push(r.url().replace(BASE,'').slice(0,90)));
p.on('response',async r=>{if(r.url().includes('/api/tickets/validate'))o.resp.push(await r.json().catch(()=>({http:r.status()})))});
await p.goto(`${BASE}/giris-terminal`);await p.locator('input').first().fill(seed.gateA);
await Promise.all([p.waitForURL(/tarayici/),p.locator('form button[type=submit]').first().click()]);await p.waitForLoadState('networkidle');return o;}
const txt=async p=>(await p.locator('body').innerText()).replace(/\s+/g,' ').slice(0,220);
(async()=>{const out={}; const mode=process.argv[3];
 if(mode==='A'){
 // A: sayfa yüklü, kamera açılmadan bağlantı kesilir
 let o=await open('offline'); await o.ctx.setOffline(true); await o.p.getByRole('button',{name:/Kamera/}).first().click(); await o.p.waitForTimeout(5000);
 await o.p.waitForTimeout(1000); out.A_down={ui:await txt(o.p),pageErrors:o.errs,failed:o.failed.length,resp:o.resp.map(r=>r.status??r.http)}; await o.ctx.setOffline(false); await o.p.waitForTimeout(6000); out.A_up={resp:o.resp.map(r=>r.status??r.http),ui:await txt(o.p)}; await o.b.close(); }
 if(mode==='B'){
 // B: kamera bağlantı varken açık; doğrulama isteği sırasında ağ kesilir, sonra geri gelir
 o=await open('offline'); await o.p.route('**/api/tickets/validate',r=>r.abort('internetdisconnected'));
 await o.p.getByRole('button',{name:/Kamera/}).first().click(); await o.p.waitForTimeout(4000);
 out.B_down={ui:await txt(o.p),pageErrors:o.errs,failedValidate:o.failed.filter(u=>u.includes('validate')).length};
 await o.p.screenshot({path:`${S}/qr/offline-B-down.png`});
 await o.p.unroute('**/api/tickets/validate'); const n=o.failed.length;
 const btn=o.p.getByRole('button',{name:/Sonraki bilet|Tekrar|Kamera/}).first(); 
 await o.p.waitForTimeout(4000); const auto=o.resp.length;
 if(!auto){ await o.p.getByRole('button',{name:/Kamera/}).first().click().catch(()=>{}); await o.p.waitForTimeout(5000);}
 out.B_up={autoRetried:auto>0,resp:o.resp.slice(0,2).map(r=>r.status??r.http),ui:await txt(o.p)};
 await o.p.screenshot({path:`${S}/qr/offline-B-up.png`}); await o.b.close(); }
 fs.writeFileSync(`${S}/qr/offline-${mode}.json`,JSON.stringify(out,null,1)); console.log(JSON.stringify(out,null,1));})();
