import { explain, kindName, mailDraft, supportAddress } from './diagnostics.js';
import { restorePeriod, validatePeriod, yearRange } from './period.js';
import { showResultLinks } from './review.js';

const $ = id => document.getElementById(id);
const modeName = mode => mode === 'album' ? '앨범' : '알림장';
const session = chrome.storage.session;
let mode = 'album';
let period = restorePeriod();
let customRoot = false;
let tab;
let revision = 0;
let source;
let candidates = [];
let preview;
let jobs = [];
let state = {};
let busy = false;
let running = false;
let showResult = false;

const version = chrome.runtime.getManifest().version;
// The public build intentionally omits the optional personal payment image.
const coffeeAvailable = Boolean(document.querySelector('#coffeeDialog img[src]'));
const address = supportAddress;
$('version').textContent = 'v' + version;
$('address').textContent = address;
let platform = '';
let ready = false;

function reportData() {
  const p = showResult ? state.progress : null;
  const job = p && !p.id ? null : selectedJob();
  const current = p && (!job || job.id === p.id);
  return {
    version, os: platform, browser: Number(navigator.userAgent.match(/Chrome\/(\d+)/)?.[1]),
    mode: job?.mode || p?.mode || mode,
    problem: current ? (p.phase === 'error' ? p.detail : null) : job?.diagnostic?.problem,
    stage: current ? p.stage : job?.diagnostic?.stage,
    run: current ? p : job?.diagnostic, groups: job?.groups
  };
}

let draft;
function showPreview(full) {
  $('diagnostic').value = full ? draft.full : draft.body;
  $('diagnostic').scrollTop = 0;
  $('togglePreview').textContent = full ? '메일 요약 보기' : '전체 정보 보기';
  $('togglePreview').setAttribute('aria-pressed', String(full));
  $('mailHint').textContent = draft.body === draft.full
    ? ''
    : full ? '메일에는 요약만 들어갑니다.'
    : draft.omitted ? '메일에서 항목 ' + draft.omitted + '개를 생략했습니다. 전체 내용은 복사할 수 있습니다.'
    : '메일에는 요약만 들어갑니다. 전체 내용은 복사할 수 있습니다.';
}

function openDraft() {
  draft = mailDraft(address, reportData());
  $('mail').href = draft.href;
  $('togglePreview').hidden = draft.body === draft.full;
  $('copyDraft').textContent = draft.body === draft.full ? '내용 복사' : '전체 내용 복사';
  showPreview(false);
  $('draft').showModal();
}

async function copyReport() {
  try {
    await navigator.clipboard.writeText(draft.full);
    $('mailHint').textContent = draft.body !== draft.full
      ? '전체 내용을 복사했습니다.' : '신고 내용을 복사했습니다.';
  } catch {
    showPreview(true);
    $('diagnostic').select();
    $('mailHint').textContent = '선택한 내용을 Ctrl+C 또는 ⌘C로 복사해 주세요.';
  }
}

$('support').onclick = openDraft;
$('coffee').onclick = () => $('coffeeDialog').showModal();
$('closeCoffee').onclick = () => $('coffeeDialog').close();
$('togglePreview').onclick = () => showPreview($('togglePreview').getAttribute('aria-pressed') !== 'true');
$('copyAddress').onclick = async () => {
  try {
    await navigator.clipboard.writeText(address);
    $('mailHint').textContent = '받는 사람 주소를 복사했습니다.';
  } catch {
    window.getSelection().selectAllChildren($('address'));
    $('mailHint').textContent = '선택한 주소를 복사하세요.';
  }
};
$('copyDraft').onclick = copyReport;
$('closeDraft').onclick = () => $('draft').close();
$('folder').onclick = async () => {
  try {
    // Chrome reveals the actual file, including renamed or alternate destinations.
    await chrome.downloads.show(state.progress.lastId);
  } catch {
    notify('폴더를 열 수 없습니다. Chrome 다운로드 기록에서 파일을 확인하세요.');
  }
};

function notify(message = '') {
  $('notice').hidden = !message;
  $('notice').textContent = message;
}

function connect(text, label, variant = '') {
  $('connection').textContent = text;
  $('connection').className = variant;
  $('person').textContent = label;
}

async function send(message) {
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) throw new Error(response?.error || '연결을 확인하세요.');
  return response;
}

function filters() {
  if (period === 'year') return yearRange();
  if (period === 'custom') return { fromYm: $('fromYm').value, toYm: $('toYm').value };
  return { fromYm: '', toYm: '' };
}

function rangeLabel({ fromYm, toYm }) {
  if (!fromYm && !toYm) return '전체 기간';
  return (fromYm || '처음') + ' ~ ' + (toYm || '현재');
}

function remember() {
  const downloadForm = {
    mode, period, root: $('root').value.trim(), customRoot, filters: filters(),
    from: $('fromYm').value, to: $('toYm').value
  };
  return chrome.storage.local.set({ downloadForm });
}

function choose(group, id) {
  for (const button of $(group).children) button.setAttribute('aria-pressed', String(button.id === id));
}

function renderSettings() {
  choose('modes', mode);
  choose('ranges', period);
  $('months').hidden = period !== 'custom';
  $('rangeHint').hidden = period === 'custom';
  $('rangeHint').textContent = period === 'year' ? rangeLabel(yearRange()) + ' · 이번 달 포함'
    : period === 'all' ? '게시물이 많으면 다운로드에 시간이 걸릴 수 있습니다.' : '';
  if (!customRoot) $('root').value = 'Kidsnote_' + mode;
}

function listMode(t) {
  return t?.url?.match(/^https:\/\/www\.kidsnote\.com\/service\/(album|report)(?:[/?#]|$)/)?.[1];
}

function priority(t) {
  const list = listMode(t);
  return (t.id === source?.id ? 16 : 0) + (t.windowId === source?.windowId ? 4 : 0)
    + (list ? 2 : 0) + (list === mode ? 1 : 0);
}

async function previewSelection(token) {
  let failure;
  for (const candidate of [...candidates].sort((a,b) => priority(b)-priority(a) || (b.lastAccessed || 0)-(a.lastAccessed || 0))) {
    try {
      const response = await send({ kind:'PREVIEW_SELECTION', tabId:candidate.id, mode:listMode(candidate) || 'site' });
      if (token !== revision || running) return;
      tab = candidate;
      preview = response;
      connect('연결됨', response.label || '키즈노트에서 선택한 자녀', 'online');
      render();
      return;
    } catch (error) {
      failure ??= {error, candidate};
    }
    if (token !== revision || running) return;
  }
  tab = failure?.candidate;
  const login = /HTTP_40[13]|INVALID_JSON_RESPONSE/.test(failure?.error.message || '');
  const prompt = login ? '키즈노트 로그인이 필요합니다.' : failure ? explain(failure.error)
    : showResult ? '마지막 다운로드 결과' : '키즈노트에서 자녀를 선택해 주세요.';
  connect('연결 필요', prompt, 'offline');
  render();
}

function selectedJob() {
  // Results and reports belong to one run. Keep older tasks on the setup screen.
  const id = showResult ? state.progress?.id : $('job').value;
  return jobs.find(job => job.id === id);
}

function renderTasks() {
  const job = selectedJob();
  $('tasks').hidden = !job || running;
  if (!job || running) return;
  $('taskTitle').textContent = job.count ? '미저장 파일' : '중단한 작업';
  $('job').hidden = showResult;
  $('taskTitle').hidden = $('job').hidden && !!job.count;
  $('problem').hidden = !job.count;
  const parts = new Map();
  for (const group of job.groups) parts.set(group.kind, (parts.get(group.kind) || 0) + group.count);
  const counts = [...parts].map(([kind, n]) => kindName(kind) + ' ' + n + '개').join(' · ');
  const reason = job.groups[0]?.code;
  $('problem').textContent = job.count ? counts + ' 미저장\n' + explain(reason) : '';
  $('resume').hidden = job.scanned;
  $('retry').hidden = !job.count;
  $('retry').textContent = `실패한 ${job.count}개만 재시도`;
  $('resume').className = job.count ? '' : 'primary';
  $('job').title = $('job').selectedOptions[0]?.text || '';
}

function updateJobs(items) {
  const selected = $('job').value;
  jobs = items;
  $('job').replaceChildren();
  for (const job of jobs) {
    const date = new Date(job.updated);
    const day = date.toLocaleDateString('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit' });
    const when = date.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
    const label = `${day} ${when} · ${modeName(job.mode)} · 실패 ${job.count}개 · ${rangeLabel(job.filters)} · ${job.root}`;
    $('job').add(new Option(label, job.id));
  }
  const current = jobs.find(job => job.id === state.progress?.id);
  if (current) $('job').value = current.id;
  else if (jobs.some(job => job.id === selected)) $('job').value = selected;
  renderTasks();
}

function renderResult() {
  const p = state.progress;
  const phase = running ? 'running' : p?.phase || 'stopped';
  const labels = { running: '다운로드 중', error: '다운로드 미완료', done: '다운로드 완료',
    stopped: '다운로드 중단', partial: '일부 파일 저장 실패', pending: '이어받기 필요' };
  $('result').dataset.phase = phase;
  let title = p ? modeName(p.mode) + ' ' + labels[phase] : labels[phase];
  if (p?.unit === '파일' && phase === 'done') title = '재시도 완료';
  if (p?.unit === '파일' && running) title = '다시 다운로드 중';
  if (running && !p) title = '다운로드 준비 중';
  if (phase === 'done' && !p.savedCount && !p.skipped) title = p.done ? '저장할 파일이 없습니다' : '선택한 기간에 게시물이 없습니다';
  $('phase').textContent = running && state.stopPending ? '현재 작업이 끝나면 중지합니다' : title;
  $('stop').hidden = !running;
  $('stop').disabled = busy || Boolean(state.stopPending);
  $('bar').hidden = !running;
  const percent = running && p?.total && (p.total > 1 || p.done) ? Math.min(99, Math.floor(100 * p.done / p.total)) : null;
  if (percent == null) $('bar').removeAttribute('value');
  else $('bar').value = percent;
  $('percent').textContent = $('bar').hidden || percent == null ? '' : percent + '%';
  for (const id of ['photos', 'videos', 'files', 'text']) {
    $(id).textContent = (p?.saved?.[id] || 0).toLocaleString('ko-KR');
  }
  const saved = Object.values(p?.saved || {}).reduce((sum,n) => sum+n,0);
  const counted = p?.unit ? p.unit + ' ' + p.done.toLocaleString('ko-KR') + '개 처리' : '';
  let detail = '';
  if (running) detail = p?.detail || '로그인 정보와 자녀 확인 중';
  if (phase === 'done') {
    detail = saved ? '파일 ' + saved.toLocaleString('ko-KR') + '개 저장'
      : p.skipped ? '모두 저장된 파일입니다.' : p.done ? '본문과 첨부파일이 없는 게시물입니다.' : '다른 기간을 선택해 보세요.';
  }
  if (phase === 'error') detail = explain(p.detail);
  if (phase === 'partial') detail = p.missing ? '목록에서 파일 ' + p.missing + '개를 찾지 못했습니다.'
    : '다시 시도하면 저장하지 못한 파일만 받습니다.';
  if (phase === 'pending') detail = '남은 게시물은 ‘이어받기’를 눌러 저장하세요.';
  if (phase === 'stopped') detail = selectedJob() ? '‘이어받기’를 누르면 중단한 곳부터 시작합니다.' : '다운로드를 중지했습니다.';
  $('detail').textContent = detail;
  $('counted').textContent = [phase === 'done' && p?.unit === '파일' ? '' : counted, running && p ? '파일 ' + saved.toLocaleString('ko-KR') + '개 저장' : ''].filter(Boolean).join(' · ');
  $('summary').textContent = [p?.skipped ? '기존 파일 ' + p.skipped + '개 건너뜀' : '',
    p?.failures ? '미저장 ' + p.failures + '개' : ''].filter(Boolean).join(' · ');
  $('summary').hidden = !$('summary').textContent || phase === 'partial';
  $('background').hidden = !running;
  $('finished').hidden = running || !showResult;
  const hasResult = showResult && !running && !!p && p.phase !== 'running';
  const completed = hasResult && showResultLinks(p);
  $('feedback').hidden = !hasResult;
  $('review').hidden = !completed;
  $('coffee').hidden = !completed || !coffeeAvailable;
  if (!completed && $('coffeeDialog').open) $('coffeeDialog').close();
  if (!hasResult && $('draft').open) $('draft').close();
  $('folder').hidden = !Number.isInteger(p?.lastId);
  document.querySelector('.stats').hidden = !!p && !p.saved;
  $('again').className = !selectedJob() && $('folder').hidden ? 'primary' : '';
}

function render() {
  $('setup').hidden = running || showResult;
  $('result').hidden = !$('setup').hidden;
  const disconnected = !preview;
  $('openKidsnote').hidden = running || !disconnected || !ready;
  $('connection').hidden = !$('openKidsnote').hidden;
  $('openKidsnote').disabled = busy;

  for (const field of document.querySelectorAll('#setup button, #setup input, #tasks button, select, #again')) {
    field.disabled = busy || running;
  }
  for (const id of ['start', 'resume', 'retry']) {
    $(id).disabled = busy || running || disconnected;
  }
  if (running) connect('진행 중', state.activeSelection || '다운로드 대상 확인 중', 'online');
  renderTasks();
  renderResult();
}

async function refresh() {
  const result = await send({ kind: 'GET_JOBS' });
  running = result.running;
  state = await session.get(['downloadRunning', 'progress', 'activeSelection', 'stopPending']);
  updateJobs(result.jobs);
  render();
}

async function openKidsnote(target) {
  try {
    await remember();
    await send({kind:'OPEN_KIDSNOTE', windowId:source?.windowId, mode:target,
      existingId:tab?.id !== source?.id ? tab?.id : undefined});
    window.close();
  } catch {
    notify('키즈노트 탭을 열 수 없습니다. Chrome에서 키즈노트를 직접 열어 주세요.');
  }
}

async function request(kind) {
  notify();
  busy = true;
  render();
  try {
    if (kind === 'STOP_DOWNLOAD') {
      await send({ kind });
      return;
    }
    const saved = kind === 'RESUME_DOWNLOAD' || kind === 'RETRY_FAILED';
    if (!preview || !tab) return;
    if (!saved) {
      if (period === 'custom' && (!$('fromYm').validity.valid || !$('toYm').validity.valid)) {
        throw new Error('올바른 시작 월과 종료 월을 선택하세요.');
      }
      validatePeriod(filters());
      if (!$('root').value.trim()) {
        customRoot = false;
        renderSettings();
      }
      await remember();
    }
    const options = saved ? { jobId: selectedJob().id } : { root: $('root').value.trim(), filters: filters() };
    await send({ kind, tabId:tab.id, selection:preview.selection,
      background:tab.id !== source?.id, sourceWindow:source?.windowId,
      sourceMode:listMode(tab) || 'site', mode:saved ? selectedJob().mode : mode, ...options });
    // Close only a toolbar popup. The download continues in the worker.
    if (!await chrome.tabs.getCurrent()) {
      window.close();
      return;
    }
    showResult = true;
    await refresh();
  } catch (error) {
    const input = ['올바른 시작 월과 종료 월을 선택하세요.', '연월을 YYYY-MM 형식으로 입력하세요. 월은 01~12만 가능합니다.', '시작 월이 종료 월보다 늦습니다.'];
    if (/No tab|OPEN_KIDSNOTE/.test(error.message)) {
      await syncSite();
      notify('연결한 탭이 바뀌었습니다. 다운로드 대상을 다시 확인해 주세요.');
    } else {
      notify(input.includes(error.message) ? error.message : explain(error));
    }
  } finally {
    busy = false;
    render();
  }
}

for (const group of ['modes', 'ranges']) {
  for (const button of $(group).children) {
    button.onclick = () => {
      if (group === 'modes') mode = button.id;
      else period = button.id;
      notify();
      renderSettings();
      void remember();
    };
  }
}
for (const id of ['root', 'fromYm', 'toYm']) {
  $(id).oninput = () => {
    if (id === 'root') customRoot = Boolean($('root').value.trim());
    notify();
    void remember();
  };
}
$('openKidsnote').onclick = () => openKidsnote(showResult ? state.progress?.mode || mode : mode);
$('start').onclick = () => request(mode === 'album' ? 'START_DOWNLOAD_ALBUM' : 'START_DOWNLOAD_REPORT');
$('resume').onclick = () => request('RESUME_DOWNLOAD');
$('retry').onclick = () => request('RETRY_FAILED');
$('stop').onclick = () => request('STOP_DOWNLOAD');
$('job').onchange = render;
$('again').onclick = async () => {
  if (busy || running) return;
  busy = true;
  notify();
  render();
  try {
    await send({kind:'RESET_RESULT'});
    showResult = false;
    state.progress = null;
    renderSettings();
    if (!preview) await syncSite();
  } catch {
    notify('이전 결과를 닫지 못했습니다. 팝업을 다시 열어 주세요.');
  } finally {
    busy = false;
    render();
  }
};

async function updateTab(token) {
  const [active, sites] = await Promise.all([
    chrome.tabs.query({active:true, currentWindow:true}),
    chrome.tabs.query({url:'https://www.kidsnote.com/*'})
  ]);
  if (token !== revision) return;
  source = active[0];
  tab = preview = null;
  candidates = sites.filter(t => !t.discarded && t.incognito === source?.incognito &&
    t.url?.startsWith('https://www.kidsnote.com/') && (!t.pendingUrl || t.pendingUrl === t.url));
}

async function syncSite() {
  const token = ++revision;
  await updateTab(token);
  if (token !== revision) return;
  render();
  if (!running) await previewSelection(token);
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'session') return;
  for (const [key, change] of Object.entries(changes)) state[key] = change.newValue;
  if (changes.progress && !state.progress && !state.downloadRunning) showResult = false;
  if (changes.downloadRunning) {
    running = Boolean(state.downloadRunning);
    showResult = true;
    if (!running) {
      connect('확인 중', '자녀와 기관 확인 중');
      refresh().then(syncSite).catch(error => notify(explain(error)));
    }
  }
  render();
});

async function init() {
  busy = true;
  try {
    await updateTab(++revision);
    const { downloadForm: form } = await chrome.storage.local.get('downloadForm');
    platform = (await chrome.runtime.getPlatformInfo()).os;
    mode = listMode(source) || form?.mode || listMode(candidates[0]) || 'album';
    period = restorePeriod(form);
    customRoot = Boolean(form?.customRoot && form.root);
    $('root').value = form?.root || '';
    $('fromYm').value = form?.from ?? form?.filters?.fromYm ?? '';
    $('toYm').value = form?.to ?? form?.filters?.toYm ?? '';
    renderSettings();
    await refresh();
    showResult = running || Boolean(state.progress);
    if (!running) await previewSelection(revision);
  } finally {
    ready = true;
    busy = false;
    render();
  }
}
init().catch(error => notify(explain(error)));
