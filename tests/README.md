# 로컬 테스트

저장소 최상위에서 실행합니다. 준비물은 Node.js 22.18 이상, Python 3.9 이상, OpenSSL, Playwright와 확장 프로그램을 지원하는 Chromium 또는 Chrome for Testing입니다. 시스템에 설치된 별도 실행 파일을 쓰려면 CHROMIUM_PATH와 OPENSSL 환경 변수로 위치를 지정합니다.

배포용 ZIP 생성에는 Python 표준 라이브러리만 필요합니다. 브라우저 테스트 의존성은 확장 프로그램에 포함되지 않습니다.

```sh
node tests/checks.mjs
python package.py
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node tests/run.cjs
```

브라우저 테스트는 임시 프로필과 루프백 HTTPS 서버를 사용합니다. 테스트용 호스트를 루프백으로 연결하며 외부 도메인 이름 해석을 차단합니다. 테스트용 인증서는 실행할 때 생성합니다. 실제 계정, 다운로드 기록, 메일 앱과 송금 기능을 사용하지 않습니다.

첫 번째 실행에서는 다운로드, 이어받기, 재시도, 신고 초안과 팝업 하단 링크를 확인합니다. 두 번째 실행에서는 가상 계정과 자녀 전환, 이전 작업 분리, 폴더 충돌, 중복 페이지, 월 경계, 세션 중단을 확인합니다. 팝업과 키즈노트 페이지의 상태창 캡처는 `tests/output/store-src`에 저장됩니다.

공개 소스에는 개인 송금 QR이 없습니다. 기본 테스트에서는 커피 링크가 숨겨지는지 확인합니다. 스토어 빌드로 테스트할 때는 저장소 밖에서 ZIP을 푼 다음 `KN_TEST_EXTENSION`을 해당 폴더의 절대 경로로 지정합니다.
