import { explain, codeOf, groupFailures, serverOf, isDnsHost, kindName, mailDraft, supportAddress } from './diagnostics.js';
import { showResultLinks } from './review.js';
// MV3 service worker
import { read, write, remove, list, fingerprint } from './ledger.js';
import { validatePeriod } from './period.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let stopRequested = false;
let downloadRunning = false;

function sanitizeSegment(s, maxLen = 80) {
  // Make a filesystem-safe segment across platforms (esp. Windows downloads).
  let out = String(s || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Windows disallows trailing dot/space
  out = out.replace(/[\.\s]+$/g, '');
  if (!out) out = 'untitled';
  out = out.slice(0, maxLen).replace(/[.\s]+$/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(out)) return '_' + out;
  return out || 'untitled';
}


async function badge(phase) {
  const [text, color, message] = ({
    running: ['↓', '#5141ce', '다운로드 중'], done: ['✓', '#067455', '다운로드 완료'],
    stopped: ['Ⅱ', '#975005', '다운로드 중단'], pending: ['Ⅱ', '#975005', '이어받기 필요'],
    partial: ['!', '#ac5200', '일부 파일 저장 실패'], error: ['!', '#b32e3a', '다운로드 미완료']
  })[phase] || ['', '#5141ce', ''];
  await Promise.all([
    chrome.action.setBadgeBackgroundColor({color}),
    chrome.action.setBadgeText({text}),
    chrome.action.setTitle({title: 'Kidsnote Downloader' + (message ? ' · ' + message : '')})
  ]).catch(() => {}); // Badge failures must not interrupt a download.
}

function makeDataUrl(mime, text) {
  // Avoid Blob/ObjectURL (not available in MV3 service worker in some builds).
  // Use a data: URL instead.
  const enc = encodeURIComponent(text);
  return `data:${mime};charset=utf-8,${enc}`;
}

// Only callers iterating attachment fields of a verified list response may use this.
function checkedAttachmentUrl(raw) {
  if (raw == null || raw === '') throw new Error('ATTACHMENT_URL_MISSING');
  if (typeof raw === 'string' && /^http:\/\//i.test(raw)) throw new Error('ATTACHMENT_URL_SCHEME');
  if (typeof raw !== 'string' || !/^https:\/\//i.test(raw) || /[\\\u0000-\u001f\u007f]/.test(raw)) {
    throw new Error('INVALID_ATTACHMENT_URL');
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('INVALID_ATTACHMENT_URL');
  }

  // URL normalizes alternative IPv4 spellings. Require a DNS name, never a literal IP.
  if (url.protocol !== 'https:') throw new Error('ATTACHMENT_URL_SCHEME');
  if (url.username || url.password) throw new Error('ATTACHMENT_URL_CREDENTIALS');
  if (url.port) throw new Error('ATTACHMENT_URL_PORT');
  if (!isDnsHost(url.hostname)) throw new Error('ATTACHMENT_URL_HOST');
  return url.href;
}

async function selectionInfo(tabId, mode) {
  const kind = mode === 'site' ? 'GET_KN_SELECTION'
    : mode === 'album' ? 'GET_ALBUM_API_INFO' : 'GET_REPORT_API_INFO';
  const result = await chrome.tabs.sendMessage(tabId, { kind }, {frameId:0});
  if (!result?.ok || !result.info?.account || !result.info.childId || (mode !== 'site' && !result.info.baseUrl)) {
    throw new Error(result?.error || 'CONTENT_SCRIPT_NOT_READY');
  }
  return result.info;
}

function selectionKey(info) {
  return fingerprint([info.account, info.childId, info.enrollmentId]);
}

// The tab supplies selection and filters. Only the worker reads the attachment list.
async function fetchListPage(url, enrollmentId) {
  const headers = enrollmentId == null ? {} : { 'X-ENROLLMENT': enrollmentId };
  const response = await fetch(url, {
    credentials: 'include',
    redirect: 'error',
    cache: 'no-store',
    headers
  });
  if (!response.ok) throw new Error('HTTP_' + response.status);
  const page = await response.json().catch(() => { throw new Error('INVALID_JSON_RESPONSE'); });
  if (!Array.isArray(page?.results)) throw new Error('INVALID_LIST_RESPONSE');
  return page;
}

function pickBestImageUrl(img) {
  // Prefer original over resized.
  return img?.original || img?.large || img?.large_resize || img?.small || img?.small_resize || null;
}

function buildPagedApiUrl(mode, info, opts) {
  const { childId, defaultQuery, enrollmentId } = info;
  if (!/^[1-9]\d*$/.test(String(childId)) ||
      (enrollmentId != null && !/^(?:-1|[1-9]\d*)$/.test(String(enrollmentId)))) {
    throw new Error('INVALID_SELECTION');
  }
  const apiPath = mode === 'album'
    ? '/api/v1_3/children/' + childId + '/albums/'
    : '/api/v1_2/children/' + childId + '/reports/';
  const url = new URL(apiPath, 'https://www.kidsnote.com');
  const defaults = defaultQuery && typeof defaultQuery === 'object' ? defaultQuery : {};
  for (const [k, v] of Object.entries(defaults)) {
    if (v == null) continue;
    url.searchParams.set(k, String(v));
  }
  if (opts?.pageToken) url.searchParams.set('page', String(opts.pageToken));
  url.searchParams.set('page_size', String(opts.pageSize));
  url.searchParams.set('tz', String(opts.tz));
  // Preserve the page's child filter, including an empty or absent filter.
  // Fallback detection supplies its own explicit child filter.
  return url.toString();
}

function extractUrlExtension(url) {
  try {
    const last = (new URL(url)).pathname.split('/').pop() || '';
    const m = last.match(/\.([A-Za-z0-9]{1,10})$/);
    return m ? m[1].toLowerCase() : '';
  } catch {
    return '';
  }
}

function hasFileLikeExtension(name) {
  return /\.[A-Za-z0-9]{1,10}$/.test(name || '');
}

function videoSources(post, mode) {
  const videos = [...(post.attached_videos || [])];
  if (mode === 'report') videos.unshift(post.attached_video, post.material_video);
  const selected = [];
  for (const video of videos) {
    if (!video) continue;
    const variants = typeof video === 'string' ? [video] : [video.high, video.low, video.url].filter(Boolean);
    const existing = selected.find(entry => variants.some(url => entry.variants.has(url)));
    if (existing) {
      for (const url of variants) existing.variants.add(url);
      if (video.high) existing.url = video.high;
      continue;
    }
    selected.push({ id: video.id, url: variants[0], variants: new Set(variants) });
  }
  return selected.map(({ id, url }) => ({ id, url }));
}

function* postFiles(post, mode) {
  const text = post.content;
  if (typeof text === 'string' && /[^\s\u200B-\u200D\u2060]/u.test(text)) {
    yield { kind: 'text', name: 'text.txt', text };
  }
  const number = index => String(index + 1).padStart(3, '0');
  for (const [index, image] of (post.attached_images || []).entries()) {
    const url = typeof image === 'string' ? image : pickBestImageUrl(image);
    const ext = extractUrlExtension(url) || 'jpg';
    yield { kind: 'photos', id: image?.id, url, name: `photos/${number(index)}.${ext}` };
  }
  for (const [index, video] of videoSources(post, mode).entries()) {
    const ext = extractUrlExtension(video.url) || 'mp4';
    yield { kind: 'videos', ...video, name: `videos/${number(index)}.${ext}` };
  }
  if (mode !== 'report') return;
  for (const [index, file] of (post.attached_files || []).entries()) {
    const url = typeof file === 'string' ? file : file?.url || file?.file || file?.download_url || file?.downloadUrl;
    const fallback = 'file_' + number(index);
    const name = sanitizeSegment(file?.name || file?.filename || file?.original_name || fallback, 60);
    const ext = extractUrlExtension(url);
    const suffix = ext && !hasFileLikeExtension(name) ? '.' + ext : '';
    yield { kind: 'files', id: file?.id, url, name: 'files/' + name + suffix };
  }
}

// Match a refreshed signed URL by the attachment ID or its path, without the query.
async function fileKey(postKey, file, position) {
  if (file.kind === 'text') return fingerprint([postKey, 'text', file.text]);
  let identity = file.id;
  if (identity == null) {
    try { identity = new URL(file.url).pathname; }
    catch { identity = null; }
    identity = [position, identity];
  }
  return fingerprint([postKey, file.kind, identity]);
}

async function folderFor(job, post, postKey, date) {
  const title = job.mode === 'album' ? post.title || 'album' : post.class_name || post.author_name || 'report';
  const id = sanitizeSegment(String(post.id ?? postKey.slice(0, 12)), 30);
  const base = date + '-' + sanitizeSegment(title, 60);
  const first = job.mode === 'album' ? base : base + '-' + id;
  // Claim each directory once. A later page or another run can contain the same title.
  for (const candidate of [first, base + '-' + id, base + '-' + postKey.slice(0, 16)]) {
    const path = job.root + '/' + candidate;
    const key = ['folder', await fingerprint(path.normalize('NFC').toLowerCase())];
    const owner = await read(key);
    if (owner === postKey) return path;
    if (!owner) {
      await write(key, postKey);
      return path;
    }
  }
  throw new Error('저장 폴더 충돌을 해결할 수 없습니다.');
}

async function waitForDownload(id) {
  while (true) {
    const [item] = await chrome.downloads.search({ id });
    if (!item) throw new Error('DOWNLOAD_NOT_FOUND');
    if (item.state === 'complete') return;
    if (item.state === 'interrupted') {
      const error = new Error('DOWNLOAD_INTERRUPTED:' + (item.error || 'UNKNOWN'));
      error.requestServer = serverOf(item.url);
      error.finalServer = serverOf(item.finalUrl);
      throw error;
    }
    await sleep(250);
  }
}

async function startFile(file, directory, postKey) {
  const url = file.kind === 'text' ? makeDataUrl('text/plain', file.text) : checkedAttachmentUrl(file.url);
  const save = filename => chrome.downloads.download({ url, filename, conflictAction: 'uniquify', saveAs: false });
  try {
    return await save(directory + '/' + file.name);
  } catch (error) {
    if (!/Invalid filename/i.test(error.message)) throw error;
    const ext = extractUrlExtension(file.url) || (file.kind === 'text' ? 'txt' : 'bin');
    return save(`backup/${postKey.slice(0, 16)}/${file.kind}/${file.index}.${ext}`);
  }
}

// A recorded download can still be running after worker suspension. Rejoin it first.
async function saveFile(run, file, key, directory, postKey) {
  const receiptKey = ['download', key];
  const failureKey = ['failed', run.job.id, key];
  const previous = await read(receiptKey);
  const [item] = previous == null ? [] : await chrome.downloads.search({ id: previous });
  let id;
  if (item?.state === 'complete' && item.exists !== false) {
    run.skipped++;
  } else {
    try {
      id = item?.state === 'in_progress' ? previous : await startFile(file, directory, postKey);
    } catch (error) {
      const stage = /ATTACHMENT_URL/.test(codeOf(error)) ? 'address' : 'start';
      await recordFailure(run, failureKey, key, file, error, stage);
      return;
    }
    await write(receiptKey, id);
    try {
      await waitForDownload(id);
    } catch (error) {
      const stage = error.message?.startsWith('DOWNLOAD_INTERRUPTED:') ? 'transfer' : 'check';
      await recordFailure(run, failureKey, key, file, error, stage);
      return;
    }
    run.saved[file.kind]++;
    await sleep(file.kind === 'videos' ? 120 : 80);
  }
  run.lastId = id ?? previous;
  if (run.failures.has(key)) {
    await remove(failureKey);
    run.failures.delete(key);
  }
}

async function recordFailure(run, failureKey, key, file, error, stage) {
  const failure = {
    key, kind: file.kind, reason: codeOf(error), stage,
    attempts: (run.failures.get(key)?.attempts ?? 0) + 1,
    savedBefore: savedCount(run),
    server: file.kind === 'text' ? '해당 없음' : error.requestServer ?? serverOf(file.url),
    finalServer: file.kind === 'text' ? null : error.finalServer ?? null
  };
  await write(failureKey, failure);
  run.failures.set(key, failure);
}

const taskKey = id => ['job', id];

async function pendingJobs() {
  const jobs = await list(['job']);
  return Promise.all(jobs.sort((a, b) => b.updated - a.updated).map(async job => {
    const failures = await list(['failed', job.id]);
    return { ...job, count: failures.length, groups: groupFailures(failures) };
  }));
}

async function processPost(run, post, postKey, date) {
  const positions = { text: 0, photos: 0, videos: 0, files: 0 };
  let directory;
  for (const file of postFiles(post, run.job.mode)) {
    if (stopRequested) return;
    file.index = ++positions[file.kind];
    const key = await fileKey(postKey, file, file.index);
    if (run.retry && !run.remaining.has(key)) continue;
    if (run.resume && run.failures.has(key)) continue;
    directory ??= await folderFor(run.job, post, postKey, date);
    const month = date === 'unknown-date' ? '' : date.slice(0, 4) + '년 ' + Number(date.slice(5,7)) + '월 ';
    await reportProgress(run, month + kindName(file.kind) + ' 저장 중');
    await saveFile(run, file, key, directory, postKey);
    if (run.retry) run.remaining.delete(key);
  }
}

async function scan(run, info, scope) {
  const { mode, filters } = run.job;
  const tokens = new Set();
  const posts = new Set();
  let pageToken;
  for (let page = 1; page <= 5000; page++) {
    if (stopRequested) return;
    run.stage = 'list';
    await reportProgress(run, '게시물 목록 확인 중');
    const url = buildPagedApiUrl(mode, info, { pageToken, pageSize: 100, tz: 'Asia/Seoul' });
    const data = await fetchListPage(url, info.enrollmentId);
    // Pages can overlap when new posts arrive during a download.
    const identityOf = post => post.id ?? [String(post.created || post.date_written || ''), post.title, post.content];
    const keys = await Promise.all(data.results.map(post => fingerprint([scope, identityOf(post)])));
    if (!data.next && !run.retry && !filters.fromYm && !filters.toYm) {
      run.total = posts.size + new Set(keys.filter(key => !posts.has(key))).size;
    }
    const previousSize = posts.size;
    for (const [index, post] of data.results.entries()) {
      if (stopRequested) return;
      const created = String(post.created || post.date_written || '');
      const month = created.slice(0, 7);
      if ((filters.fromYm || filters.toYm) && !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) {
        throw new Error('게시물 날짜를 확인하지 못했습니다.');
      }
      // The API lists posts newest first.
      if (filters.fromYm && month < filters.fromYm) return;
      const postKey = keys[index];
      if (posts.has(postKey)) continue;
      posts.add(postKey);
      if (filters.toYm && month > filters.toYm) continue;
      const date = /^\d{4}-\d{2}-\d{2}/.test(created) ? created.slice(0, 10) : 'unknown-date';
      run.stage = 'process';
      await processPost(run, post, postKey, date);
      run.stage = 'list';
      if (!stopRequested) run.processed++;
      if (run.retry && !run.remaining.size) return;
    }
    if (page > 1 && data.results.length && previousSize === posts.size) {
      throw new Error('같은 게시물 목록이 반복되었습니다.');
    }
    if (!data.next) return;
    const next = String(data.next);
    if (!data.results.length || tokens.has(next)) {
      throw new Error('다음 페이지가 반복되거나 비어 있습니다.');
    }
    tokens.add(next);
    pageToken = next;
  }
  throw new Error('페이지 조회 한도에 도달했습니다.');
}

const savedCount = run => Object.values(run.saved).reduce((total, n) => total + n, 0);

function metrics(run, detail, phase) {
  const done = run.retry ? run.initialFailures - run.remaining.size : run.processed;
  return {
    id: run.job.id, mode: run.job.mode, lastId: run.lastId ?? null,
    operation: run.job.operation, savedCount: savedCount(run),
    missing: run.retry && phase === 'partial' ? run.remaining.size : 0,
    phase, detail, stage: run.stage, saved: run.saved, skipped: run.skipped, failures: run.failures.size,
    unit: run.retry ? '파일' : '게시물', done, total: run.total
  };
}

function reportProgress(run, detail) {
  const progress = metrics(run, detail, 'running');
  updatePanel(progress, detail);
  return chrome.storage.session.set({progress});
}

async function runJob(message, context) {
  const retry = message.kind === 'RETRY_FAILED';
  const resume = message.kind === 'RESUME_DOWNLOAD';
  const savedJob = retry || resume ? await read(taskKey(message.jobId)) : null;
  if ((retry || resume) && !savedJob) throw new Error('저장된 작업을 찾을 수 없습니다.');
  const mode = savedJob?.mode || (message.kind === 'START_DOWNLOAD_ALBUM' ? 'album' : 'report');
  const root = savedJob?.root || sanitizeSegment(message.root || 'Kidsnote', 40);
  const filters = savedJob?.filters || { fromYm: message.filters?.fromYm ?? '', toYm: message.filters?.toYm ?? '' };
  validatePeriod(filters);
  await chrome.storage.session.set({ taskMode: mode });
  updatePanel({mode, phase:'running', operation:context.operation}, '키즈노트 연결 확인 중');
  const tab = await checkedSite(message.tabId);
  if (message.background || message.sourceMode === 'site') await activateSite(tab, message.sourceWindow);
  await ensurePageReady(message.tabId, mode, mode === 'album' ? 'PING_KN_DL' : 'PING_KN_DL_REPORT');
  if (stopRequested) return { phase: 'stopped', mode };
  context.stage = 'selection';
  const info = await selectionInfo(message.tabId, mode);
  if (message.selection && message.selection !== await selectionKey(info)) {
    throw new Error('CHILD_SELECTION_CHANGED');
  }
  await chrome.storage.session.set({ activeSelection: info.label || '키즈노트에서 선택한 자녀' });
  const query = info.defaultQuery || {};
  if (query.child && String(query.child) !== String(info.childId)) throw new Error('선택한 자녀를 다시 확인하세요.');
  const scope = await fingerprint([info.account, info.childId, info.enrollmentId, mode, root]);
  const id = await fingerprint([scope, query.child || info.childId, query.class, query.center, filters.fromYm, filters.toYm]);
  if (savedJob && savedJob.id !== id) {
    throw new Error('이전 작업의 계정·자녀·기관과 같은 대상을 선택하고 다시 연결하세요.');
  }
  context.stage = 'storage';
  const failures = await list(['failed', id]);
  if (retry && !failures.length) throw new Error('재시도할 파일이 없습니다.');
  const job = { id, mode, root, filters, operation: context.operation, updated: Date.now(), scanned: retry && savedJob.scanned };
  const run = {
    job, retry, resume, processed: 0, initialFailures: failures.length,
    total: retry ? failures.length : null,
    failures: new Map(failures.map(f => [f.key, f])),
    remaining: new Set(failures.map(f => f.key)),
    skipped: 0, saved: { text: 0, photos: 0, videos: 0, files: 0 }
  };
  await write(taskKey(id), job);
  let problem;
  try {
    await scan(run, info, scope);
    if (!stopRequested && !retry) job.scanned = true;
  } catch (error) {
    problem = codeOf(error);
    if (!retry) job.scanned = false;
  }

  const missing = run.failures.size;
  const phase = problem ? 'error' : stopRequested ? 'stopped' : missing ? 'partial' : job.scanned ? 'done' : 'pending';
  const result = metrics(run, problem || '', phase);
  if (job.scanned && !missing) await remove(taskKey(id));
  else {
    job.diagnostic = {
      operation: job.operation, savedCount: result.savedCount, skipped: result.skipped,
      missing: result.missing, problem: problem ?? null, stage: result.stage
    };
    await write(taskKey(id), job);
  }
  return result;
}

async function ensurePageReady(tabId, mode, pingKind) {
  const tab = await chrome.tabs.get(tabId);
  const url = new URL(tab.url || 'about:blank');
  const inMode = url.origin === 'https://www.kidsnote.com' && url.pathname.startsWith(`/service/${mode}`);
  const ping = async () => {
    try { return !!(await chrome.tabs.sendMessage(tabId, { kind: pingKind }))?.ok; }
    catch { return false; }
  };
  // A forced reload can reset the selected child in the site's client-side state.
  if (inMode && await ping()) return false;

  if (tab.pendingUrl?.startsWith('https://www.kidsnote.com/service/' + mode) || (inMode && tab.status === 'loading')) {
    // The chosen list is already loading. Wait for its content script below.
  } else if (!inMode) {
    await chrome.tabs.update(tabId, { url: `https://www.kidsnote.com/service/${mode}` });
  } else {
    // Needed after installing/reloading the extension on an already-open tab.
    await chrome.tabs.reload(tabId);
  }
  for (let attempt = 0; attempt < 15; attempt++) {
    await sleep(400);
    if (await ping()) return true;
  }
  throw new Error('CONTENT_SCRIPT_NOT_READY');
}

const commands = new Set(['START_DOWNLOAD_ALBUM', 'START_DOWNLOAD_REPORT', 'RESUME_DOWNLOAD', 'RETRY_FAILED']);


// A toolbar popup loses focus on tab activation. Only an explicit Open action
// may reopen it, once, while the requested list is still in the foreground.
let lastOpen = 0;
async function reopenAfterActivation(site, url, request, existing) {
  if (!chrome.action.openPopup) return;
  const started = Date.now();
  const deadline = started + 8000;
  let failures = 0;
  let nextAttempt = started + 650;
  while (Date.now() < deadline && lastOpen === request && !downloadRunning) {
    await sleep(180);
    const tab = await chrome.tabs.get(site.id);
    if (!tab.active || tab.windowId !== site.windowId) return;
    const address = tab.pendingUrl || tab.url;
    if (!address || address === 'about:blank') continue;
    if (address.split(/[?#]/)[0].replace(/\/$/,'') !== url) return;
    const win = await chrome.windows.get(site.windowId);
    if (!win.focused) return;
    // An existing list can still be loading images. Only a new navigation
    // needs to finish loading before the popup can reconnect.
    if (tab.pendingUrl || (!existing && tab.status !== 'complete') || Date.now() < nextAttempt) continue;
    const open = await chrome.runtime.getContexts({contextTypes:['POPUP']});
    if (open.length || lastOpen !== request || downloadRunning || Date.now() >= deadline) return;
    try {
      await chrome.action.openPopup({windowId:site.windowId});
      return;
    } catch {
      // Chrome may still be dismissing the old toolbar popup. Retry only
      // rejected calls, never a popup the user has already seen and closed.
      if (++failures >= 3) return;
      nextAttempt = Date.now() + 350 * failures;
    }
  }
}

async function checkedSite(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (!(tab.pendingUrl || tab.url)?.startsWith('https://www.kidsnote.com/')) throw new Error('OPEN_KIDSNOTE');
  return tab;
}

async function activateSite(tab, sourceWindow) {
  if (!tab.active) await chrome.tabs.update(tab.id, {active:true});
  if (tab.windowId !== sourceWindow) await chrome.windows.update(tab.windowId, {focused:true});
}

async function downloadTarget(message) {
  const tab = await checkedSite(message.tabId);
  const path = new URL(tab.pendingUrl || tab.url).pathname;
  if (tab.pendingUrl && tab.pendingUrl !== tab.url) throw new Error('OPEN_KIDSNOTE');
  const list = path.match(/^\/service\/(album|report)(?:\/|$)/)?.[1];
  if ((list || 'site') !== message.sourceMode) throw new Error('OPEN_KIDSNOTE');
  const mode = message.mode === 'report' ? 'report' : 'album';
  if (list === mode || (!message.background && list)) return tab.id;
  // Do not overwrite a background page or an unsent form. Verify the same
  // account, child and enrollment again in runJob before saving any files.
  const url = 'https://www.kidsnote.com/service/' + mode;
  const options = await chrome.tabs.query({windowId:tab.windowId, url:url+'*'});
  const match = options.find(t => !t.discarded && !t.pendingUrl &&
    t.url?.split(/[?#]/)[0].replace(/\/$/,'') === url);
  if (match) return match.id;
  return (await chrome.tabs.create({windowId:tab.windowId, url, active:false})).id;
}

async function openKidsnote({windowId, mode, existingId}) {
  const request = ++lastOpen;
  if (existingId) {
    await activateSite(await checkedSite(existingId), windowId);
    return {ok:true};
  }
  const url = 'https://www.kidsnote.com/service/' + (mode === 'report' ? 'report' : 'album');
  const tabs = await chrome.tabs.query({windowId, url:url+'*'});
  const matches = tabs.filter(t => (t.pendingUrl || t.url)?.split(/[?#]/)[0].replace(/\/$/,'') === url);
  const site = matches.find(t => t.active) || matches[0];
  const target = site ? await chrome.tabs.update(site.id, {active:true})
    : await chrome.tabs.create({windowId, url, active:true});
  // Closing the target tab during the transition cancels reopening.
  void reopenAfterActivation(target, url, request, Boolean(site)).catch(() => {});
  return {ok:true};
}

// Only aggregate, display-safe fields cross into the initiating page.
let panel;
function updatePanel(p, stage = '') {
  if (!panel) return;
  const {tabId, token} = panel;
  const status = {
    kind: 'KN_STATUS', token, seq: ++panel.seq, phase: p.phase, mode: p.mode,
    retry: p.operation === 'retry', done: p.done || 0, total: p.total || 0,
    saved: p.savedCount || 0, counts: p.saved, skipped: p.skipped || 0,
    folder:Number.isInteger(p.lastId), review:showResultLinks(p), coffee:showResultLinks(p) && !!p.hasQR,
    failures: p.failures || 0, stopping: stopRequested && p.phase === 'running',
    detail: p.phase === 'error' ? explain(p.detail) : stage
  };
  panel.status = status;
  void chrome.tabs.sendMessage(tabId, status, {frameId:0}).catch(() => {});
}

// MV3 can discard all worker globals between completion and the next click.
// Keep only the tab and run identifier in session storage. The receiving page
// ignores a late clear for any other run.
async function clearPanel() {
  const {panelTarget} = await chrome.storage.session.get('panelTarget');
  const target = panelTarget || panel;
  panel = null;
  if (!target) return;
  await chrome.tabs.sendMessage(target.tabId, {
    kind:'KN_STATUS', token:target.token, seq:Number.MAX_SAFE_INTEGER, phase:'clear'
  }, {frameId:0}).catch(() => {});
}

let resetting;
async function resetResult() {
  await clearPanel();
  await Promise.all([chrome.storage.session.remove(['progress','panelTarget']), badge('')]);
  return {ok:true};
}

// Some public packages omit the developer's QR. Check the local asset once
// per worker lifetime; send the image only after an explicit click.
let qrAvailable;
function hasLocalQR() {
  return qrAvailable ??= fetch(chrome.runtime.getURL('kakaopay-qr.png'))
    .then(response => response.ok).catch(() => false);
}

// Resolve all identifiers from extension storage, never from page controls.
async function resultAction(message, sender) {
  const {panelTarget:target, progress:p, downloadRunning:active} =
    await chrome.storage.session.get(['panelTarget','progress','downloadRunning']);
  if (!target || !p || active || downloadRunning || resetting || p.phase === 'running' ||
      target.token !== message.token || target.tabId !== sender.tab.id) return {ok:false};
  const action = message.action;
  if (action === 'folder' && Number.isInteger(p.lastId)) {
    await chrome.downloads.show(p.lastId);
    return {ok:true};
  }
  if (action === 'support') {
    const groups = p.id && p.failures ? groupFailures(await list(['failed',p.id])) : [];
    const draft = mailDraft(supportAddress, {
      version:chrome.runtime.getManifest().version, os:(await chrome.runtime.getPlatformInfo()).os,
      browser:Number(navigator.userAgent.match(/Chrome\/(\d+)/)?.[1]), mode:p.mode,
      problem:p.phase === 'error' ? p.detail : null, stage:p.stage, run:p, groups
    });
    return {ok:true, draft, address:supportAddress};
  }
  if (action === 'retry' && p.id && p.failures > 0 && p.phase !== 'done') {
    const tab = await checkedSite(target.tabId);
    if (tab.pendingUrl || !tab.active || new URL(tab.url).pathname.replace(/\/$/,'') !== '/service/'+p.mode) return {ok:false};
    const info = await selectionInfo(tab.id, p.mode);
    const selection = await selectionKey(info);
    const latest = await chrome.storage.session.get('panelTarget');
    if (latest.panelTarget?.token !== target.token || downloadRunning || resetting) return {ok:false};
    return handleMessage({kind:'RETRY_FAILED', jobId:p.id, mode:p.mode, tabId:tab.id,
      sourceMode:p.mode, sourceWindow:tab.windowId, selection});
  }
  if (!showResultLinks(p)) return {ok:false};
  if (action === 'review') {
    await chrome.tabs.create({url:'https://chromewebstore.google.com/detail/kidsnote-album-downloader/nhbdlacdjcdfhblnhihklhembdefjppo/reviews'});
    return {ok:true};
  }
  if (action === 'coffee' && p.hasQR) {
    const response = await fetch(chrome.runtime.getURL('kakaopay-qr.png'));
    if (!response.ok) return {ok:false};
    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = '';
    for (let i=0;i<bytes.length;i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
    return {ok:true, image:'data:image/png;base64,'+btoa(binary)};
  }
  return {ok:false};
}

async function handleMessage(message) {
  const kind = message.kind;
  if (kind === 'RESET_RESULT') {
    if (downloadRunning) throw new Error('이미 진행 중인 작업이 있습니다.');
    resetting ??= resetResult().finally(() => { resetting = null; });
    return resetting;
  }
  if (kind === 'OPEN_KIDSNOTE') return openKidsnote(message);
  if (kind === 'GET_JOBS') {
    const jobs = await pendingJobs();
    if (!downloadRunning) {
      const state = await chrome.storage.session.get(['downloadRunning', 'taskMode', 'progress']);
      if (state.downloadRunning && !downloadRunning) {
        const progress = {mode: state.taskMode, ...state.progress, phase: 'error', stage: 'session', detail: 'SESSION_ENDED'};
        await chrome.storage.session.set({downloadRunning: false, stopPending: false, progress, activeSelection: ''});
        await badge('error');
      }
    }
    return { ok: true, jobs, running: downloadRunning };
  }
  if (kind === 'STOP_DOWNLOAD') {
    if (downloadRunning) {
      stopRequested = true;
      if (panel?.status) {
        const {status, tabId} = panel;
        status.stopping = true;
        status.seq = ++panel.seq;
        void chrome.tabs.sendMessage(tabId, status, {frameId:0}).catch(() => {});
      }
      await chrome.storage.session.set({ stopPending: true });
    }
    return { ok: true };
  }
  if (downloadRunning) throw new Error('이미 진행 중인 작업이 있습니다.');
  if (!message.tabId) throw new Error('키즈노트 탭을 확인하세요.');
  if (kind === 'PREVIEW_SELECTION') {
    const info = await selectionInfo(message.tabId, message.mode);
    return { ok: true, label: info.label, selection: await selectionKey(info) };
  }
  if (!commands.has(kind)) throw new Error('알 수 없는 요청입니다.');
  if (resetting) await resetting;
  if (downloadRunning) throw new Error('이미 진행 중인 작업이 있습니다.');
  if (kind.startsWith('START_')) validatePeriod(message.filters || {});
  downloadRunning = true;
  stopRequested = false;
  ++lastOpen;
  let panelTarget;
  try {
    if (!message.selection) throw new Error('CHILD_SELECTION_REQUIRED');
    message.tabId = await downloadTarget(message);
    panelTarget = {tabId:message.tabId, token:crypto.randomUUID()};
    await clearPanel();
    await chrome.storage.session.set({
      downloadRunning: true, taskMode: message.mode || (kind === 'START_DOWNLOAD_REPORT' ? 'report' : 'album'),
      progress: null, panelTarget, activeSelection: '', stopPending: false
    });
  } catch (error) {
    downloadRunning = false;
    throw error;
  }
  panel = {...panelTarget, seq:0};
  await badge('running');
  const context = {
    stage: 'setup',
    operation: kind === 'RETRY_FAILED' ? 'retry' : kind === 'RESUME_DOWNLOAD' ? 'resume' : 'start'
  };
  runJob(message, context)
    .catch(async error => {
      const {taskMode} = await chrome.storage.session.get('taskMode');
      return {mode: taskMode, phase: 'error', operation: context.operation, stage: context.stage, detail: codeOf(error)};
    })
    .then(async progress => {
      if (showResultLinks(progress)) progress.hasQR = await hasLocalQR();
      await badge(progress.phase);
      downloadRunning = false;
      await chrome.storage.session.set({progress, downloadRunning: false, activeSelection: '', stopPending: false});
      if (panel?.token === panelTarget.token) {
        updatePanel(progress);
        panel = null;
      }
    });
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.kind === 'KN_RESULT_ACTION' && sender.tab && sender.frameId === 0 &&
      /^https:\/\/www\.kidsnote\.com\/service\/(album|report)(?:[/?#]|$)/.test(sender.url || '')) {
    resultAction(message,sender).then(respond,()=>respond({ok:false}));
    return true;
  }
  if (sender.frameId === 0 && sender.tab?.id === panel?.tabId && panel &&
      sender.url?.startsWith('https://www.kidsnote.com/service/')) {
    if (message?.kind === 'KN_STATUS_READY' && downloadRunning) {
      respond(panel.status);
      return;
    }
    if (message?.kind === 'KN_STATUS_STOP' && message.token === panel.token && downloadRunning) {
      handleMessage({kind:'STOP_DOWNLOAD'}).then(respond, () => respond({ok:false}));
      return true;
    }
  }
  if (sender.url !== chrome.runtime.getURL('popup.html')) return;
  handleMessage(message).then(respond, error => respond({ ok: false, error: error.message }));
  return true;
});
