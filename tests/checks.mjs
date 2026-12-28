import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {composeReport, mailDraft, serverOf, codeOf, groupFailures} from '../diagnostics.js';
import {validatePeriod} from '../period.js';
import {reviewState,nextInvite} from '../review.js';
const read = file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const manifest=JSON.parse(read('manifest.json'));
assert.deepEqual(manifest.permissions,['downloads','storage','tabs']);
assert.deepEqual(manifest.host_permissions,['https://www.kidsnote.com/*']);
assert(!read('popup.html').includes('id="log"'));
assert(!read('popup.js').includes('finalReport'));
assert(!read('popup.js').includes('fetch('));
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
assert.throws(()=>validatePeriod({fromYm:'2026-12',toYm:'2026-11'}));
assert.throws(()=>validatePeriod({fromYm:'2026-00'}));
validatePeriod({fromYm:'2026-01',toYm:'2026-12'});
const week=604800000, start=1700000000000;
const success=completedAt=>({phase:'done',savedCount:1,failures:0,completedAt});
const idle=reviewState(undefined,start);
for(const phase of ['running','stopped','partial','pending','error']){
  assert.equal(nextInvite(idle,{...success(start),phase},start),null);
}
for(const changes of [{savedCount:0,skipped:3},{savedCount:0},{failures:1},{completedAt:undefined}]){
  assert.equal(nextInvite(idle,{...success(start),...changes},start),null);
}
for(const old of ['never','opened']){
  assert.equal(nextInvite(reviewState(old,start),success(start+week*10),start+week*10),null);
}
const first=nextInvite(idle,success(start),start);
assert.deepEqual(first,{count:1,nextAt:start+week});
for(const old of ['shown','closed'])assert.deepEqual(reviewState(old,start),first);
assert.equal(nextInvite(first,success(start+week-1),start+week-1),null);
assert.equal(nextInvite(first,success(start+week-1),start+week*2),null);
const second=nextInvite(first,success(start+week),start+week);
assert.deepEqual(second,{count:2,nextAt:start+week*2});
const third=nextInvite(second,success(start+week*3),start+week*3);
assert.deepEqual(third,{count:3,nextAt:start+week*4});
assert.equal(nextInvite(third,success(start+week*5),start+week*5),null);
console.log('Permission, popup, diagnostics, redaction, period and review schedule checks passed.');
