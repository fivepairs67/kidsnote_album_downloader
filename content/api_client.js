// Shared by album/report content scripts in Chrome's isolated world.
globalThis.KidsnoteApi = (() => {
  function register({ version, resource, pingKind, infoKind }) {
    const selection = globalThis.KidsnoteSelection;
    const readState = () => selection.readState(typeof localStorage === 'undefined' ? null : localStorage);
    const apiPath = new RegExp(`^/api/${version}/children/(\\d+)/${resource}/?$`);
    const ownRequests = [];
    let latest = null;

    function parseApiUrl(raw) {
      try {
        const url = new URL(raw);
        if (url.username || url.password) return null;
        // The website calls kapi directly; older pages use the www /api proxy.
        // Observe both, but keep downloads on the existing same-origin proxy.
        let pathname;
        if (url.origin === 'https://www.kidsnote.com') pathname = url.pathname;
        else if (url.origin === 'https://kapi.kidsnote.com') pathname = `/api${url.pathname}`;
        else return null;
        const match = pathname.match(apiPath);
        if (!match) return null;
        const defaultQuery = Object.create(null);
        for (const [key, value] of url.searchParams) {
          if (['page', 'page_size', 'tz'].includes(key)) continue;
          // Preserve observed filters. Verified parent requests use the same child in path/query.
          defaultQuery[key] = value;
        }
        return { childId: match[1], baseUrl: `https://www.kidsnote.com${pathname}`,
          sampleUrl: url.href, defaultQuery };
      } catch { return null; }
    }

    function remember(entry) {
      const info = parseApiUrl(entry.name);
      if (!info) return;
      const startTime = entry.startTime;
      // A download/probe request is not evidence of a new selection in the page.
      if (ownRequests.some(request => request.url === entry.name
        && startTime >= request.start && startTime <= request.end)) return;
      if (!latest || startTime > latest.startTime) {
        latest = { info, startTime, stateKey: selection.stateKey(readState()) };
      }
    }

    function fromPage() {
      performance.getEntriesByType('resource').forEach(remember);
      return latest?.info || null;
    }

    fromPage();
    // The observer continues seeing requests after the page's timing buffer fills.
    if (typeof PerformanceObserver !== 'undefined') {
      const observer = new PerformanceObserver(list => list.getEntries().forEach(remember));
      observer.observe({ type: 'resource', buffered: true });
    }

    async function fetchJson(url, enrollmentId = null) {
      const request = { url: new URL(url).href, start: performance.now(), end: Infinity };
      ownRequests.push(request);
      try {
        const headers = enrollmentId == null ? {} : { 'X-ENROLLMENT': enrollmentId };
        const response = await fetch(request.url, { credentials: 'include', redirect: 'error', headers });
        if (!response.ok) return { ok: false, status: response.status };
        const text = await response.text();
        let json;
        try { json = JSON.parse(text); }
        catch { return { ok: false, status: response.status, error: 'INVALID_JSON_RESPONSE' }; }
        return { ok: response.ok, status: response.status, json };
      } finally {
        request.end = performance.now();
      }
    }

    function buildInfo(selected) {
      const id = selected.childId;
      return { childId: id, enrollmentId: selected.enrollmentId,
        baseUrl: `https://www.kidsnote.com/api/${version}/children/${id}/${resource}/`,
        sampleUrl: null, defaultQuery: { child: id } };
    }

    function candidate(account) {
      const observed = fromPage();
      const rows = readState();
      const selected = selection.fromSavedState(account, rows);
      if (selected) {
        // A stored selection can change without a network request (the site's cache).
        // Do not carry old child/class filters into a newly selected enrollment.
        const matches = observed?.childId === selected.childId
          && (observed.defaultQuery.child == null || observed.defaultQuery.child === selected.childId)
          && latest.stateKey === selection.stateKey(rows)
          && ['class', 'center'].every(key => selected.enrollmentId === '-1'
            || observed.defaultQuery[key] == null
            || observed.defaultQuery[key] === selected[`${key}Id`]);
        return matches ? { ...observed, enrollmentId: selected.enrollmentId } : buildInfo(selected);
      }
      const children = selection.children(account);
      const ids = children.map(child => selection.id(child?.id)).filter(Boolean);
      // Timing entries can survive a login change. Only use this account's children.
      if (observed && ids.includes(observed.childId)
        && (!observed.defaultQuery.child || ids.includes(observed.defaultQuery.child))) {
        return { ...observed, enrollmentId: null };
      }
      if (children.length === 1) {
        const onlyChild = selection.forChild(children[0]);
        if (onlyChild) return buildInfo(onlyChild);
      }
      return null;
    }

    // Display only labels from the selected account and enrollment.
    function displayName(account, info) {
      const child = selection.children(account).find(entry => selection.id(entry?.id) === info.childId);
      if (!child) return '';
      const registrations = Array.isArray(child.enrollment) ? child.enrollment : [];
      const matches = registrations.filter(row => {
        if (selection.id(row?.child) !== info.childId) return false;
        if (info.enrollmentId != null) return selection.id(row.id) === info.enrollmentId;
        const { center, class: classId } = info.defaultQuery || {};
        return (!center || selection.id(row.center_id) === center)
          && (!classId || selection.id(row.belong_to_class) === classId);
      });
      const row = matches.length === 1 ? matches[0] : null;
      const name = child.name || child.child_name || child.full_name;
      const center = info.enrollmentId === '-1' ? '추억보기'
        : row?.center_name || row?.center?.name || row?.belong_to_center?.name;
      return [name, center].filter(value => typeof value === 'string' && value.trim()).join(' · ');
    }

    async function getInfo() {
      const account = await fetchJson('https://www.kidsnote.com/api/v1/me/info/');
      if (!account.ok) throw new Error(account.error || `HTTP_${account.status}`);
      // Give initial list loading time when there is no verified stored selection.
      for (let attempt = 0; attempt < 10; attempt++) {
        if (fromPage() || selection.fromSavedState(account.json, readState())) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      for (let attempt = 0; attempt < 3; attempt++) {
        const info = candidate(account.json);
        if (!info) throw new Error('CHILD_SELECTION_REQUIRED: 선택한 자녀를 확인하지 못했습니다. 키즈노트 앨범/알림장 화면에서 대상 자녀와 기관을 다시 선택한 뒤 준비/연결하세요.');
        const accountId = account.json?.user?.id ?? account.json?.user?.username ?? null;
        const label = displayName(account.json, info);
        if (info.sampleUrl) return { ...info, account: accountId, label };
        const probe = await fetchJson(`${info.baseUrl}?page_size=1&tz=Asia%2FSeoul&child=${info.childId}`, info.enrollmentId);
        // If selection changed while probing, resolve it again before freezing the run.
        if (JSON.stringify(info) !== JSON.stringify(candidate(account.json))) continue;
        if (!probe.ok) throw new Error(probe.error || `HTTP_${probe.status}`);
        return { ...info, account: accountId, label };
      }
      throw new Error('CHILD_SELECTION_CHANGED: 자녀와 기관 선택이 변경되었습니다. 목록이 표시된 뒤 다시 준비/연결하세요.');
    }

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.kind === pingKind) {
        sendResponse({ ok: true, url: location.href });
        return;
      }
      if (message?.kind !== infoKind) return;
      (async () => {
        try {
          const info = await getInfo();
          sendResponse({ ok: true, info });
        } catch (error) {
          sendResponse({ ok: false, error: String(error?.message || error) });
        }
      })();
      return true;
    });
  }
  return { register };
})();
