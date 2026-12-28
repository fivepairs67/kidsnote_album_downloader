import { explain, kindName, composeReport, mailDraft } from './diagnostics.js';
import { validatePeriod } from './period.js';
import { reviewState, nextInvite } from './review.js';

const $ = id => document.getElementById(id);
const modeName = mode => mode === 'album' ? '앨범' : '알림장';
const session = chrome.storage.session;
let mode = 'album';
let period = 'all';
let customRoot = false;
let tab;
let pageMode;
let preview;
let jobs = [];
let state = {};
let busy = false;
let running = false;
let showResult = false;

const version = chrome.runtime.getManifest().version;
// The public build intentionally omits the optional personal payment image.
const coffeeAvailable = Boolean(document.querySelector('#coffeeDialog img[src]'));
const address = 'fivepairs67@gmail.com';
$('version').textContent = 'v' + version;
$('address').textContent = address;
let platform = '';
let reviewChoice;
let inviting = false;
let invitedCompletion;
let ready = false;

function dismissInvite(choice) {
  inviting = false;
  $('invite').hidden = $('never').hidden = true;
  // Closing the prompt keeps the cooldown recorded when it was shown.
  if (choice === 'opened' || choice === 'never') {
    reviewChoice = choice;
    void chrome.storage.local.set({ reviewChoice });
  }
}

function renderFeedback(p) {
  const job = selectedJob();
  const visible = !running && (showResult || Boolean(job));
  $('feedback').hidden = !visible;
  const saved = !running && showResult && p?.phase === 'done' && p.savedCount > 0 && !p.failures;
  if (!saved && $('coffeeDialog').open) $('coffeeDialog').close();
  if (!visible) {
    inviting = false;
    $('copyStatus').textContent = '';
    return;
  }
  // Keep the standard link independent of the optional invitation.
  const next = ready && showResult && !inviting && nextInvite(reviewChoice, p, Date.now());
  if (next) {
    inviting = true;
    invitedCompletion = p.completedAt;
    reviewChoice = next;
    void chrome.storage.local.set({ reviewChoice });
  }
  $('invite').hidden = $('never').hidden = !inviting;
  // No second request when the reader dismisses a review invitation.
  $('coffee').hidden = !coffeeAvailable || !ready || !saved || inviting || invitedCompletion === p.completedAt;
  $('copy').hidden = !(job?.count || job?.diagnostic?.problem || p?.phase === 'error');
}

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
    ? '메일 앱이 열리지 않으면 내용을 복사해 보내세요.'
    : full ? '전체 정보입니다. 메일에는 요약이 자동 입력돼요.'
    : draft.omitted ? '메일 요약에서 ' + draft.omitted + '개가 생략됐어요. 전체 정보도 복사할 수 있어요.'
    : '메일에 요약이 자동 입력돼요. 전체 정보도 복사할 수 있어요.';
}

function openDraft() {
  draft = mailDraft(address, reportData());
  $('mail').href = draft.href;
  $('togglePreview').hidden = draft.body === draft.full;
  $('copyDraft').textContent = draft.body === draft.full ? '내용 복사' : '전체 내용 복사';
  showPreview(false);
  $('draft').showModal();
}

async function copyReport(inDialog) {
  try {
    await navigator.clipboard.writeText(inDialog ? draft.full : composeReport(reportData()));
    $(inDialog ? 'mailHint' : 'copyStatus').textContent = inDialog && draft.body !== draft.full
      ? '전체 내용을 복사했어요. 필요하면 메일에 붙여 넣으세요.' : '신고 내용을 복사했어요.';
  } catch {
    if (!inDialog) openDraft();
    showPreview(true);
    $('diagnostic').select();
    $('mailHint').textContent = '선택한 내용을 Ctrl+C 또는 ⌘C로 복사해 주세요.';
  }
}

$('support').onclick = openDraft;
$('coffee').onclick = () => $('coffeeDialog').showModal();
$('closeCoffee').onclick = () => $('coffeeDialog').close();
$('togglePreview').onclick = () => showPreview($('togglePreview').getAttribute('aria-pressed') !== 'true');
$('copy').onclick = () => copyReport(false);
$('copyDraft').onclick = () => copyReport(true);
$('closeDraft').onclick = () => $('draft').close();
$('review').onclick = () => dismissInvite('opened');
$('closeInvite').onclick = () => dismissInvite('closed');
$('never').onclick = () => dismissInvite('never');
$('folder').onclick = async () => {
  try {
    // Chrome reveals the actual file, including renamed or alternate destinations.
    await chrome.downloads.show(state.progress.lastId);
  } catch {
    notify('저장 위치를 열지 못했어요. Chrome 다운로드 기록에서 확인해 주세요.');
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

function yearRange() {
  const now = new Date();
  const ym = date => date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
  return { fromYm: ym(new Date(now.getFullYear(), now.getMonth() - 11, 1)), toYm: ym(now) };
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
  $('rangeHint').hidden = period !== 'year';
  $('rangeHint').textContent = rangeLabel(yearRange()) + ' · 이번 달 포함';
  if (!customRoot) $('root').value = 'Kidsnote_' + mode;
  $('startText').textContent = onKidsnote() ? '다운로드 시작' : '키즈노트 열기';
}

function onKidsnote() {
  return tab?.url?.startsWith('https://www.kidsnote.com/');
}

async function previewSelection() {
  preview = null;
  if (!onKidsnote()) {
    connect('연결 필요', '키즈노트에서 자녀를 선택해 주세요.', 'offline');
    return;
  }
  if (!pageMode) {
    connect('연결 대기', '시작할 때 선택한 자녀를 확인합니다.');
    return;
  }
  try {
    const response = await send({ kind: 'PREVIEW_SELECTION', tabId: tab.id, mode: pageMode });
    preview = response;
    if (!running) connect('연결됨', response.label || '키즈노트에서 선택한 자녀', 'online');
  } catch (error) {
    if (!running) connect('확인 필요', showResult ? '키즈노트 연결을 확인해 주세요.' : explain(error), 'offline');
  }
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
  $('taskTitle').textContent = job.count ? '미저장 파일' : '이어서 받을 작업';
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
  if (p?.unit === '파일' && phase === 'done') title = '실패 파일 재시도 완료';
  if (p?.unit === '파일' && running) title = '실패 파일 재시도 중';
  if (running && !p) title = '다운로드 준비 중';
  if (phase === 'done' && !p.done && !p.skipped) title = '해당 기간에 게시물이 없어요';
  $('phase').textContent = running && state.stopPending ? '현재 작업을 마치고 중지할게요' : title;
  $('stop').hidden = !running;
  $('stop').disabled = busy || Boolean(state.stopPending);
  $('bar').hidden = !running && phase !== 'done';
  const percent = phase === 'done' ? 100 : p?.total && (p.total > 1 || p.done) ? Math.min(99, Math.floor(100 * p.done / p.total)) : null;
  if (percent == null) $('bar').removeAttribute('value');
  else $('bar').value = percent;
  $('percent').textContent = $('bar').hidden || percent == null ? '' : percent + '%';
  for (const id of ['photos', 'videos', 'files', 'text']) {
    $(id).textContent = (p?.saved?.[id] || 0).toLocaleString('ko-KR');
  }
  const saved = Object.values(p?.saved || {}).reduce((sum,n) => sum+n,0);
  const counted = p?.unit ? p.unit + ' ' + p.done.toLocaleString('ko-KR') + '개 처리' : '';
  let detail = '';
  if (running) detail = p?.detail || '로그인과 선택한 자녀를 확인하고 있어요.';
  if (phase === 'done') {
    detail = saved ? '파일 ' + saved.toLocaleString('ko-KR') + '개를 저장했어요.'
      : p.skipped ? '이미 저장된 파일이에요.' : '다운로드 기간을 다시 확인해 주세요.';
  }
  if (phase === 'error') detail = explain(p.detail);
  if (phase === 'partial') detail = p.missing ? '목록에서 찾지 못한 파일이 ' + p.missing + '개 있어요.'
    : '이미 저장한 파일은 다시 받지 않아요.';
  if (phase === 'pending') detail = '실패 파일을 처리했어요. 남은 게시물은 이어받기로 저장하세요.';
  if (phase === 'stopped') detail = selectedJob() ? '아래에서 남은 파일을 이어받을 수 있어요.' : '다운로드를 중지했어요.';
  $('detail').textContent = detail;
  $('counted').textContent = [phase === 'done' && p?.unit === '파일' ? '' : counted, running && p ? '파일 ' + saved.toLocaleString('ko-KR') + '개 저장' : ''].filter(Boolean).join(' · ');
  $('summary').textContent = [p?.skipped ? '기존 파일 ' + p.skipped + '개 건너뜀' : '',
    p?.failures ? '미저장 ' + p.failures + '개' : ''].filter(Boolean).join(' · ');
  $('summary').hidden = !$('summary').textContent || phase === 'partial';
  $('background').hidden = !running;
  $('finished').hidden = running || !showResult;
  $('folder').hidden = !Number.isInteger(p?.lastId);
  document.querySelector('.stats').hidden = !!p && !p.saved;
  $('again').className = !selectedJob() && $('folder').hidden ? 'primary' : '';
  renderFeedback(p);
}

function render() {
  $('setup').hidden = running || showResult;
  $('result').hidden = !$('setup').hidden;

  for (const field of document.querySelectorAll('#setup button, #setup input, #tasks button, select, #again')) {
    field.disabled = busy || running;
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
    const target = saved ? selectedJob().mode : mode;
    if (!onKidsnote()) {
      await chrome.tabs.create({ url: 'https://www.kidsnote.com/service/' + target });
      return;
    }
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
    await send({ kind, tabId: tab.id, selection: preview?.selection, ...options });
    showResult = true;
    await refresh();
  } catch (error) {
    const input = ['올바른 시작 월과 종료 월을 선택하세요.', '연월을 YYYY-MM 형식으로 입력하세요. 월은 01~12만 가능합니다.', '시작 월이 종료 월보다 늦습니다.'];
    notify(input.includes(error.message) ? error.message : explain(error));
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
$('start').onclick = () => request(mode === 'album' ? 'START_DOWNLOAD_ALBUM' : 'START_DOWNLOAD_REPORT');
$('resume').onclick = () => request('RESUME_DOWNLOAD');
$('retry').onclick = () => request('RETRY_FAILED');
$('stop').onclick = () => request('STOP_DOWNLOAD');
$('job').onchange = () => { $('copyStatus').textContent = ''; render(); };
$('again').onclick = () => {
  showResult = false;
  inviting = false;
  void session.remove('progress');
  void chrome.action.setBadgeText({text: ''});
  void chrome.action.setTitle({title: 'Kidsnote Downloader'});
  notify();
  renderSettings();
  render();
};

async function updateTab() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  pageMode = onKidsnote() ? new URL(tab.url).pathname.match(/^\/service\/(album|report)/)?.[1] : null;
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'session') return;
  for (const [key, change] of Object.entries(changes)) state[key] = change.newValue;
  if (changes.downloadRunning) {
    running = Boolean(state.downloadRunning);
    showResult = true;
    if (!running) {
      connect('확인 중', '자녀와 기관 확인 중');
      refresh().then(updateTab).then(previewSelection).catch(error => notify(explain(error)));
    }
  }
  render();
});

async function init() {
  busy = true;
  try {
    await updateTab();
    const { downloadForm: form, reviewChoice: preference } = await chrome.storage.local.get(['downloadForm','reviewChoice']);
    reviewChoice = reviewState(preference, Date.now());
    if (preference === 'shown' || preference === 'closed') {
      await chrome.storage.local.set({ reviewChoice });
    }
    platform = (await chrome.runtime.getPlatformInfo()).os;
    mode = pageMode || form?.mode || 'album';
    period = form?.period || (form?.filters?.fromYm || form?.filters?.toYm ? 'custom' : 'all');
    customRoot = Boolean(form?.customRoot && form.root);
    $('root').value = form?.root || '';
    $('fromYm').value = form?.from ?? form?.filters?.fromYm ?? '';
    $('toYm').value = form?.to ?? form?.filters?.toYm ?? '';
    renderSettings();
    await refresh();
    showResult = running || Boolean(state.progress);
    ready = true;
    if (!running) await previewSelection();
  } finally {
    busy = false;
    render();
  }
}
init().catch(error => notify(explain(error)));
