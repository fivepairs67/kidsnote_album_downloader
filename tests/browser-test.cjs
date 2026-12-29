// Run in a throwaway Chrome for Testing profile. All fixture domains resolve to loopback.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), https=require('node:https'), crypto=require('node:crypto');
const extension=path.resolve(process.env.KN_TEST_EXTENSION||path.join(__dirname,'..'));
const hasCoffee=fs.existsSync(path.join(extension,'kakaopay-qr.png'));
const pem=execFileSync(process.env.OPENSSL || 'openssl',['req','-x509','-newkey','rsa:2048','-nodes','-subj','/CN=www.kidsnote.com','-keyout','-','-out','-','-days','1'],{stdio:['ignore','pipe','pipe']});
const spki=crypto.createHash('sha256').update(new crypto.X509Certificate(pem).publicKey.export({format:'der',type:'spki'})).digest('base64');
let fail=true, login=true, hits={}, page;
let accountId=12;
let mixedRun=0;
let panelGate=Boolean(process.env.KN_PANEL_QA);
let waitForReport;
const pendingMedia=[];
function releaseMedia(){
 panelGate=false;
 for(const finish of pendingMedia.splice(0))finish();
}
const releaseQA=Boolean(process.env.KN_RELEASE_QA);
const sample=releaseQA ? require('./release-qa.cjs') : null;
const denied=new Set();
const mixedHits=[];
const fixtureUrl=(file,host='assets.example.org')=>'https://'+host+'/'+file+'?token=secret-'+mixedRun;
const media='https://new-cdn-17.kidsnote.net/privacy-999.jpg?token=redacted';
const server=https.createServer({key:pem,cert:pem},(req,res)=>{
 const u=new URL(req.url,'https://www.kidsnote.com'), file=u.pathname;
 if(file==='/favicon.ico'){res.writeHead(204);return res.end()}
 const json=obj=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(obj))};
 if(file.startsWith('/service/')){
   const finish=()=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>mock kidsnote</title>')};
   if(waitForReport && file==='/service/report')return waitForReport(finish);
   return finish();
 }
 if(sample)return sample.serve({u,json,req,res});
 if(file.includes('/me/info/')){
   if(!login&&process.env.KN_CONNECT_QA){res.writeHead(401);return res.end()}
   return json({user:{id:accountId,username:'private-person',type:'parent'},children:[{id:12,name:'테스트아이'}]});
 }
 if(file.startsWith('/api/')){
   if(!login){res.writeHead(403);return res.end()}
   const post={id:file.includes('albums')?13:14,created:'2026-06-11',content:'SECRET BODY',title:'private-title',attached_images:[{id:14,original:fail==='blocked'?'https://cdn42.example.org:12345/leak.jpg?token=redacted':media}],attached_videos:[{id:15,high:'https://assets.example.org/video.mp4'}],attached_files:[{id:16,name:'private.txt',url:'https://assets.example.org/file.txt'}]};
   if(mixedRun){
     post.attached_images=[{id:40,original:fixtureUrl('ok.jpg')},{id:41,original:fixtureUrl('retry.jpg','dn.kidsnote.net')}];
     post.attached_videos=[{id:42,high:fixtureUrl('ok.mp4')},{id:43,high:fixtureUrl('retry.mp4','new-cdn-17.kidsnote.net')}];
     post.attached_files=[{id:44,name:'private-first.txt',url:fixtureUrl('ok.txt')},{id:45,name:'private-next.txt',url:fixtureUrl('retry.txt')}];
   }
   if(typeof fail==='number'){
     post.attached_images=Array.from({length:fail},(_,i)=>({id:100+i,original:'https://cdn-'+i+'.example.org:12345/leak.jpg?token=redacted'}));
   }
   if(process.env.KN_PANEL_QA){
     const empty=(id,content)=>({id,created:post.created,content,title:'blank'});
     const video=empty(83,'   ');video.attached_videos=post.attached_videos;post.attached_videos=[];
     const image=empty(84,'');image.attached_images=post.attached_images;post.attached_images=[];
     const fileOnly=empty(85,'\n');fileOnly.attached_files=post.attached_files;post.attached_files=[];
     return json({results:[post,empty(80,null),empty(81),empty(82,'\u200b'),video,image,fileOnly],next:null})
   }
   return json({results:[post],next:null})
 }
 if(mixedRun){
   mixedHits.push([file,u.searchParams.get('token')]);
   if(denied.has(file)){res.writeHead(403,{'Cache-Control':'no-store'});return res.end()}
 }
 hits[file]=(hits[file]||0)+1;
 if(fail && file==='/privacy-999.jpg'){
   res.writeHead(302,{Location:'https://edge52.cdn.example.org/final-secret.jpg?signature=private'});return res.end()
 }
 if(fail && file.endsWith('.jpg')){res.writeHead(403);return res.end()}
 res.setHeader('Content-Type','application/octet-stream');res.setHeader('Cache-Control','no-store');
 if(panelGate)pendingMedia.push(()=>res.end('fake media'));
 else setTimeout(()=>res.end('fake media'),process.env.KN_PANEL_QA?400:120);
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const port=server.address().port;
 const dest=path.resolve(process.argv[2]);
 assert(path.basename(dest).startsWith('kn-test-'));
 const rules=['www.kidsnote.com','dn.kidsnote.net','new-cdn-17.kidsnote.net','edge52.cdn.example.org','assets.example.org'].map(d=>'MAP '+d+':443 127.0.0.1:'+port).join(', ')+', MAP * ~NOTFOUND';
 const args=['--disable-extensions-except='+extension,'--load-extension='+extension,'--host-resolver-rules='+rules,'--no-proxy-server','--ignore-certificate-errors-spki-list='+spki];
 const ctx=await chromium.launchPersistentContext(path.join(dest,'profile'),{executablePath:process.env.CHROMIUM_PATH,headless:true,args,acceptDownloads:true,downloadsPath:path.join(dest,'downloads'),...(sample?{deviceScaleFactor:2,locale:'ko-KR'}:{})});
 try {
 const sw=ctx.serviceWorkers()[0]||await ctx.waitForEvent('serviceworker',{timeout:8000});
 let site=await ctx.newPage();
 await site.goto('https://www.kidsnote.com/service/album');
 await site.evaluate(()=>localStorage.setItem('knState',JSON.stringify([{id:'private-person',childId:12,roleId:-1}])));
 const errors=[];
 const popup=new URL('popup.html',sw.url()).href;
 const open=async(now)=>{
   page=await ctx.newPage();page.setDefaultTimeout(sample?30000:12000);
   if(now)await page.addInitScript(time=>{Date.now=()=>time},now);
   page.on('pageerror',e=>errors.push(e.message));
   // In an extension popup the active tab is the site, not this test's standalone UI tab.
   await page.addInitScript(()=>{if(location.protocol==='chrome-extension:'){
     Object.defineProperty(navigator,'clipboard',{value:{writeText: async text=>{window.testCopy=text}}});
     const query=chrome.tabs.query.bind(chrome.tabs);
     chrome.tabs.query=()=>query({url:'https://www.kidsnote.com/service/*'});
   }});
   await page.setViewportSize({width:396,height:600});
   await page.goto(popup);
   await page.waitForFunction(()=>document.querySelector('#connection')?.textContent==='연결됨'||document.querySelector('#connection')?.textContent==='진행 중');
 };
 const popupLinks=async(state='setup')=>{
   const result=state!=='setup'&&state!=='running';
   assert.equal(await page.isVisible('#feedback'),result,state);
   assert.equal(await page.isVisible('#review'),state==='done',state);
   assert.equal(await page.isVisible('#support'),result,state);
   assert.equal(await page.isVisible('#coffee'),state==='done'&&hasCoffee,state);
   assert(await page.locator('#feedback').evaluate(el=>el.getBoundingClientRect().bottom<=600));
 };
 const check=async state=>{
   await page.waitForSelector('#result[data-phase="'+state+'"]:visible');
   await popupLinks(state);
   assert(!await page.isVisible('#coffeeDialog'));
   const size=await page.evaluate(()=>[document.body.scrollWidth,document.body.scrollHeight]);
   assert(size[0]<=396);
   console.log(state,size,await sw.evaluate(()=>chrome.action.getBadgeText({})));
   if(process.env.KN_PREVIEW)await page.screenshot({path:path.join(__dirname,'preview-'+state+'.png'),clip:{x:0,y:0,width:396,height:Math.min(600,size[1])}});
   assert(size[1]<=600);
 };
 const click=id=>page.locator('#'+id).click();
 if(process.env.KN_RESULT_QA){
   assert(hasCoffee, 'KN_RESULT_QA requires a store build supplied through KN_TEST_EXTENSION');
   site.setDefaultTimeout(7500);
   // The local fixture can verify the OS/browser handoff without opening
   // Explorer, the mail client or an external review website on the host.
   await sw.evaluate(()=>{
     self.handoffs=[];
     chrome.downloads.show=async id=>self.handoffs.push({folder:id});
     chrome.tabs.create=async arg=>self.handoffs.push(arg);
   });
   const handoffs=()=>sw.evaluate(()=>self.handoffs);
   const stored=()=>sw.evaluate(()=>chrome.storage.session.get(['progress','panelTarget']));
   const host=site.locator('aside[aria-label="키즈노트 다운로더"]');
   const action=name=>host.locator('button.'+name);
   const view=phase=>host.locator('section.'+phase).waitFor({timeout:12500});
   const capture=async name=>{
     const box=await host.boundingBox();
     assert(box.width<=326&&box.y>=0);
     await site.screenshot({path:'output/result-'+name+'.png',clip:{x:box.x-16,y:Math.floor(box.y)-14,width:box.width+32,height:Math.ceil(box.height)+30}});
   };
   const session=await ctx.newCDPSession(site);
   const ax=async()=> (await session.send('Accessibility.getFullAXTree')).nodes;
   const control=async (role,pattern)=>{
     for(let i=0;i<40;i++){
       const found=(await ax()).find(n=>n.role?.value===role&&pattern.test(n.name?.value||''));
       if(found)return found;
       await new Promise(r=>setTimeout(r,100));
     }
     throw Error('Missing accessible control: '+pattern);
   };
   const support=async failed=>{
     await action('support').click();
     const draft=(await control('textbox',/신고 내용 미리보기/)).value.value;
     assert.match(draft,/키즈노트 다운로더 문제 신고/);
     assert.doesNotMatch(draft,/private|SECRET|signature|테스트아이|token|\.jpg|https:\/\//);
     if(failed){
       assert.match(draft,/SERVER_FORBIDDEN/);
       assert.match(draft,/new-cdn-17\.kidsnote\.net/);
       assert.match(draft,/edge52\.cdn\.example\.org/);
     }else assert.doesNotMatch(draft,/SERVER_FORBIDDEN/);
     await control('button',/주소 복사/);
     const mail=await control('link',/메일 앱 열기/);
     const href=new URL(mail.properties.find(p=>p.name==='url').value.value);
     assert.equal(href.protocol,'mailto:');
     assert.equal(href.searchParams.get('body'),draft+'\n\n불편하셨던 점을 적어 주세요.\n');
     assert(!await host.evaluate(h=>h.shadowRoot.innerHTML.includes('mailto:')));
     await capture(failed?'draft':'success-draft');
     if(failed){
       await site.keyboard.press('Tab');
       await site.keyboard.press('Enter');
       await control('StaticText',/받는 사람 주소를 복사했습니다|선택한 주소를 복사하세요/);
     }
     await site.keyboard.press('Escape');
     await action('support').waitFor({state:'visible'});
   };
   const both=async()=>{
     for(const id of ['review','support','coffee']){
       await action(id).waitFor({state:'visible'});
       await page.waitForSelector('#'+id+':visible');
     }
     for(const row of [host.locator('.links'),page.locator('#feedback .links')]){
       const items=await row.locator(':scope > :visible').evaluateAll(elements=>elements.map(el=>{
         const b=el.getBoundingClientRect();
         return [el.innerText.trim(),b.y+b.height/2];
       }));
       assert.deepEqual(items.map(r=>r[0]),['리뷰 남기기','문제 신고','커피 한 잔']);
       assert(items.every(r=>Math.abs(r[1]-items[0][1])<2));
     }
     assert.equal(await page.locator('#invite').count(),0);
   };
   await sw.evaluate(async()=>{
     await chrome.storage.local.set({reviewChoice:'never'});
     await chrome.storage.session.set({coffeeShown:true});
   });
   await open();
   await click('all');await click('start');
   await site.bringToFront();
   await view('partial');
   await check('partial');
   assert(await action('review').isHidden()&&await action('coffee').isHidden());
   assert.equal(await action('retry').innerText(),'실패한 1개만 재시도');
   await capture('partial');
   await support(true);
   await action('folder').evaluate(el=>el.click());
   assert.deepEqual(await handoffs(),[]);
   const before=await stored();
   await action('folder').click();
   await host.locator('button.folder:enabled').waitFor({state:'visible'});
   assert.deepEqual(await handoffs(),[{folder:before.progress.lastId}]);
   const videos=hits['/video.mp4'], photos=hits['/privacy-999.jpg'];
   fail=false;
   await action('retry').click();
   await view('done');
   assert.equal(hits['/video.mp4'],videos);
   assert.equal(hits['/privacy-999.jpg'],photos+1);
   assert.equal((await stored()).progress.savedCount,1);
   assert.notEqual((await stored()).panelTarget.token,before.panelTarget.token);
   await both();
   await capture('review');
   await support(false);
   await action('review').click();
   await host.locator('button.review:enabled').waitFor({state:'visible'});
   await both();
   assert.equal((await handoffs())[1].url,await page.getAttribute('#review','href'));
   assert.equal(await sw.evaluate(async()=> (await chrome.storage.local.get('reviewChoice')).reviewChoice),'never');
   console.log('Panel failure-only retry, private diagnostic, folder, trusted clicks and single review handoff passed');
   const another=async root=>{
     await page.waitForSelector('#again:enabled:visible');
     await click('again');await page.fill('#root',root);
     await click('start');await site.bringToFront();await view('done');
   };
   await another('coffee-run');
   await both();
   await site.mouse.move(0,0);
   await capture('done');
   await page.screenshot({path:'output/result-popup.png',clip:{x:0,y:0,width:396,height:await page.evaluate(()=>document.body.scrollHeight)}});
   const beforeQR=JSON.stringify(hits);
   await action('coffee').click();
   await control('image',/개발자 카카오페이 QR 코드/);
   const qr=await session.send('DOMSnapshot.captureSnapshot',{computedStyles:[]});
   const qrSource='data:image/png;base64,'+fs.readFileSync(path.join(extension,'kakaopay-qr.png')).toString('base64');
   assert(qr.strings.includes(qrSource),'QR must match the packaged local image');
   assert(!await host.evaluate(h=>h.shadowRoot.innerHTML.includes('base64')));
   assert.equal(JSON.stringify(hits),beforeQR);
   assert.equal((await handoffs()).length,2);
   await site.keyboard.press('Escape');
   await action('coffee').waitFor({state:'visible'});
   await another('third-run');
   await both();
   await another('third-run');
   const skippedRun=(await stored()).progress;
   assert.equal(skippedRun.savedCount,0);
   assert(skippedRun.skipped>0);
   await both();
   await capture('skipped');
   await action('coffee').click();
   await control('image',/개발자 카카오페이 QR 코드/);
   await site.keyboard.press('Escape');
   await action('coffee').waitFor({state:'visible'});
   await page.reload();await both();
   await page.screenshot({path:'output/result-skipped-popup.png',clip:{x:0,y:0,width:396,height:await page.evaluate(()=>document.body.scrollHeight)}});
   assert.equal((await handoffs()).length,2);
   await action('close').click();await host.waitFor({state:'detached'});
   await page.reload();await check('done');
   await click('again');await page.waitForSelector('#setup:visible');await popupLinks();
   assert.deepEqual(errors,[]);
   console.log('Local QR and links on repeated saves, skipped-only runs, reopening, dismissal and reset passed');
   return;
 }
 if(process.env.KN_PERIOD_QA){
   const month=offset=>{
     const now=new Date();
     const d=new Date(now.getFullYear(),now.getMonth()+offset,1);
     return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
   };
   const expected=month(-11)+' ~ '+month(0)+' · 이번 달 포함';
   const verify=async period=>{
     await page.waitForSelector('#start:enabled');
     await popupLinks();
     assert.equal(await page.locator('#ranges [aria-pressed="true"]').getAttribute('id'),period);
     assert.equal(await page.isVisible('#months'),period==='custom');
     assert.equal(await page.isVisible('#rangeHint'),period!=='custom');
     if(period!=='custom')assert.equal(await page.innerText('#rangeHint'),period==='year'?expected:'게시물이 많으면 다운로드에 시간이 걸릴 수 있습니다.');
     const [width,height]=await page.evaluate(()=>[document.body.scrollWidth,document.body.scrollHeight]);
     assert(width<=396&&height<=600);
     await page.screenshot({path:'output/period-'+period+'.png',clip:{x:0,y:0,width:396,height}});
   };
   const reopen=async period=>{
     await page.waitForFunction(async key=>(await chrome.storage.local.get('downloadForm')).downloadForm?.period===key,period);
     await page.close();await open();await verify(period);
   };
   await open();await verify('year');
   assert.equal((await sw.evaluate(()=>chrome.storage.local.get('downloadForm'))).downloadForm,undefined);
   await click('all');await reopen('all');
   await click('custom');await page.fill('#fromYm','2024-02');await page.fill('#toYm','2024-09');
   await page.locator('#periodTitle').click();
   await reopen('custom');
   assert.equal(await page.inputValue('#fromYm'),'2024-02');
   assert.equal(await page.inputValue('#toYm'),'2024-09');
   await click('year');await reopen('year');
   await page.close();
   await sw.evaluate(()=>chrome.storage.local.set({downloadForm:{period:'year',filters:{fromYm:'2020-01',toYm:'2020-12'}}}));
   await open();await verify('year');
   assert.deepEqual(hits,{});
   assert.deepEqual(errors,[]);
   console.log('Initial year, rolling dates, all-time notice, saved period and custom month restoration passed');
   return;
 }
 if(process.env.KN_CONNECT_QA){
   fail=false;
   const albumURL=site.url(),reportURL=albumURL.replace('/album','/report');
   const observer=await ctx.newPage();
   await observer.goto(popup);
   const unrelated=await ctx.newPage();
   const activeURL=()=>sw.evaluate(async()=> (await chrome.tabs.query({active:true,lastFocusedWindow:true}))[0].url);
   const toolbar=async (state='connected')=>{
     await unrelated.bringToFront();
     await observer.waitForFunction(()=>!chrome.extension.getViews({type:'popup'}).length);
     await sw.evaluate(()=>chrome.action.openPopup());
     await observer.waitForFunction(expect=>{
       const d=chrome.extension.getViews({type:'popup'})[0]?.document;
       if(!d)return false;
       return expect==='connected' ? d.querySelector('#connection')?.textContent==='연결됨'&&!d.querySelector('#start').disabled
        : !d.querySelector('#openKidsnote').hidden&&!d.querySelector('#openKidsnote').disabled;
     },state,{timeout:9000});
     assert.equal(await activeURL(),unrelated.url());
   };
   const press=async id=>observer.evaluate(id=>{
     const d=chrome.extension.getViews({type:'popup'})[0].document;
     if(id==='close')d.defaultView.close();else d.getElementById(id).click();
   },id);
   const waitResult=async phase=>{
     for(let i=0;i<160;i++){
       const s=await sw.evaluate(()=>chrome.storage.session.get(['progress','downloadRunning']));
       if(!s.downloadRunning&&s.progress?.phase){
         assert.equal(s.progress.phase,phase,JSON.stringify(s.progress));
         return s.progress;
       }
       await new Promise(r=>setTimeout(r,100));
     }
     throw Error('No result: '+phase);
   };
   const confirmDone=async (expected,target)=>{
     await waitResult('done');
     assert.equal(await activeURL(),expected);
     await target.locator('aside[aria-label="키즈노트 다운로더"] section.done').waitFor({timeout:4000});
     await observer.evaluate(()=>chrome.runtime.sendMessage({kind:'RESET_RESULT'}));
   };
   login=false;
   await toolbar('login');
   assert(await observer.evaluate(()=>{const d=chrome.extension.getViews({type:'popup'})[0].document;return d.querySelector('#start').disabled&&d.querySelector('#person').textContent.includes('로그인')}));
   await press('close');
   login=true;
   await toolbar();
   await site.close();
   await press('start');
   await observer.waitForFunction(()=>chrome.extension.getViews({type:'popup'})[0]?.document.querySelector('#notice:not([hidden])'));
   assert.equal(await activeURL(),unrelated.url());
   await press('close');
   assert.deepEqual(hits,{});
   console.log('Expired login and closed target blocked without downloads passed');
   site=await ctx.newPage();
   await site.goto(albumURL);
   await toolbar();
   accountId=30;
   await press('start');
   assert.equal((await waitResult('error')).detail,'CHILD_SELECTION_CHANGED');
   assert.deepEqual(hits,{});
   accountId=12;
   assert.equal((await observer.evaluate(()=>chrome.runtime.sendMessage({kind:'RESET_RESULT'}))).ok,true);
   console.log('Background account changed before download blocked passed');
   await toolbar();
   assert.equal(await sw.evaluate(async()=>(await chrome.downloads.search({})).length),0);
   assert.deepEqual(hits,{});
   await press('start');
   await confirmDone(albumURL,site);
   assert.equal(ctx.pages().filter(p=>p.url()===albumURL).length,1);
   console.log('Background album activates only at start and shows completion passed');
   const report=await ctx.newPage();
   await report.goto(reportURL);
   await toolbar();
   await press('report');
   await press('start');
   await confirmDone(reportURL,report);
   assert.equal(ctx.pages().filter(p=>p.url()===reportURL).length,1);
   assert.equal(site.url(),albumURL);
   console.log('Correct existing report tab reused with multiple lists passed');
   await report.close();
   await site.goto('https://www.kidsnote.com/service/home');
   await toolbar();
   await press('album');
   await press('start');
   await waitResult('done');
   assert.equal(site.url(),'https://www.kidsnote.com/service/home');
   await confirmDone(albumURL,ctx.pages().find(p=>p.url()===albumURL));
   console.log('Logged-in home tab connects and remains untouched passed');
   await site.close();
   const otherWindow=await sw.evaluate(async url=>{
     const [album]=await chrome.tabs.query({url});
     const win=await chrome.windows.create({tabId:album.id,focused:false});
     return win.id;
   },albumURL);
   await toolbar();
   await press('start');
   await waitResult('done');
   assert.equal(await sw.evaluate(async()=> (await chrome.windows.getLastFocused()).id),otherWindow);
   assert.equal(ctx.pages().filter(p=>p.url()===albumURL).length,1);
   console.log('Other window connects without focus theft and activates on start passed');
   return;
 }
 if(process.env.KN_TOOLBAR_QA){
   // Use the actual toolbar view, with a separate extension page as the observer.
   const observer=await ctx.newPage();
   await observer.goto(popup);
   await observer.waitForSelector('#connection.online');
   const inspect=async()=>observer.evaluate(()=>{
     const views=chrome.extension.getViews({type:'popup'});
     const doc=views[0]?.document;
     return {views:views.length,open:!!doc?.querySelector('#openKidsnote:enabled:not([hidden])'),
       connected:doc?.getElementById('connection')?.textContent==='연결됨',
       start:doc?.getElementById('start')?.disabled===false,period:doc?.getElementById('year')?.getAttribute('aria-pressed')};
   });
   const until=async predicate=>{
     for(let i=0;i<55;i++){
       const s=await inspect();
       if(predicate(s))return s;
       await new Promise(r=>setTimeout(r,100));
     }
     console.log('Toolbar debug',await sw.evaluate(async()=>({
       active:(await chrome.tabs.query({active:true})).map(t=>[t.url,t.status,t.windowId]),
       focused:(await chrome.windows.getLastFocused()).focused,
       popupCount:(await chrome.runtime.getContexts({contextTypes:['POPUP']})).length
     })));
     throw Error('Toolbar state: '+JSON.stringify(await inspect()));
   };
   await sw.evaluate(()=>chrome.action.openPopup());
   await until(s=>s.views===1&&s.connected&&s.start&&!s.open);
   assert.equal(await sw.evaluate(async()=> (await chrome.tabs.query({active:true}))[0].url),popup);
   assert.deepEqual(hits,{});
   console.log('Automatic connection from a different tab without switching passed');
   await observer.evaluate(()=>chrome.extension.getViews({type:'popup'})[0].close());
   await until(s=>s.views===0);
   await site.close();
   await sw.evaluate(()=>chrome.action.openPopup());
   await until(s=>s.views===1&&s.open);
   await observer.evaluate(()=>{
     const doc=chrome.extension.getViews({type:'popup'})[0].document;
     doc.getElementById('year').click();
     doc.getElementById('openKidsnote').click();
   });
   const actual=await until(s=>s.views===1&&s.connected&&s.start);
   assert.equal(actual.period,'true');
   assert.deepEqual(hits,{});
   console.log('Real toolbar to real toolbar transition passed');
   // Simulate Chrome rejecting the first open request during tab activation.
   // All follow-up attempts use the real API in this temporary profile.
   const rejectFirst=async()=>{
     await observer.bringToFront();
     await until(s=>s.views===0);
     await ctx.pages().find(p=>p.url().endsWith('/service/album')).close();
     await sw.evaluate(async()=>{
       await chrome.action.openPopup();
       const open=chrome.action.openPopup.bind(chrome.action);
       self.restoreOpen=()=>{chrome.action.openPopup=open};
       self.openAttempts=0;
       chrome.action.openPopup=async options=>{
         if(++self.openAttempts===1)throw Error('Failed to open popup.');
         return open(options);
       };
     });
     await until(s=>s.views===1&&s.open);
     await observer.evaluate(()=>chrome.extension.getViews({type:'popup'})[0].document.getElementById('openKidsnote').click());
   };
   await rejectFirst();
   await until(s=>s.views===1&&s.connected&&s.start);
   assert.equal(await sw.evaluate(()=>{self.restoreOpen();return self.openAttempts}),2);
   await observer.evaluate(()=>chrome.extension.getViews({type:'popup'})[0].close());
   await until(s=>s.views===0);
   await new Promise(r=>setTimeout(r,950));
   assert.equal((await inspect()).views,0);
   console.log('Popup recovers from a rejected open and stays closed after dismissal passed');
   await rejectFirst();
   for(let i=0;i<60&&!await sw.evaluate(()=>self.openAttempts);i++)await new Promise(r=>setTimeout(r,50));
   assert.equal(await sw.evaluate(()=>self.openAttempts),1);
   await observer.bringToFront();
   await new Promise(r=>setTimeout(r,1150));
   assert.equal(await sw.evaluate(()=>{self.restoreOpen();return self.openAttempts}),1);
   assert.equal((await inspect()).views,0);
   console.log('No retry after leaving the album tab passed');
   await ctx.pages().find(p=>p.url().endsWith('/service/album')).close();
   site=await ctx.newPage();
   // A slow new tab must not steal focus after the user leaves it.
   await observer.bringToFront();
   await until(s=>s.views===0);
   let release;
   let reached;
   const waiting=new Promise(resolve=>{reached=resolve});
   waitForReport=finish=>{release=finish;reached()};
   await sw.evaluate(()=>chrome.action.openPopup());
   await until(s=>s.views===1&&s.open);
   await observer.evaluate(()=>{
     const doc=chrome.extension.getViews({type:'popup'})[0].document;
     doc.getElementById('report').click();
     doc.getElementById('openKidsnote').click();
   });
   let timer;
   await Promise.race([waiting,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('No navigation')),4500)})])
     .finally(()=>clearTimeout(timer));
   await site.bringToFront();
   release();
   await new Promise(r=>setTimeout(r,950));
   assert.equal((await inspect()).views,0);
   assert.equal(await sw.evaluate(async()=> (await chrome.tabs.query({active:true}))[0].url),site.url());
   assert.deepEqual(hits,{});
   console.log('No popup after user switches away passed');
   waitForReport=null;
   const report=ctx.pages().find(p=>p.url().endsWith('/service/report'));
   assert(report);
   await report.close();
   await observer.bringToFront();
   await sw.evaluate(()=>chrome.action.openPopup());
   await until(s=>s.views===1&&s.open);
   await observer.evaluate(()=>{
     const doc=chrome.extension.getViews({type:'popup'})[0].document;
     doc.getElementById('report').click();
     doc.getElementById('openKidsnote').click();
   });
   await until(s=>s.views===1&&s.connected&&s.start);
   assert.equal(await sw.evaluate(async()=> (await chrome.tabs.query({active:true}))[0].url),'https://www.kidsnote.com/service/report');
   assert.deepEqual(hits,{});
   console.log('Real toolbar opens on a newly created report tab passed');
   return;
 }
 if(process.env.KN_AUTO_QA){
   await site.close();
   const contexts=()=>sw.evaluate(()=>chrome.runtime.getContexts({contextTypes:['POPUP']}));
   const windows=()=>sw.evaluate(async()=> (await chrome.windows.getAll()).length);
   const count=await windows();
   const launch=async target=>{
     page=await ctx.newPage();
     page.setDefaultTimeout(6500);
     await page.goto(popup);
     await page.waitForSelector('#openKidsnote:enabled:visible');
     await click(target);
     await click('year');
     await page.fill('#root','키즈노트 테스트');
     await Promise.all([page.waitForEvent('close'),click('openKidsnote')]);
     for(let i=0;i<45;i++){
       const views=await contexts();
       if(views.length){
         assert.equal(views.length,1);
         assert.equal(views[0].documentUrl,popup);
         break;
       }
       await new Promise(r=>setTimeout(r,120));
     }
     console.log('Opened',target,await sw.evaluate(async()=>({focused:(await chrome.windows.getLastFocused()).focused,active:(await chrome.tabs.query({active:true})).map(t=>t.url), popupCount:(await chrome.runtime.getContexts({contextTypes:['POPUP']})).length})));
     assert.equal((await contexts()).length,1);
     assert.equal(await windows(),count);
     const f=await sw.evaluate(async()=> (await chrome.storage.local.get('downloadForm')).downloadForm);
     assert.equal(f.mode,target);assert.equal(f.period,'year');assert.equal(f.root,'키즈노트 테스트');
     assert.deepEqual(hits,{});
   };
   await launch('album');
   assert.equal(ctx.pages().filter(p=>p.url().endsWith('/service/album')).length,1);
   await ctx.pages().find(p=>p.url().endsWith('/service/album')).close();
   await launch('report');
   assert.equal(ctx.pages().filter(p=>p.url().endsWith('/service/report')).length,1);
   console.log('Native popup reopens for new Kidsnote tabs passed');
   return;
 }
 if(process.env.KN_REOPEN_QA){
   fail=false;
   const host=site.locator('aside[aria-label="키즈노트 다운로더"]');
   await open();
   await click('start');
   await page.waitForSelector('#result[data-phase="done"]');
   await host.locator('section.done').waitFor({timeout:5000});
   await page.close();
   // Leave the toolbar closed beyond the usual MV3 idle timeout.
   console.log('Testing an idle worker with a visible completion');
   if(process.env.KN_IDLE)await new Promise(resolve=>setTimeout(resolve,36000));
   await open();
   await click('again');
   await host.waitFor({state:'detached',timeout:3000});
   assert(await page.isVisible('#setup'));
   assert.equal(await page.evaluate(async()=> (await chrome.storage.session.get('panelTarget')).panelTarget),undefined);
   assert.equal(await page.evaluate(()=>chrome.action.getBadgeText({})), '');
   console.log('Completion reset passed');
   return;
 }
 const coffeeTest=async name=>{
   if(!hasCoffee){
     assert(!await page.isVisible('#coffee'));
     assert.equal(await page.locator('#coffeeDialog img[src]').count(),0);
     console.log('Public build without payment image passed:',name);
     return;
   }
   const requests=[];
   const watch=request=>{if(/^https?:/.test(request.url()))requests.push(new URL(request.url()).hostname)};
   const tabCount=ctx.pages().length;
   const url=page.url();
   const before=await sw.evaluate(()=>chrome.storage.local.get('reviewChoice'));
   const screenshot=async suffix=>{
     if(!process.env.KN_COFFEE_PROOF)return;
     const dir=path.join(__dirname,'output','coffee-test');
     fs.mkdirSync(dir,{recursive:true});
     const height=await page.evaluate(()=>document.body.scrollHeight);
     assert(height<=600);
     await page.setViewportSize({width:396,height});
     await page.screenshot({path:path.join(dir,name+suffix+'.png')});
   };
   await page.waitForSelector('#coffee:visible');
   assert(!await page.isVisible('#invite'));
   const coffeeBox=await page.locator('#coffee').boundingBox();
   const supportBox=await page.locator('#support').boundingBox();
   assert(coffeeBox.width<150 && coffeeBox.height<=28 && Math.abs(coffeeBox.y-supportBox.y)<3);
   console.log('Footer size',coffeeBox.width,coffeeBox.height);
   await screenshot('-done');
   page.on('request',watch);
   await click('coffee');
   const dialog=page.locator('#coffeeDialog');
   await dialog.waitFor({state:'visible'});
   assert.equal(await dialog.locator('a,form,iframe').count(),0);
   const qr=dialog.locator('img');
   assert.equal(await qr.getAttribute('src'),'kakaopay-qr.png');
   await qr.evaluate(img=>img.decode());
   assert.equal(await qr.evaluate(img=>img.naturalWidth),516);
   assert.doesNotMatch(await dialog.innerText(),/실명|fivepairs67|테스트아이|https?:|무료|후원|결제/);
   assert.match(await dialog.innerText(),/카카오페이 송금 QR/);
   await screenshot('-dialog');
   assert(await dialog.evaluate(d=>d.scrollHeight<=d.clientHeight&&d.getBoundingClientRect().bottom<=innerHeight&&d.scrollWidth<=d.clientWidth));
   if(process.env.KN_COFFEE_PROOF)await qr.screenshot({path:path.join(__dirname,'output','coffee-test',name+'-qr.png')});
   await click('closeCoffee');
   assert(!await dialog.isVisible());
   await click('coffee');await page.keyboard.press('Escape');
   assert(!await dialog.isVisible());
   await page.setViewportSize({width:396,height:600});
   page.off('request',watch);
   assert.deepEqual(requests,[]);
   assert.equal(ctx.pages().length,tabCount);
   assert.equal(page.url(),url);
   assert.deepEqual(await sw.evaluate(()=>chrome.storage.local.get('reviewChoice')),before);
   console.log('Coffee dialog passed:',name,'no external requests or new tabs');
 };
 const proof=async name=>{
   if(!process.env.KN_RETRY_PROOF)return;
   const dir=path.join(__dirname,'retry-proof');
   fs.mkdirSync(dir,{recursive:true});
   const height=await page.evaluate(()=>document.body.scrollHeight);
   await page.screenshot({path:path.join(dir,name+'.png'),clip:{x:0,y:0,width:396,height:Math.min(600,name.includes('draft')?600:height)}});
 };
 if(process.env.KN_PANEL_QA){
   fail=false;
   const host='aside[aria-label="키즈노트 다운로더"]';
   const shot=async (name,side='right')=>{
     const rect=await box.boundingBox();
     const bounds=site.viewportSize();
     assert.equal(side==='left'?rect.x:bounds.width-rect.x-rect.width,16);
     assert(Math.abs(bounds.height-rect.y-rect.height-16)<1);
     assert(rect.x+rect.width<=bounds.width-16);
     await site.screenshot({path:'output/panel-'+name+'.png',clip:{x:Math.max(0,rect.x-16),y:Math.floor(rect.y)-14,width:Math.min(bounds.width,358),height:Math.ceil(rect.height)+30}});
   };
   const wait=async phase=>site.locator(host+' section.'+phase).waitFor({timeout:6500});
   const winCount=()=>sw.evaluate(async()=> (await chrome.windows.getAll()).length);
   const before=await winCount();
   await site.close();
   page=await ctx.newPage();
   await page.setViewportSize({width:396,height:600});
   await page.goto(popup);
   await page.waitForSelector('header #openKidsnote:enabled:visible');
   await popupLinks();
   assert(await page.isDisabled('#start'));
   const openedSite=ctx.waitForEvent('page',{timeout:6500});
   await Promise.all([page.waitForEvent('close',{timeout:5000}),click('openKidsnote')]);
   await (await openedSite).waitForURL('https://www.kidsnote.com/service/album',{timeout:6500});
   assert.equal(await winCount(),before);
   assert.equal(ctx.pages().filter(p=>p.url().endsWith('/service/album')).length,1);
   site=ctx.pages().find(p=>p.url().endsWith('/service/album'));
   const box=site.locator(host);
   await open();
   const other=await ctx.newPage();
   await other.goto('https://www.kidsnote.com/service/report');
   await site.setViewportSize({width:1050,height:760});
   await click('start');
   await wait('running');
   await check('running');
   assert.equal(await box.locator('.links button:visible').count(),0);
   await shot('running');
   await site.setViewportSize({width:980,height:510});
   await shot('shortened');
   await box.getByRole('button',{name:'접기'}).click();
   assert(await box.locator('footer').isHidden());
   await box.getByRole('button',{name:'펼치기'}).click();
   await box.getByRole('button',{name:'중지'}).click();
   releaseMedia();
   await wait('stopped');
   await check('stopped');
   assert.deepEqual(await box.locator('.links button:visible').allInnerTexts(),['문제 신고']);
   await shot('stopped');
   await page.waitForSelector('#resume:visible:enabled');
   panelGate=true;
   await site.setViewportSize({width:980,height:640});
   await click('resume');
   await wait('running');
   await site.reload();
   await wait('running');
   releaseMedia();
   await wait('done');
   assert.equal(await other.locator(host).count(),0);
   assert.equal(await winCount(),before);
   assert.equal(await page.innerText('#photos'),'1');
   const rendered=await box.locator('section').innerText();
   assert.doesNotMatch(rendered,/private|SECRET|테스트아이|https:|\.jpg|token/);
   await shot('done');
   await box.getByRole('button',{name:'상태 표시 닫기'}).click();
   assert.equal(await box.count(),0);
   await click('again');
   await site.setViewportSize({width:980,height:639});
   await click('start');
   await wait('done');
   await shot('low','left');
   await site.setViewportSize({width:1120,height:850});
   await shot('grown','left');
   assert.match(await box.locator('section').innerText(),/건너뜀/);
   await click('again');
   await click('report');
   await site.setViewportSize({width:320,height:580});
   await click('start');
   await wait('done');
   await page.waitForSelector('#result[data-phase="done"]');
   assert.equal(await page.innerText('#text'),'1');
   assert.equal(await page.innerText('#photos'),'1');
   assert.equal(await page.innerText('#videos'),'1');
   assert.equal(await page.innerText('#files'),'1');
   await shot('small','left');
   // Playwright uses generated IDs as filenames in the disposable downloads directory.
   const txt=await sw.evaluate(async()=> (await chrome.downloads.search({})).filter(item=>item.url.startsWith('data:text/plain')).map(item=>decodeURIComponent(item.url.split(',')[1])));
   assert.deepEqual(txt,['SECRET BODY','SECRET BODY']);
   assert.equal((await sw.evaluate(async()=> (await chrome.downloads.search({})).filter(d=>d.state==='complete').length)),7);
   assert.equal(await winCount(),before);
   assert.deepEqual(errors,[]);
   console.log('Page panel, isolation, stop, resume, reload, duplicate prevention and blank text cases passed');return;
 }
 if(sample){
   await sample.run({site,sw,open,click,check,getPage:()=>page});
   assert.deepEqual(errors,[]);console.log('Release QA passed');return;
 }
 await open();
 await popupLinks();
 await click('start');await check('running');
 await page.waitForSelector('#retry:visible');await check('partial');
 await proof('album-failed');
 assert.equal(await page.locator('#photos').innerText(),'0');
 assert.equal(await page.locator('#videos').innerText(),'1');
 assert.equal(await sw.evaluate(()=>chrome.action.getBadgeText({})),'!');
 assert(!await page.isVisible('#invite'));
 assert.equal(await page.getAttribute('#review','href'),'https://chromewebstore.google.com/detail/kidsnote-album-downloader/nhbdlacdjcdfhblnhihklhembdefjppo/reviews');
 await click('support');
 await proof('album-draft');
 if(process.env.KN_PREVIEW)await page.screenshot({path:path.join(__dirname,'preview-draft.png'),clip:{x:0,y:0,width:396,height:600}});
 assert(await page.locator('#diagnostic').evaluate(el=>el.scrollHeight <= el.clientHeight));
 const draft=new URL(await page.getAttribute('#mail','href'));
 assert.equal(draft.protocol,'mailto:');assert.equal(draft.pathname,'fivepairs67@gmail.com');
 const body=draft.searchParams.get('body');console.log(body);
 assert.equal(draft.searchParams.get('subject'),'[키즈노트 다운로더] 문제 신고 0.1.9');
 if(process.env.KN_RETRY_PROOF)fs.writeFileSync(path.join(__dirname,'retry-proof','album-mail.txt'),'받는 사람 '+draft.pathname+'\n제목 '+draft.searchParams.get('subject')+'\n\n'+body);
 assert.match(body,/new-cdn-17\.kidsnote\.net/);assert.match(body,/사진 1개/);
 assert.match(body,/파일 다운로드 · SERVER_FORBIDDEN/);
 assert.match(body,/앨범 · 일반 다운로드/);
 assert.match(body,/이번 실행 저장 2개/);
 assert.match(body,/파일당 누적 실패 1회 · 실패 전 저장 1개/);
 assert.match(body,/최종 서버 edge52\.cdn\.example\.org/);
 assert.equal(await page.inputValue('#diagnostic'),body.split('\n\n불편')[0]);
 assert.doesNotMatch(body,/private|SECRET|final-secret|signature|테스트아이|token|2026-06|privacy-999|Kidsnote_album|redacted|https:/);
 await click('copyAddress');assert.equal(await page.evaluate(()=>window.testCopy),draft.pathname);
 await click('copyDraft');assert.match(await page.innerText('#mailHint'),/복사/);await click('closeDraft');
 assert.match(await page.evaluate(()=>window.testCopy),/new-cdn-17\.kidsnote\.net/);
 if(await page.isVisible('#draft'))await click('closeDraft');
 await click('retry');
 await page.waitForFunction(()=>document.querySelector('#phase').textContent==='앨범 일부 파일 저장 실패' && !document.querySelector('#retry').disabled);
 await page.reload();await page.waitForSelector('#retry:visible');await click('support');
 const second=await page.inputValue('#diagnostic');
 const secondMail=new URL(await page.getAttribute('#mail','href'));
 assert.equal(secondMail.searchParams.get('body'),second+'\n\n불편하셨던 점을 적어 주세요.\n');
 console.log(second);await proof('album-retry-draft');
 assert.match(second,/앨범 · 실패 파일 재시도/);assert.match(second,/파일당 누적 실패 2회 · 실패 전 저장 0개/);
 await click('closeDraft');
 fail=false;await click('retry');await check('done');
 await proof('album-recovered');
 assert.equal(await page.isVisible('#coffee'),hasCoffee);
 assert.equal(hits['/video.mp4'],1);assert.equal(hits['/privacy-999.jpg'],3);
 assert.equal(await page.innerText('#photos'),'1');
 assert(await page.isVisible('#folder'));
 assert(await page.isVisible('#review'));
 assert.equal(await page.locator('#invite').count(),0);
 assert.equal(await sw.evaluate(()=>chrome.action.getBadgeText({})),'✓');
 await page.reload();await page.waitForSelector('#folder:visible');
 await coffeeTest('album-retry');
 await click('again');
 await page.waitForSelector('#setup:visible');
 await popupLinks();
 await click('album');await page.fill('#root','album-coffee');
 await click('start');await check('done');await coffeeTest('album');
 await click('again');await click('report');await click('start');
 await page.waitForSelector('#stop:visible');await page.close();
 await sw.evaluate(()=>new Promise(resolve=>{const done=async()=>{const s=await chrome.storage.session.get('downloadRunning');if(s.downloadRunning)setTimeout(done,100);else resolve()};done()}));
 await open();await check('done');
 await coffeeTest('report');
 assert(await page.isVisible('#review'));
 for(const id of ['photos','files','videos','text'])assert.equal(await page.innerText('#'+id),'1',id);
 await click('again');await click('custom');await page.fill('#fromYm','2026-07');await page.fill('#toYm','2026-06');await click('start');
 assert.match(await page.innerText('#notice'),/종료 월/);
 await click('all');login=false;await click('start');await check('error');
 await click('support');assert.match(await page.inputValue('#diagnostic'),/계정·대상 확인 · HTTP_403/);
 assert.match(await page.inputValue('#diagnostic'),/조회 서버 www\.kidsnote\.com/);
 await click('closeDraft');login=true;
 await click('again');await page.fill('#root','new_folder');await click('start');
 await page.waitForSelector('#stop:visible');await click('stop');await check('stopped');
 await page.waitForSelector('#resume:visible');await click('resume');await check('done');
 assert(!await page.isVisible('#invite'));
 await click('again');await click('start');await check('done');assert.match(await page.innerText('#summary'),/기존 파일 4개/);
 await popupLinks('done');
 const completed=await sw.evaluate(async()=> (await chrome.storage.session.get('progress')).progress);
 for(const preference of ['never','opened',{count:3,nextAt:Date.now()+604800000}]){
   await page.close();
   await sw.evaluate(async({completed,preference})=>{
     await chrome.storage.local.set({reviewChoice:preference});
     await chrome.storage.session.set({coffeeShown:true,progress:{...completed,skipped:0,savedCount:1,saved:{text:1},panelOffer:'none'}});
   },{completed,preference});
   await open();
   assert(await page.isVisible('#review'));
   assert.equal(await page.isVisible('#coffee'),hasCoffee);
   assert.equal(await page.locator('#invite').count(),0);
   assert.deepEqual(await sw.evaluate(async()=> (await chrome.storage.local.get('reviewChoice')).reviewChoice),preference);
 }
 console.log('Legacy review and coffee limits ignored without modifying existing preferences passed');
 // Same post, one working and one failing file per kind. Rotate signed URLs each round.
 await click('again');await click('report');await page.fill('#root','private-mixed');
 fail=false;
 const receipts=async()=>sw.evaluate(async()=> (await chrome.downloads.search({})).map(x=>({id:x.id,state:x.state,kind:x.url.startsWith('data:')?'text':new URL(x.url).pathname})));
 const seen=new Set((await receipts()).map(x=>x.id));
 const audit=async (expected,failed)=>{
   const added=(await receipts()).filter(x=>!seen.has(x.id));
   added.forEach(x=>seen.add(x.id));
   assert.deepEqual(added.map(x=>x.kind).sort(),[...expected].sort());
   assert.deepEqual(added.filter(x=>x.state==='interrupted').map(x=>x.kind).sort(),[...failed].sort());
   assert(added.every(x=>x.state==='interrupted'||x.state==='complete'));
   assert.deepEqual(mixedHits.splice(0),expected.filter(x=>x!=='text').map(x=>[x,'secret-'+mixedRun]));
   console.log('Round',mixedRun,'downloads:',expected,'failed:',failed);
 };
 const draftCheck=async (n,saved)=>{
   await click('support');
   const summary=await page.inputValue('#diagnostic');
   const mail=new URL(await page.getAttribute('#mail','href'));
   assert.equal(mail.pathname,draft.pathname);
   assert.equal(mail.searchParams.get('subject'),draft.searchParams.get('subject'));
   assert.equal(mail.protocol,'mailto:');
   assert(mail.href.length<=1900);
   assert.equal(mail.searchParams.get('body'),summary+'\n\n불편하셨던 점을 적어 주세요.\n');
   assert.doesNotMatch(summary,/private|SECRET|signature|테스트아이|token|2026-06|retry\.|https:|secret-|12345|leak|redacted/);
   assert(await page.locator('#draft').evaluate(el=>el.scrollHeight<=el.clientHeight && el.getBoundingClientRect().bottom<=600));
   const scenario=mixedRun||('bulk-'+n);
   await proof('report-draft-'+scenario);
   if(n>1){
     assert(await page.isVisible('#togglePreview'));
     if(n===3) {
       for(const host of ['dn.kidsnote.net','new-cdn-17.kidsnote.net','assets.example.org'])assert(summary.includes(host));
       assert.equal(summary.match(/SERVER_FORBIDDEN/g).length,3);
       assert.doesNotMatch(summary,/생략/);
     } else if(n===30) {
       assert.equal(summary.match(/cdn-\d+\.example\.org/g).length,30);
       assert.equal(summary.match(/ATTACHMENT_URL_PORT/g).length,1);
       assert.doesNotMatch(summary,/생략/);
     } else {
       const omitted=Number(summary.match(/외 (\d+)개 생략/)[1]);
       assert(omitted>0 && omitted<n);
       assert.equal(summary.match(/cdn-\d+\.example\.org/g).length+omitted,n);
       assert.match(summary,/ATTACHMENT_URL_PORT/);
     }
     await click('togglePreview');
     assert.equal(await page.getAttribute('#mail','href'),mail.href);
   } else assert(!await page.isVisible('#togglePreview'));
   const preview=await page.inputValue('#diagnostic');
   assert(preview.includes('실패 파일 '+n+'개'));
   assert(preview.includes('이번 실행 저장 '+saved+'개'));
   assert.doesNotMatch(preview,/private|SECRET|signature|테스트아이|token|2026-06|retry\.|https:|secret-|12345|leak|redacted/);
   if(n>1){
     assert.notEqual(summary,preview);
     await click('togglePreview');assert.equal(await page.inputValue('#diagnostic'),summary);
     await click('copyDraft');assert.equal(await page.evaluate(()=>window.testCopy),preview);
   }
   console.log('Mail',mail.href.length,'prefilled',summary);
   if(process.env.KN_RETRY_PROOF){
     fs.writeFileSync(path.join(__dirname,'retry-proof','report-preview-'+scenario+'.txt'),preview);
     fs.writeFileSync(path.join(__dirname,'retry-proof','report-mail-'+scenario+'.txt'),mail.searchParams.get('body'));
   }
   await click('closeDraft');return preview;
 };
 mixedRun=1;
 const broken=['/retry.jpg','/retry.mp4','/retry.txt'];
 broken.forEach(f=>denied.add(f));
 await click('start');await check('partial');await page.waitForSelector('#retry:visible');
 await audit(['text','/ok.jpg',broken[0],'/ok.mp4',broken[1],'/ok.txt',broken[2]],broken);
 await proof('report-failed');
 const firstMixed=await draftCheck(3,4);
 for(const label of ['사진','동영상','첨부파일'])assert(firstMixed.includes(label+' 1개 · 파일 다운로드 · SERVER_FORBIDDEN'));
 assert.match(firstMixed,/요청 서버 dn\.kidsnote\.net/);
 await page.close();await open();await page.waitForSelector('#retry:visible');
 mixedRun=2;denied.delete(broken[0]);denied.delete(broken[1]);
 await click('retry');await check('running');await check('partial');await page.waitForSelector('#retry:visible');
 await audit(broken,[broken[2]]);
 const remaining=await draftCheck(1,2);
 assert.match(remaining,/첨부파일 1개 · 파일 다운로드 · SERVER_FORBIDDEN/);
 assert.match(remaining,/파일당 누적 실패 2회/);assert.doesNotMatch(remaining,/사진|동영상|dn\.kidsnote\.net/);
 mixedRun=3;denied.clear();await click('retry');await check('done');
 await audit([broken[2]],[]);assert(!await page.isVisible('#retry'));
 await proof('report-recovered');
 mixedRun=0;
 let bulk;
 for(const total of [30,80]){
   await click('again');await page.fill('#root','private-bulk-'+total);fail=total;
   await click('start');await check('partial');await page.waitForSelector('#retry:visible');
   bulk=await draftCheck(total,3);
   assert.equal(bulk.match(/요청 서버 cdn-\d+\.example\.org/g).length,total);
 }
 await click('support');
 await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('denied')}});
 await click('copyDraft');assert.match(await page.innerText('#mailHint'),/Ctrl\+C/);
 assert.equal(await page.locator('#diagnostic').evaluate(t=>t.value.slice(t.selectionStart,t.selectionEnd)),bulk);
 await click('closeDraft');
 await click('again');await page.fill('#root','privacy-check');
 fail='blocked';await click('start');await page.waitForSelector('#retry:visible');await click('support');
 const blocked=await page.inputValue('#diagnostic');
 assert.match(blocked,/주소 확인 · ATTACHMENT_URL_PORT/);
 assert.match(blocked,/요청 서버 cdn42.example.org/);
 assert.doesNotMatch(blocked,/12345|leak|redacted/);
 assert.equal(hits['/leak.jpg'],undefined);
 assert.deepEqual(errors,[]);console.log('Browser tests passed');
 }catch(e){if(page&&!page.isClosed())console.log(await page.locator('body').innerText());throw e}
 finally{releaseMedia();await ctx.close()}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
