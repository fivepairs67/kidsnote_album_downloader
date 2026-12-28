// Parent selection rules verified against Kidsnote's frontend (research/).
// Account data validates IDs; knState alone is not an account membership list.
globalThis.KidsnoteSelection = (() => {
  const id = value => /^[1-9]\d*$/.test(String(value ?? '')) ? String(value) : null;
  const children = account => Array.isArray(account?.children) ? account.children : [];
  const enrollments = child => (Array.isArray(child?.enrollment) ? child.enrollment : [])
    .filter(entry => id(entry?.id) && id(entry?.child) === id(child?.id));

  function readState(storage) {
    try {
      const rows = JSON.parse(storage.getItem('knState'));
      return Array.isArray(rows) ? rows : [];
    } catch { return []; }
  }

  function stateKey(rows) {
    return JSON.stringify(rows.map(row => [row?.id, row?.childId, row?.roleId]));
  }

  function forChild(child, roleId) {
    if (!id(child?.id)) return null;
    const entries = enrollments(child);
    const enrollment = String(roleId) === '-1' ? null
      : entries.find(entry => id(entry.id) === id(roleId))
        || entries.find(entry => entry.is_approved) || entries[0];
    return { childId: id(child.id), enrollmentId: enrollment ? id(enrollment.id) : '-1',
      classId: id(enrollment?.belong_to_class), centerId: id(enrollment?.center_id) };
  }

  function fromSavedState(account, rows) {
    if (account?.user?.type !== 'parent' || !account.user.username) return null;
    const matches = rows.filter(row => row?.id === account.user.username);
    if (matches.length !== 1) return null;
    const row = matches[0];
    // Kidsnote resolves a valid enrollment before childId, including conflicting IDs.
    const byRole = children(account).find(child => enrollments(child)
      .some(entry => id(entry.id) === id(row.roleId)));
    if (byRole) return forChild(byRole, row.roleId);
    const child = children(account).find(child => id(child.id) === id(row.childId));
    return child ? forChild(child, row.roleId) : null;
  }

  return { id, children, readState, stateKey, forChild, fromSavedState };
})();
