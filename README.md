# KJE의 작업실

- 홈페이지: https://kjelab.kr/
- 포트폴리오 편집 — https://kjelab.kr/#edit
- 작성자 관리실 — https://kjelab.kr/admin/
- 연락처: kjechem@naver.com

## 직접 편집하기

1. [포트폴리오 편집](https://kjelab.kr/#edit)에서 소개·홈페이지, 프로젝트, 글·사진, 짧은 주소 중 하나를 선택합니다. 해당 JSON 파일이 GitHub 웹 편집기로 열립니다. 별도 앱 설치는 필요 없습니다.
2. 저장소에 쓰기 권한이 있는 계정으로 로그인합니다. 바꿀 문구를 찾아 수정하고 큰따옴표, 쉼표, 중괄호와 대괄호를 확인합니다.
3. **Commit changes…**에서 변경 사항을 확인하고 `main`에 저장합니다. GitHub Pages 배포가 끝나면 홈페이지에서 결과를 확인합니다.

## 글·사진과 프로젝트

- 새 글은 `content/posts.json`의 `posts` 배열에 기존 글 한 개를 복사해서 추가합니다. 각 글은 쉼표로 구분하고 `id`는 중복되지 않는 값으로 바꿉니다. 기존 글의 `id`를 유지하면 기존 주소도 유지됩니다.
- [사진 올리기](https://github.com/maehwachem/maehwachem.github.io/upload/main/assets/uploads)로 저장한 사진은 `cover`에 `/assets/uploads/파일명.jpg` 형식으로 연결합니다. `cover_alt`에는 사진 설명을 적습니다.
- 프로젝트는 `content/projects.json`에서 해당 분류 안의 항목을 수정합니다. `links`가 비어 있으면 `status` 문구가 표시됩니다.
- `display_order`는 `manual`이면 배열 순서, `newest`이면 최근 게시일 순입니다. `date`는 연도-월-일 형식을 쓰며 `show_dates`가 `false`이면 날짜가 숨겨집니다.

## 접근과 공개 범위

편집 링크는 누구나 볼 수 있습니다. 운영 브랜치에 저장하려면 GitHub 저장소 쓰기 권한이 필요합니다. 홈페이지에는 로그인 정보나 쓰기 토큰을 저장하지 않습니다.

파일과 변경 이력은 공개됩니다. 개인 이메일과 학생 정보가 들어가지 않았는지 확인하고 사진의 위치 정보를 제거하세요. GitHub 이메일 설정의 **Keep my email addresses private**를 켜서 웹 커밋의 작성자 이메일을 보호하세요.

## 파일 구조

- `.pages.yml`: 이전 양식 편집기 설정 보관본
- `content/site.json`: 소개 제목과 항목, 탐구 소개, 관심과 연락처
- `content/projects.json`: 프로젝트와 링크
- `content/posts.json`: 글·사진 목록과 본문
- `assets/uploads/`: GitHub에서 올린 사진
- `assets/content.js`: 공개 콘텐츠 표시, 프로젝트·글 분류, 글 보기
- `admin/index.html`: 관리 시작 화면과 연결 안내

기본 배포는 `main` 루트의 GitHub Pages입니다. 별도 빌드나 데이터베이스가 필요 없습니다. 공개 페이지는 같은 사이트의 JSON을 읽습니다. 프로젝트와 소개를 읽지 못하면 최초 화면을 유지하고, 글을 읽지 못하면 다시 불러오기 안내를 표시합니다. 글 본문은 HTML 허용 목록으로 재구성해 스크립트와 이벤트 속성을 제거합니다.

기존 배터리·센서·면접 도구는 각각의 저장소에서 관리합니다. 이 홈페이지의 편집기는 링크와 소개를 관리하며 도구 자체의 코드를 수정하지 않습니다.

## 짧은 주소

`사이트주소/gas`처럼 짧은 주소로 수업 도구를 엽니다. 목록은 `/links/`에서 보고 복사할 수 있습니다.

- 목록 파일: `content/shortlinks.json` ([편집 화면](https://kjelab.kr/#edit)의 **짧은 주소**에서 수정)
- 동작 방식: 없는 경로로 들어오면 GitHub Pages가 `404.html`을 보여 주고, 이 페이지가 목록에서 첫 경로(key)를 찾아 사이트 안 주소(path)로 옮깁니다. 사이트 밖 주소로는 보내지 않습니다.
- `param`이 있는 항목은 두 번째 경로를 값으로 붙입니다. 예: `/ar/chojigo-nature` → `/science-tools/ar-photo/exhibit.html?ex=chojigo-nature`
- key에는 실제 폴더 이름(`admin`, `assets`, `content`, `links`)이나 다른 저장소 이름(`science-tools`, `interview-note`)을 쓰지 않습니다. 실제 경로가 먼저 열려 짧은 주소가 동작하지 않습니다.

## 하늘 관측실

- 주소: https://kjelab.kr/sky/
- 파일: `sky/index.html`, `sky/style.css`, `sky/app.js`, `sky/core.js`, `sky/worker.js`
- 낮의 태양·달, 밤의 달·행성·밝은 별, 월별 천문력을 제공합니다. 날짜·관측지·시각을 바꿀 수 있으며 모든 시각은 KST입니다.
- Astronomy Engine 2.1.19를 `sky/vendor/`에 포함해 브라우저에서 계산합니다. API 키, 별도 서버, 빌드 과정이 필요하지 않습니다. 별의 좌표와 기준 등급은 IAU 목록을 사용합니다.
- 출몰·위상 시각은 한국천문연구원 자료와 대조했습니다. 일월식은 선택한 장소에서 지평선 위에 있는 구간을 안내하며 날씨나 실제 시야는 반영하지 않습니다. 달의 근·원지점 시각은 근삿값입니다.
- 유성우는 출처를 확인한 날짜만 수록합니다. 현재 2026년 10월 오리온자리 유성우를 포함하며 해마다 자동 반복하지 않습니다.
- 검증: `node --test sky/tests/core.test.cjs`
- 관측 장비: https://kjelab.kr/sky/#telescope — 망원경 조립(AZ·EQ·돕소니언), 첫 관측·파인더 정렬·배율 계산, 쌍안경 준비·눈 간격·초점 조절, 두 장비의 구입 기준과 태양 관측 안전을 제공합니다. 기존 `#telescope`와 `#scope-*` 주소는 유지합니다.
- 장비·촬영 안내는 직접 제작한 SVG 그림 7편, 30개 장면으로 구성했습니다. 조립, 파인더 정렬, 쌍안경 준비·초점, 스마트망원경, 휴대폰 단독·접안 촬영을 각각 따라 볼 수 있습니다. 내용 검증에 사용한 참고 자료는 접힌 목록에 표시합니다.
- `sky/telescope.js`는 배율 계산, `sky/illustrated-guides.js`·CSS는 그림 안내를 담당합니다. 재생을 선택하면 8초마다 다음 장면으로 넘어가며 단계 직접 선택·이전·다음·일시 정지를 지원합니다. 다른 안내를 재생하거나 관측 탭·브라우저 탭을 떠나면 멈춥니다. 외부 플레이어·API 키·별도 서버는 필요 없습니다.
- 원본 도해는 `sky/guides/build_guides.py`로 직접 구성했습니다. `python sky/guides/build_guides.py`로 7개 SVG와 단계 문안 `guide-data.json`을 다시 만들 수 있습니다. 문안 변경 시 HTML의 그림 안내도 함께 갱신합니다. 모션 줄이기 설정에서는 장면 전환 효과를 생략합니다.
- 촬영·기록: https://kjelab.kr/sky/#photo — 은하수·별자리·행성·딥스카이별 화각과 촬영 방식, 휴대폰 단독/접안 촬영, 스마트망원경 촬영 안내를 제공합니다. 장비 안내의 `#scope-smart`에는 스마트망원경 준비와 구입 기준을 추가했습니다.
- `sky/photography.js`와 `sky/photography.css`는 센서 크기·초점거리 화각 비교 및 촬영 기록 TXT 다운로드를 담당합니다. 화각은 직선 투영의 기하학적 근삿값이며, 왜곡·크롭·접안 촬영은 반영하지 않습니다. 달 0.5°와 M31의 긴 쪽 3°를 비교용으로 사용합니다.
- 촬영 기록은 브라우저에서 파일로 만듭니다. 서버 전송·사진 업로드·자동 저장은 제공하지 않습니다. 기록 시각은 KST이고, 날짜·관측지 선택은 기존 관측 화면에 유지됩니다.


## 콩 연구소와 사이트 도구

상단 ‘콩 연구소’ 메뉴에서 기존 비공개 사무실을 같은 탭으로 엽니다. `assets/office-site-tools.js`는 지원하는 GPT 브라우저에 `kong_office_connection`과 `open_kong_office`를 제공합니다. 실제 업무 조회·접수·진행·결과 기록은 로그인한 연구소 페이지의 6개 도구에서 수행합니다. 이 공개 저장소에는 업무 자료나 인증정보를 보관하지 않습니다. 지원하지 않는 브라우저에서도 메뉴는 일반 링크로 동작합니다.
