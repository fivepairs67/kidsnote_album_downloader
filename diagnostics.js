export const supportAddress = 'fivepairs67@gmail.com';
// Only these categories may enter a support draft, even for old ledger records.
const kinds = { photos: '사진', videos: '동영상', files: '첨부파일', text: '본문' };
export const kindName = key => Object.hasOwn(kinds, key) ? kinds[key] : '기타';
const interruption = /^(?:FILE_(?:FAILED|ACCESS_DENIED|NO_SPACE|NAME_TOO_LONG|TOO_LARGE|VIRUS_INFECTED|TRANSIENT_ERROR|BLOCKED|SECURITY_CHECK_FAILED|TOO_SHORT|HASH_MISMATCH)|NETWORK_(?:FAILED|TIMEOUT|DISCONNECTED|SERVER_DOWN|INVALID_REQUEST)|SERVER_(?:FAILED|NO_RANGE|BAD_CONTENT|UNAUTHORIZED|CERT_PROBLEM|FORBIDDEN|UNREACHABLE|CONTENT_LENGTH_MISMATCH|CROSS_ORIGIN_REDIRECT)|USER_(?:CANCELED|SHUTDOWN)|CRASH|UNKNOWN)$/;

export function codeOf(error) {
  const s = String(error?.message || error || '');
  const reason = s.replace(/^DOWNLOAD_INTERRUPTED:/, '');
  if (interruption.test(reason)) return reason;
  if (/^ATTACHMENT_URL_(?:MISSING|SCHEME|CREDENTIALS|PORT|HOST)$/.test(s)) return s;
  if (/^(?:HTTP_[45]\d\d|INVALID_ATTACHMENT_URL|UNSAFE_ATTACHMENT_URL|DOWNLOAD_NOT_FOUND|INVALID_LIST_RESPONSE|INVALID_JSON_RESPONSE|CONTENT_SCRIPT_NOT_READY|INVALID_SELECTION|OPEN_KIDSNOTE|FILE_SAVE_FAILED|INVALID_FILENAME|CHILD_SELECTION_CHANGED|CHILD_SELECTION_REQUIRED|LIST_REPEAT|LIST_LIMIT|INVALID_DATE|FOLDER_CONFLICT|STORAGE_FAILED|SESSION_ENDED|FAILED_TO_FETCH)$/.test(s)) return s;
  if (/CHILD_SELECTION_CHANGED|이전 작업의 계정/.test(s)) return 'CHILD_SELECTION_CHANGED';
  if (/CHILD_SELECTION_REQUIRED|선택한 자녀/.test(s)) return 'CHILD_SELECTION_REQUIRED';
  if (/Receiving end|Could not establish|No tab/.test(s)) return 'CONTENT_SCRIPT_NOT_READY';
  if (/Invalid filename|파일명 오류/i.test(s)) return 'INVALID_FILENAME';
  if (/Failed to fetch|NetworkError/i.test(s)) return 'FAILED_TO_FETCH';
  if (/반복/.test(s)) return 'LIST_REPEAT';
  if (/조회 한도/.test(s)) return 'LIST_LIMIT';
  if (/게시물 날짜/.test(s)) return 'INVALID_DATE';
  if (/폴더 충돌/.test(s)) return 'FOLDER_CONFLICT';
  if (/저장 기록|QuotaExceeded/.test(s)) return 'STORAGE_FAILED';
  if (/파일 저장 실패/.test(s)) return 'FILE_SAVE_FAILED';
  return 'UNKNOWN';
}

export function explain(error) {
  const c = codeOf(error);
  if (/CHILD_SELECTION|INVALID_SELECTION/.test(c)) return '키즈노트에서 자녀와 기관을 다시 선택해 주세요.';
  if (/HTTP_40[13]|INVALID_JSON_RESPONSE|FORBIDDEN|UNAUTHORIZED/.test(c)) return '키즈노트에 다시 로그인한 뒤 파일을 열어 보세요.';
  if (c === 'FILE_NO_SPACE') return '저장 공간을 확보한 뒤 다시 시도해 주세요.';
  if (c === 'FILE_ACCESS_DENIED') return '다운로드 폴더의 쓰기 권한을 확인해 주세요.';
  if (/BLOCKED|SECURITY|VIRUS|CERT_PROBLEM/.test(c)) return '보안 검사로 저장이 중단됐습니다. Chrome 다운로드 기록을 확인하세요.';
  if (c === 'USER_CANCELED') return '파일 저장을 취소했습니다.';
  if (/NETWORK|FAILED_TO_FETCH/.test(c)) return '인터넷 연결을 확인한 뒤 다시 시도해 주세요.';
  if (/ATTACHMENT_URL/.test(c)) return '첨부파일 주소를 확인할 수 없습니다. 문제가 계속되면 신고해 주세요.';
  if (/OPEN_KIDSNOTE|CONTENT_SCRIPT/.test(c)) return '키즈노트 탭을 새로고침하고 자녀를 선택해 주세요.';
  if (/INVALID_FILENAME|NAME_TOO_LONG|FOLDER_CONFLICT/.test(c)) return '저장 폴더 이름을 줄여 보세요.';
  if (/LIST_|INVALID_DATE/.test(c)) return '게시물 목록을 다 불러오지 못했습니다. 기간을 줄여 다시 시도해 주세요.';
  if (/HTTP_|SERVER_|DOWNLOAD_NOT_FOUND/.test(c)) return '서버에서 파일을 받지 못했습니다. 잠시 후 다시 시도해 주세요.';
  if (c === 'STORAGE_FAILED') return '저장 기록을 읽을 수 없습니다. Chrome 저장 공간을 확인하세요.';
  if (c === 'SESSION_ENDED') return '이전 다운로드가 중단됐습니다. 남은 파일을 확인하세요.';
  return '파일을 저장하지 못했습니다. 다시 시도해도 안 되면 문제를 신고해 주세요.';
}

// Revalidate on both storage and export. Never accept a path or arbitrary log
// text as a stored server field, even when reading an older ledger record.
const unknown = '확인 불가';
const noHost = '해당 없음';
export function isDnsHost(host) {
  if (typeof host !== 'string' || host.length > 253) return false;
  const labels = host.split('.');
  const validLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  const localName = /(?:^|\.)(?:localhost|local|localdomain|internal|intranet|lan|home|corp|arpa|onion|invalid)$/;
  return labels.length >= 2 && labels.every(label => validLabel.test(label))
    && !/^\d+$/.test(labels.at(-1)) && !localName.test(host);
}

export function serverOf(raw) {
  if (typeof raw !== 'string' || !/^https?:\/\/[^/\\?#\s]/i.test(raw) || /[\\\u0000-\u001f\u007f]/.test(raw)) return unknown;
  try {
    const host = new URL(raw).hostname.replace(/\.$/, '');
    return isDnsHost(host) ? host : unknown;
  } catch { return unknown; }
}

function storedHost(host) {
  if (host === noHost) return noHost;
  if (!isDnsHost(host)) return unknown;
  return serverOf('https://' + host) === host ? host : unknown;
}

const stages = {
  address: '주소 확인', start: '저장 시작', transfer: '파일 다운로드',
  check: '저장 상태 확인', list: '게시물 목록 조회', selection: '계정·대상 확인',
  setup: '연결 준비', process: '게시물 처리', storage: '작업 기록', session: '작업 복구'
};
const stageLabel = stage => Object.hasOwn(stages, stage) ? stages[stage] : '단계 미상';

export function groupFailures(items) {
  const groups = new Map();
  for (const f of items) {
    const kind = Object.hasOwn(kinds, f.kind) ? f.kind : 'other';
    const code = codeOf(f.reason);
    const server = kind === 'text' ? noHost : storedHost(f.server);
    const finalServer = kind === 'text' ? noHost : storedHost(f.finalServer);
    const stage = Object.hasOwn(stages, f.stage) ? f.stage : null;
    const attempts = count(f.attempts);
    const id = JSON.stringify([kind, code, server, finalServer, stage, attempts]);
    if (!groups.has(id)) groups.set(id, { kind, code, server, finalServer, stage, attempts, count: 0 });
    const group = groups.get(id);
    group.count++;
    if (Number.isSafeInteger(f.savedBefore) && f.savedBefore >= 0) {
      group.minSaved = Math.min(group.minSaved ?? f.savedBefore, f.savedBefore);
      group.maxSaved = Math.max(group.maxSaved ?? f.savedBefore, f.savedBefore);
    }
  }
  return [...groups.values()].sort((a,b) => b.count - a.count);
}

const count = n => Number.isSafeInteger(n) && n >= 0 ? n : 0;
function reportHeader({ version, os, browser, mode, problem, stage, run, groups = [] }, brief = false) {
  const platforms = { win: 'Windows', mac: 'macOS', linux: 'Linux', cros: 'ChromeOS', android: 'Android' };
  const rows = [
    '[키즈노트 다운로더 문제 신고]',
    '버전 ' + (/^\d+(\.\d+){0,3}$/.test(version) ? version : unknown),
    (Object.hasOwn(platforms, os) ? platforms[os] : '기타 OS') + ' · Chrome ' + (count(browser) || unknown),
    '작업 ' + (mode === 'album' ? '앨범' : '알림장')
  ];
  if (run) {
    const operation = { start: '일반 다운로드', resume: '이어받기', retry: '실패 파일 재시도' };
    if (Object.hasOwn(operation, run.operation)) rows[3] += ' · ' + operation[run.operation];
    if (!brief && Number.isSafeInteger(run.savedCount)) {
      rows.push('이번 실행 저장 ' + count(run.savedCount) + '개 · 기존 파일 ' + count(run.skipped) + '개');
    }
    if (!brief && count(run.missing)) rows.push('재시도 목록에서 찾지 못함 ' + run.missing + '개');
  }
  if (problem) {
    rows.push('작업 오류 · ' + stageLabel(stage) + ' · ' + codeOf(problem));
    if (stage === 'list' || stage === 'selection') rows.push('조회 서버 www.kidsnote.com');
  }
  if (groups.length) rows.push('실패 파일 ' + groups.reduce((n,g) => n + count(g.count), 0) + '개');
  return brief ? rows.slice(1) : rows;
}

function servers(g) {
  if (g.kind === 'text') return [];
  const request = storedHost(g.server);
  const final = storedHost(g.finalServer);
  return final === unknown || final === noHost || final === request ? [request] : [request, final];
}

export function composeReport(report) {
  const rows = reportHeader(report);
  const { groups = [] } = report;
  for (const g of groups) {
    const [server, finalServer] = servers(g);
    rows.push('', kindName(g.kind) + ' ' + count(g.count) + '개 · ' + stageLabel(g.stage) + ' · ' + codeOf(g.code));
    const info = [];
    if (count(g.attempts)) info.push('파일당 누적 실패 ' + g.attempts + '회');
    if (Number.isSafeInteger(g.minSaved)) {
      const range = g.minSaved === g.maxSaved ? '' : '~' + count(g.maxSaved);
      info.push('실패 전 저장 ' + count(g.minSaved) + range + '개');
    }
    if (info.length) rows.push(info.join(' · '));
    if (server) rows.push('요청 서버 ' + server);
    if (finalServer) rows.push('최종 서버 ' + finalServer);
  }
  return rows.join('\n');
}

// Count the encoded URI, never truncate a domain, error code or escape sequence.
const mailLimit = 1900;
export function mailDraft(address, report) {
  const full = composeReport(report);
  const base = 'mailto:' + address + '?subject=' + encodeURIComponent('[키즈노트 다운로더] 문제 신고 ' + report.version) + '&body=';
  const link = body => base + encodeURIComponent(body + '\n\n불편하셨던 점을 적어 주세요.\n');
  const fits = body => body.length <= mailLimit && link(body).length <= mailLimit;
  const result = (body, omitted = 0) => ({ href: link(body), body, full, omitted });
  if (fits(full)) return result(full);

  const header = reportHeader(report).slice(1).join('\n');
  const groups = report.groups || [];
  const stages = new Set(groups.map(g => stageLabel(g.stage)));
  const lines = groups.map(g => {
    const stage = stages.size === 1 ? '' : ' · ' + stageLabel(g.stage);
    const attempts = count(g.attempts) ? ' · 누적 ' + g.attempts + '회' : '';
    const host = servers(g).join(' → ');
    return kindName(g.kind) + ' ' + count(g.count) + '개' + stage + ' · ' + codeOf(g.code)
      + attempts + (host ? '\n' + host : '');
  });
  const compact = [header + (stages.size === 1 ? ' · ' + stageLabel(groups[0].stage) : ''), ...lines].join('\n');
  if (fits(compact)) return result(compact);

  // Merge differences in attempt counts and stage only in the shortest format.
  const groupsByError = new Map();
  for (const g of groups) {
    const label = kindName(g.kind) + ' ' + codeOf(g.code);
    const host = servers(g).join(' → ');
    if (!groupsByError.has(label)) groupsByError.set(label, new Map());
    const hosts = groupsByError.get(label);
    hosts.set(host, (hosts.get(host) || 0) + count(g.count));
  }
  const errors = [];
  const blocks = [];
  for (const [label, hosts] of groupsByError) {
    const details = [];
    for (const [host, n] of hosts) {
      const line = host ? host + (n > 1 ? ' ×' + n : '') : '×' + n;
      details.push(line);
      errors.push({label, line, n});
    }
    blocks.push([label, ...details].join('\n'));
  }
  const summary = [header, ...blocks].join('\n');
  if (fits(summary)) return result(summary);

  // Leave room for even a pair of 253-character hostnames and the omitted count.
  const rows = reportHeader(report, true);
  let omitted = groups.reduce((n,g) => n + count(g.count), 0);
  const note = n => '외 ' + n + '개 생략';
  let previous;
  for (const {label,line,n} of errors.sort((a,b) => b.n - a.n)) {
    const entry = previous === label ? line : label + '\n' + line;
    const rest = omitted === n ? [] : [note(omitted - n)];
    if (fits([...rows, entry, ...rest].join('\n'))) {
      rows.push(entry);
      previous = label;
      omitted -= n;
    }
  }
  if (omitted) rows.push(note(omitted));
  return result(rows.join('\n'), omitted);
}
