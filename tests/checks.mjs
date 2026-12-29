import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {composeReport, mailDraft, serverOf, codeOf, groupFailures} from '../diagnostics.js';
import {restorePeriod, validatePeriod, yearRange} from '../period.js';
import {showResultLinks} from '../review.js';
const read = file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const manifest=JSON.parse(read('manifest.json'));
assert.deepEqual(manifest.permissions,['downloads','storage','tabs']);
assert.deepEqual(manifest.host_permissions,['https://www.kidsnote.com/*']);
assert(!read('popup.html').includes('id="log"'));
assert(!read('popup.js').includes('finalReport'));
assert(!read('popup.js').includes('fetch('));
for (const file of ['popup.html','popup.js','sw.js','diagnostics.js']) {
  assert.doesNotMatch(read(file), /했어요|않아요|있어요|없어요|됐어요|할게요|드릴게요|돼요/);
}
assert.doesNotMatch(read('popup.html')+read('popup.js'),/qr\.kakaopay\.com|kakaopay:\/\//i);
assert.doesNotMatch(read('popup.html'), /kakaopay-qr\.png/);
for(const [,id] of read('popup.js').matchAll(/\$\('(\w+)'\)/g))assert(read('popup.html').includes('id="'+id+'"'),id);
const secret='private-person@example.org';
const row={kind:'photos',stage:'transfer',reason:'DOWNLOAD_INTERRUPTED:NETWORK_TIMEOUT',server:serverOf('https://dn.kidsnote.net/file?email='+secret)};
const groups=groupFailures([row,row,{reason:secret,label:secret,kind:secret,server:secret}]);
assert.equal(groups[0].count,2);
assert.equal(groups[0].code,'NETWORK_TIMEOUT');
assert.equal(groups[0].server,'dn.kidsnote.net');
const draft=composeReport({version:manifest.version,os:'mac',browser:146,problem:secret,mode:'report',groups});
assert.match(draft,/사진 2개 · 파일 다운로드 · NETWORK_TIMEOUT\n요청 서버 dn\.kidsnote\.net/);
assert.match(draft,/실패 파일 3개/);
assert(!/private-person|example\.org|@|https:|file\?/.test(draft));
assert.equal(serverOf('https://edge-w2.kidsnote.net/abc'),'edge-w2.kidsnote.net');
assert.equal(serverOf('https://Images.Example.com:8443/abc?k=123#foo'),'images.example.com');
assert.equal(serverOf('https://name:pass@cdn.new.example.org/photo?signature=secret'),'cdn.new.example.org');
assert.equal(serverOf('https://cdn.example.org/secret'), 'cdn.example.org');
for(const invalid of ['file:///srv/public','http://192.168.1.4','https://[::1]/','https://127.1','https://localhost/', 'https://test.internal/','https://device.local/','data:text/plain,secret','https://foo.example.com\r\nBcc:secret','not a URL']){
  assert.equal(serverOf(invalid),'확인 불가',invalid);
}
const redirects=groupFailures(['a.example.org','b.example.org','a.example.org'].map(finalServer=>({...row,finalServer})));
assert.equal(redirects.length,2);
assert.equal(redirects[0].count,2);
const groupsMany=groupFailures(Array.from({length:25},(_,n)=>({...row,server:'cdn-'+n+'.example.org'})));
const full=composeReport({version:manifest.version,os:'mac',browser:146,groups:groupsMany});
assert.match(full,/cdn-24\.example\.org/);
const makeDraft=groups=>{
  const report={version:manifest.version,os:'win',browser:146,mode:'report',groups,
    run:{operation:'retry',savedCount:4,skipped:0}};
  const mail=mailDraft('fivepairs67@gmail.com',report);
  const url=new URL(mail.href);
  assert(mail.href.length<=1900);
  assert.equal(mail.full,composeReport(report));
  assert.equal(url.searchParams.get('body'),mail.body+'\n\n불편하셨던 점을 적어 주세요.\n');
  assert.doesNotMatch(mail.body,/private-person|token=|https:|%[0-9A-F]{2}|\uFFFD/);
  return mail;
};
const single=makeDraft([groups[0]]);
assert.equal(single.full,single.body);
const many=makeDraft(groupsMany);
assert.equal(many.omitted,0);
assert.equal(many.body.match(/NETWORK_TIMEOUT/g).length,1);
assert.equal(many.body.match(/cdn-\d+\.example\.org/g).length+many.omitted,25);
assert.match(many.body,/NETWORK_TIMEOUT/);
assert.match(many.full,/cdn-24\.example\.org/);
const repeated=makeDraft(groupFailures(Array.from({length:30},(_,i)=>({...row,attempts:i+1,finalServer:'final.example.org'}))));
assert.equal(repeated.omitted,0);
assert.match(repeated.body,/dn\.kidsnote\.net → final\.example\.org ×30/);
const longHost=prefix=>[prefix.repeat(63),'a'.repeat(63),'b'.repeat(63),'c'.repeat(61)].join('.');
const worst=makeDraft(groupFailures(Array.from({length:10},(_,i)=>({...row,server:longHost('q'),finalServer:longHost(String.fromCharCode(97+i))}))));
assert(worst.body.includes(longHost('q')+' → '+longHost('a')));
assert(worst.omitted>0);
assert(worst.body.includes('외 '+worst.omitted+'개 생략'));
for(let n=1;n<=40;n++){
  const sample=makeDraft(groupFailures(Array.from({length:n},(_,i)=>({...row,server:'cdn-'+i+'.example.org',finalServer:'edge-'+i+'.example.org'}))));
  assert.equal((sample.body.match(/cdn-\d+\.example\.org/g)||[]).length,n-sample.omitted);
  assert.equal((sample.body.match(/edge-\d+\.example\.org/g)||[]).length,n-sample.omitted);
}
const unsafe=makeDraft(Array.from({length:30},()=>({kind:secret,stage:secret,server:secret,finalServer:secret,code:secret,count:1})));
assert.doesNotMatch(unsafe.full+unsafe.body,/private-person/);
const legacy=composeReport({version:manifest.version,groups:[{kind:'files',stage:secret,server:'https://private.example.com/p?token=x',finalServer:'secret@private.example.com',code:secret},{server:'*.kidsnote.net'}]});
assert.doesNotMatch(legacy,/private|@|token|\*/);
assert.match(legacy,/확인 불가/);
assert.equal(codeOf('DOWNLOAD_INTERRUPTED:FILE_NO_SPACE'),'FILE_NO_SPACE');
assert.equal(codeOf('HTTP_403'),'HTTP_403');
assert.equal(codeOf('HTTP_403 '+secret),'UNKNOWN');
assert.equal(codeOf('CHILD_SELECTION_REQUIRED: '+secret),'CHILD_SELECTION_REQUIRED');
assert.equal(restorePeriod(), 'year');
assert.equal(restorePeriod({mode:'report'}), 'year');
for (const period of ['year','custom','all']) assert.equal(restorePeriod({period}),period);
assert.equal(restorePeriod({filters:{fromYm:'2024-07'}}),'custom');
assert.equal(restorePeriod({filters:{toYm:'2025-12'}}),'custom');
assert.deepEqual(yearRange(new Date(2026,0,31)),{fromYm:'2025-02',toYm:'2026-01'});
assert.deepEqual(yearRange(new Date(2026,11,1)),{fromYm:'2026-01',toYm:'2026-12'});
assert.throws(()=>validatePeriod({fromYm:'2026-12',toYm:'2026-11'}));
assert.throws(()=>validatePeriod({fromYm:'2026-00'}));
validatePeriod({fromYm:'2026-01',toYm:'2026-12'});
const success={phase:'done',savedCount:1,failures:0};
assert.equal(showResultLinks(success),true);
for(const old of ['review','coffee','none'])assert(showResultLinks({...success,panelOffer:old}));
for(const phase of ['running','partial','error','stopped','pending']){
  assert.equal(showResultLinks({...success,phase}),false);
}
assert(!showResultLinks({...success,failures:1}));
assert(showResultLinks({...success,savedCount:0,skipped:4}));
assert(showResultLinks({...success,savedCount:0,skipped:0}));
assert(!showResultLinks(undefined));
assert.doesNotMatch(read('popup.html'),/사용해 보니|다시 보지 않기|id="invite"/);
for(const name of ['popup.js','content/status.js','sw.js','review.js']){
  assert.doesNotMatch(read(name),/reviewChoice|coffeeShown|panelOffer|nextInvite/);
}
console.log('Permission, popup, diagnostics, redaction, period and completion link checks passed.');
