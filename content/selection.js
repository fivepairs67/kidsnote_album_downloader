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

  // Display only labels from the selected account and enrollment.
  function displayName(account, info) {
    const child = children(account).find(entry => id(entry?.id) === info.childId);
    if (!child) return '';
    const registrations = Array.isArray(child.enrollment) ? child.enrollment : [];
    const matches = registrations.filter(row => {
      if (id(row?.child) !== info.childId) return false;
      if (info.enrollmentId != null) return id(row.id) === info.enrollmentId;
      const { center, class: classId } = info.defaultQuery || {};
      return (!center || id(row.center_id) === center)
        && (!classId || id(row.belong_to_class) === classId);
    });
    const row = matches.length === 1 ? matches[0] : null;
    const name = child.name || child.child_name || child.full_name;
    const center = info.enrollmentId === '-1' ? '추억보기'
      : row?.center_name || row?.center?.name || row?.belong_to_center?.name;
    return [name, center].filter(value => typeof value === 'string' && value.trim()).join(' · ');
  }

  return { id, children, readState, stateKey, forChild, fromSavedState, displayName };
})();
