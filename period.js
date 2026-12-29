export function restorePeriod(form) {
  if (['year', 'all', 'custom'].includes(form?.period)) return form.period;
  // Older saved forms can contain only the month filters.
  if (form?.filters?.fromYm || form?.filters?.toYm) return 'custom';
  return 'year';
}

export function yearRange(now = new Date()) {
  const ym = date => date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
  return { fromYm: ym(new Date(now.getFullYear(), now.getMonth() - 11, 1)), toYm: ym(now) };
}

export function validatePeriod({ fromYm = '', toYm = '' }) {
  const valid = value => typeof value === 'string' && (!value || /^20\d{2}-(0[1-9]|1[0-2])$/.test(value));
  if (!valid(fromYm) || !valid(toYm)) {
    throw new Error('연월을 YYYY-MM 형식으로 입력하세요. 월은 01~12만 가능합니다.');
  }
  if (fromYm && toYm && fromYm > toYm) {
    throw new Error('시작 월이 종료 월보다 늦습니다.');
  }
}
