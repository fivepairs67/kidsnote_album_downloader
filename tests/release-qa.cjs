// Dedicated synthetic account for release checks. Called by browser-test.cjs on loopback.
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
let who=12, broken=true, scenario='normal';
let releaseFourth;
const fourthPost=new Promise(resolve=>{releaseFourth=resolve});
const requests=[], files=[];
const url=name=>'https://dn.kidsnote.net/'+name+'?signature=test';
function entry(n,report=false) {
  return {id:n,created:'2026-05-'+String(23-Math.floor(n/2)).padStart(2,'0'),content:'가상 본문 '+n,
    title:'봄 소풍',class_name:'햇살반',
    attached_images:[{id:n*10,original:url(n+'.jpg')}],
    attached_videos:n%3===0?[{id:n*10+1,high:url(n+'.mp4')}]:[],
    attached_files:report?[{id:n*10+2,name:'안내문.pdf',url:url(n+'.pdf')}]:[]};
}
function serve({u,json,req,res}){
  if(u.pathname==='/favicon.ico'){res.writeHead(204);return res.end()}
  if(u.pathname.includes('/me/info/'))return json({user:{id:who,username:'parent'+who,type:'parent'},
    children:[{id:12,name:'봄이',enrollment:[{id:32,child:12,center_name:'새싹어린이집',is_approved:true}]},{id:13,name:'여름이'}]});
  if(u.pathname.startsWith('/api/')){
    if(u.searchParams.get('page_size')==='1')return json({results:[],next:null});
    const token=u.searchParams.get('page');
    requests.push([u.pathname,token,req.headers['x-enrollment']]);
    if(scenario==='repeat')return json({results:[entry(0)],next:'same'});
    if(scenario==='range')return json({results:['2026-06','2026-05','2026-04'].map((m,i)=>({...entry(i),created:m+'-15'})),next:null});
    if(scenario==='pages')return json({results:token?[entry(0),entry(1)]:[entry(0)],next:token?null:'page-2'});
    return json({results:Array.from({length:6},(_,i)=>entry(i,u.pathname.includes('reports'))),next:null});
  }
  files.push(u.pathname);
  res.setHeader('Cache-Control','no-store');
  if(broken&&u.pathname==='/5.jpg'){res.writeHead(403);return res.end()}
  res.setHeader('Content-Type','application/octet-stream');
  if(u.pathname==='/3.jpg')return fourthPost.then(()=>res.end('test media'));
  res.end('test media');
}
async function run({site,sw,open,click,check,getPage}){
  const dir=path.join(__dirname,'output','store-src');
  fs.mkdirSync(dir,{recursive:true});
  const select=child=>site.evaluate(([child,id])=>localStorage.setItem('knState',JSON.stringify([{id:'parent'+id,childId:child,roleId:child===12?32:-1}])),[child,who]);
  const reopen=async()=>{if(getPage())await getPage().close();await open();return getPage()};
  const shot=async name=>{
    const page=getPage();
    await page.mouse.move(0,0);
    const height=await page.evaluate(()=>document.body.scrollHeight);
    assert(height<=600);
    await page.screenshot({path:path.join(dir,name+'.png'),clip:{x:0,y:0,width:396,height}});
  };
  const progress=()=>sw.evaluate(async()=>(await chrome.storage.session.get('progress')).progress);
  const panelShot=async(name,phase)=>{
    const card=site.locator('aside[aria-label="키즈노트 다운로더"] section.'+phase);
    await card.waitFor({state:'visible',timeout:8000});
    await site.mouse.move(0,0);
    await card.screenshot({path:path.join(dir,'panel-'+name+'.png')});
  };
  await sw.evaluate(()=>chrome.storage.local.set({downloadForm:{mode:'album'},reviewChoice:'closed'}));
  await select(12);let page=await reopen();
  assert.equal(await sw.evaluate(async()=>(await chrome.storage.local.get('reviewChoice')).reviewChoice),'closed');
  await sw.evaluate(()=>chrome.storage.local.remove('reviewChoice'));
  assert.match(await page.innerText('#person'),/봄이 · 새싹어린이집/);
  await shot('album');
  await click('report');await click('custom');
  await page.fill('#fromYm','2026-03');await page.fill('#toYm','2026-05');
  await page.locator('#periodTitle').click();await shot('report');
  await click('album');await click('all');
  await select(13);await click('start');await check('error');
  assert.equal((await progress()).detail,'CHILD_SELECTION_CHANGED');
  assert.equal(requests.length,0);
  await select(12);page=await reopen();await click('again');
  await click('start');await check('running');
  await page.waitForFunction(()=>document.querySelector('#percent').textContent==='50%');
  try{
    await shot('running');
    await panelShot('running','running');
  }finally{releaseFourth()}
  await check('partial');await page.waitForSelector('#retry:visible');await shot('retry');
  await panelShot('retry','partial');
  assert.equal((await progress()).failures,1);
  assert(requests.every(([s,t,h])=>s.includes('children/12/')&&h==='32'));
  const before=files.length;
  who=15;await select(12);page=await reopen();await click('retry');await check('error');
  assert.equal((await progress()).detail,'CHILD_SELECTION_CHANGED');
  assert.equal(files.length,before);
  console.log('Selection changes and cross-account retry blocked');
  who=12;await select(12);page=await reopen();await click('again');
  broken=false;await click('report');await click('start');await check('done');
  assert.equal((await progress()).savedCount,20);
  await click('support');
  const draft=await page.inputValue('#diagnostic');
  assert.doesNotMatch(draft,/SERVER_FORBIDDEN|dn\.kidsnote\.net/,'Old album failure in new report draft');
  assert.match(draft,/알림장/);await click('closeDraft');
  assert(!await page.isVisible('#tasks'));
  assert(await page.isVisible('#review'));
  assert.equal(await page.isVisible('#coffee'),!!(await page.locator('#coffeeDialog img[src]').count()));
  assert.equal(await page.locator('#invite').count(),0);
  await shot('done');
  await panelShot('done','done');
  await click('again');await page.waitForSelector('#retry:visible');
  const mark=files.length;
  await click('retry');await check('done');
  assert.deepEqual(files.slice(mark),['/5.jpg']);
  console.log('Separate task diagnostics, saved job recovery and dn.kidsnote.net passed');
  // Playwright rewrites download destinations to GUIDs. Observe the paths sent to Chrome.
  await sw.evaluate(()=>{
    const save=chrome.downloads.download.bind(chrome.downloads);
    self.requestedNames=[];
    chrome.downloads.download=opts=>{self.requestedNames.push(opts.filename);return save(opts)};
  });
  scenario='pages';await click('again');await click('album');await page.fill('#root','pages');await click('start');await check('done');
  const result=await progress();
  assert.equal(result.done,2);assert.equal(result.total,2);assert.equal(result.savedCount,5);
  assert.equal(requests.at(-1)[1],'page-2');
  const paths=await sw.evaluate(()=>self.requestedNames);
  assert.equal(paths.length,5);
  assert(paths.every(s=>s.startsWith('pages/2026-05-23-봄 소풍')));
  assert.equal(new Set(paths.map(s=>s.split('/')[1])).size,2);
  await click('again');await click('start');await check('done');
  assert.equal((await progress()).skipped,5);
  scenario='range';await click('again');await click('custom');await page.fill('#fromYm','2026-05');
  await page.fill('#toYm','2026-05');await page.fill('#root','range');await click('start');await check('done');
  assert.equal((await progress()).done,1);assert.equal((await progress()).savedCount,2);
  scenario='repeat';await click('again');await click('all');await page.fill('#root','loop');await click('start');await check('error');
  assert.equal((await progress()).detail,'LIST_REPEAT');
  await sw.evaluate(()=>chrome.storage.session.set({downloadRunning:true,stopPending:true}));
  page=await reopen();await check('error');
  assert.equal((await progress()).detail,'SESSION_ENDED');
  assert(await page.isVisible('#resume'));
  console.log('Overlapping pages, identical folder names, deduplication, month boundaries and loop detection passed');
}
module.exports={serve,run};
