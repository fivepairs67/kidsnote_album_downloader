export function validatePeriod({ fromYm = '', toYm = '' }) {
  const valid = value => typeof value === 'string' && (!value || /^20\d{2}-(0[1-9]|1[0-2])$/.test(value));
  if (!valid(fromYm) || !valid(toYm)) {
    throw new Error('연월을 YYYY-MM 형식으로 입력하세요. 월은 01~12만 가능합니다.');
  }
  if (fromYm && toYm && fromYm > toYm) {
    throw new Error('시작 월이 종료 월보다 늦습니다.');
  }
}
