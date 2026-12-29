// Non-list pages only check the account on an explicit extension request.
// Leave the user's page (including any unsaved edits) untouched.
(() => {
  const selection = globalThis.KidsnoteSelection;
  async function preview() {
    const response = await fetch('https://www.kidsnote.com/api/v1/me/info/', {
      credentials:'include', redirect:'error', cache:'no-store'
    });
    if (!response.ok) throw new Error('HTTP_' + response.status);
    const account = await response.json().catch(() => { throw new Error('INVALID_JSON_RESPONSE'); });
    const user = account?.user?.id ?? account?.user?.username;
    if (!user) throw new Error('HTTP_401');
    const rows = selection.readState(localStorage);
    const children = selection.children(account);
    const selected = selection.fromSavedState(account, rows)
      || (children.length === 1 && selection.forChild(children[0]));
    if (!selected) throw new Error('CHILD_SELECTION_REQUIRED');
    return {account:user, childId:selected.childId, enrollmentId:selected.enrollmentId,
      label:selection.displayName(account, selected)};
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.tab || message?.kind !== 'GET_KN_SELECTION') return;
    preview().then(info => respond({ok:true, info}), error => respond({ok:false, error:error.message}));
    return true;
  });
})();
