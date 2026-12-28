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
let mixedRun=0;
const releaseQA=Boolean(process.env.KN_RELEASE_QA);
const sample=releaseQA ? require('./release-qa.cjs') : null;
const denied=new Set();
const mixedHits=[];
const fixtureUrl=(file,host='assets.example.org')=>'https://'+host+'/'+file+'?token=secret-'+mixedRun;
const media='https://new-cdn-17.kidsnote.net/privacy-999.jpg?token=redacted';
const server=https.createServer({key:pem,cert:pem},(req,res)=>{
 const u=new URL(req.url,'https://www.kidsnote.com'), file=u.pathname;
 const json=obj=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(obj))};
 if(file.startsWith('/service/')){res.setHeader('Content-Type','text/html');return res.end('<!doctype html><title>mock kidsnote</title>')}
 if(sample)return sample.serve({u,json,req,res});
 if(file.includes('/me/info/'))return json({user:{id:12,username:'private-person',type:'parent'},children:[{id:12,name:'테스트아이'}]});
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
 setTimeout(()=>res.end('fake media'),120);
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
 const site=await ctx.newPage();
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
 const check=async state=>{
   await page.waitForSelector('#result[data-phase="'+state+'"]:visible');
   if(state!=='done')assert(!await page.isVisible('#coffee'),state);
   assert(!await page.isVisible('#coffeeDialog'));
   const size=await page.evaluate(()=>[document.body.scrollWidth,document.body.scrollHeight]);
   assert(size[0]<=396);
   console.log(state,size,await sw.evaluate(()=>chrome.action.getBadgeText({})));
   if(process.env.KN_PREVIEW)await page.screenshot({path:path.join(__dirname,'preview-'+state+(state==='done'&&await page.isVisible('#invite')?'-review':'')+'.png'),clip:{x:0,y:0,width:396,height:Math.min(600,size[1])}});
   assert(size[1]<=600);
 };
 const click=id=>page.locator('#'+id).click();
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
 if(sample){
   await sample.run({site,sw,open,click,check,getPage:()=>page});
   assert.deepEqual(errors,[]);console.log('Release QA passed');return;
 }
 await open();
 assert(!await page.isVisible('#coffee'));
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
 assert.equal(draft.searchParams.get('subject'),'[키즈노트 다운로더] 문제 신고 0.1.8');
 if(process.env.KN_RETRY_PROOF)fs.writeFileSync(path.join(__dirname,'retry-proof','album-mail.txt'),'받는 사람 '+draft.pathname+'\n제목 '+draft.searchParams.get('subject')+'\n\n'+body);
 assert.match(body,/new-cdn-17\.kidsnote\.net/);assert.match(body,/사진 1개/);
 assert.match(body,/파일 다운로드 · SERVER_FORBIDDEN/);
 assert.match(body,/앨범 · 일반 다운로드/);
 assert.match(body,/이번 실행 저장 2개/);
 assert.match(body,/파일당 누적 실패 1회 · 실패 전 저장 1개/);
 assert.match(body,/최종 서버 edge52\.cdn\.example\.org/);
 assert.equal(await page.inputValue('#diagnostic'),body.split('\n\n불편')[0]);
 assert.doesNotMatch(body,/private|SECRET|final-secret|signature|테스트아이|token|2026-06|privacy-999|Kidsnote_album|redacted|https:/);
 await click('copyDraft');assert.match(await page.innerText('#mailHint'),/복사/);await click('closeDraft');
 await click('copy');await page.waitForSelector('#copyStatus:visible');assert.match(await page.evaluate(()=>window.testCopy),/new-cdn-17\.kidsnote\.net/);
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
 assert(!await page.isVisible('#coffee'));
 assert.equal(hits['/video.mp4'],1);assert.equal(hits['/privacy-999.jpg'],3);
 assert.equal(await page.innerText('#photos'),'1');
 assert(await page.isVisible('#folder'));assert(await page.isVisible('#invite'));
 assert.match(await page.innerText('#invite'),/원하시면 짧은 후기를 남겨 주세요/);
 if(process.env.KN_COFFEE_PROOF){
   const dir=path.join(__dirname,'output','coffee-test');
   fs.mkdirSync(dir,{recursive:true});
   const height=await page.evaluate(()=>document.body.scrollHeight);
   await page.screenshot({path:path.join(dir,'review.png'),clip:{x:0,y:0,width:396,height}});
 }
 const choice=()=>sw.evaluate(async()=> (await chrome.storage.local.get('reviewChoice')).reviewChoice);
 const initialChoice=await choice();
 assert.equal(initialChoice.count,1);
 await click('closeInvite');assert(!await page.isVisible('#invite'));assert.deepEqual(await choice(),initialChoice);
 assert(!await page.isVisible('#coffee'));
 assert.equal(await sw.evaluate(()=>chrome.action.getBadgeText({})),'✓');
 await page.reload();await page.waitForSelector('#folder:visible');assert(!await page.isVisible('#invite'));
 await coffeeTest('album-retry');
 await click('again');assert(!await page.isVisible('#coffee'));
 await click('album');await page.fill('#root','album-coffee');
 await click('start');await check('done');await coffeeTest('album');
 await click('again');await click('report');await click('start');
 await page.waitForSelector('#stop:visible');await page.close();
 await sw.evaluate(()=>new Promise(resolve=>{const done=async()=>{const s=await chrome.storage.session.get('downloadRunning');if(s.downloadRunning)setTimeout(done,100);else resolve()};done()}));
 await open();await check('done');
 await coffeeTest('report');
 assert(!await page.isVisible('#invite'));assert.deepEqual(await choice(),initialChoice);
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
 assert(!await page.isVisible('#coffee'));
 // Reopen real popup code against controlled completion timestamps in this throwaway profile.
 const week=604800000;
 const baseTime=Date.now()+week*2;
 const completed=await sw.evaluate(async()=> (await chrome.storage.session.get('progress')).progress);
 const replay=async(now,when,expected,changes={})=>{
   await page.close();
   await sw.evaluate(progress=>chrome.storage.session.set({progress}),{
     ...completed,completedAt:when,skipped:0,savedCount:1,saved:{text:1},...changes
   });
   await open(now);
   await page.waitForSelector('#folder:visible, #again:visible');
   assert.equal(await page.isVisible('#coffee'),hasCoffee&&!expected&&(changes.savedCount??1)>0&&!changes.failures);
   assert.equal(await page.isVisible('#invite'),expected,'review prompt at '+now);
   assert(await page.isVisible('#review'));
 };
 await replay(initialChoice.nextAt+1,initialChoice.nextAt-1,false);
 await replay(baseTime,baseTime,false,{savedCount:0,saved:{},skipped:4});
 await replay(baseTime,baseTime,false,{savedCount:0,saved:{},done:0});
 await replay(baseTime,baseTime,true);
 assert.deepEqual(await choice(),{count:2,nextAt:baseTime+week});
 await replay(baseTime+week-1,baseTime+week-1,false);
 await replay(baseTime+week,baseTime+week,true);
 assert.equal((await choice()).count,3);
 await replay(baseTime+week*3,baseTime+week*3,false);
 for(const [id,preference] of [['never','never'],['review','opened']]){
   await sw.evaluate(()=>chrome.storage.local.remove('reviewChoice'));
   await replay(baseTime,baseTime,true);
   if(id==='review')await page.locator('#review').evaluate(el=>el.addEventListener('click',e=>e.preventDefault(),{once:true}));
   await click(id);
   assert.equal(await choice(),preference);
   await replay(baseTime+week*10,baseTime+week*10,false);
 }
 await page.close();await open();
 console.log('Review cooldown, ignored, closed, three-display cap, opt-out and review link passed');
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
 finally{await ctx.close()}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());
