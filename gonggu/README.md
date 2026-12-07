# 공구 장부 (gonggu)

친구·룸메이트와 즉석밥, 닭가슴살 등 공동 구매 물품의 **구매·소비·정산**을 휴대폰과 PC에서 실시간으로 함께 기록하는 정적 웹앱입니다.

- 별도 빌드 단계 없음 (순수 HTML/CSS/ES Modules)
- `firebase-config.js`가 비어 있으면 **로컬 모드(localStorage)**로 바로 체험/사용할 수 있습니다 (`#demo`로 샘플 데이터 확인).
- 여러 기기·친구와 실시간 동기화하려면 아래 단계에 따라 Firebase를 연결하세요.

---

## Firebase 연결 단계별 가이드 (약 5분)

### 1. Firebase 프로젝트 생성
1. [Firebase 콘솔](https://console.firebase.google.com/)에 접속해 **프로젝트 추가**를 누릅니다.
2. 프로젝트 이름(예: `gonggu-ledger`)을 입력하고 Google 애널리틱스는 꺼도 됩니다.

### 2. 웹 앱 등록 및 설정 복사
1. 프로젝트 개요 화면에서 **웹(`</>`)** 아이콘을 누릅니다.
2. 앱 닉네임(예: `gonggu-web`)을 입력하고 **앱 등록**을 누릅니다(Firebase Hosting은 체크하지 않습니다).
3. 화면에 표시되는 `const firebaseConfig = { ... };` 객체를 복사합니다.

### 3. `firebase-config.js`에 붙여넣기
이 폴더의 `firebase-config.js` 파일을 열어 `null`을 복사한 객체로 바꿉니다.

```js
export const firebaseConfig = {
  apiKey: "AIza...",
  authDomain: "your-project.firebaseapp.com",
  projectId: "your-project",
  storageBucket: "your-project.firebasestorage.app",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abcdef..."
};
```

### 4. Firestore 데이터베이스 생성 (`asia-northeast3` 서울)
1. 왼쪽 메뉴 **빌드 → Firestore Database** → **데이터베이스 만들기**를 누릅니다.
2. 위치(Location)에서 **`asia-northeast3` (서울)**을 선택합니다.
3. 보안 규칙은 일단 **프로덕션 모드**로 시작해 생성합니다.

### 5. 익명 인증(Anonymous Auth) 켜기
1. 왼쪽 메뉴 **빌드 → Authentication** → **시작하기**를 누릅니다.
2. **Sign-in method(로그인 방법)** 탭에서 **익명(Anonymous)**을 찾아 **사용 설정**을 켜고 저장합니다.

### 6. 승인된 도메인(Authorized Domains) 확인
1. **Authentication → Settings(설정) → 승인된 도메인**으로 이동합니다.
2. GitHub Pages 도메인(예: `leeseungsang.github.io`)이 없다면 **도메인 추가**로 등록합니다.
   *(로컬 테스트용 `localhost`는 기본 포함되어 있습니다.)*

### 7. Firestore 보안 규칙 붙여넣기
1. **Firestore Database → 규칙(Rules)** 탭으로 이동합니다.
2. 이 폴더의 `firestore.rules` 파일 내용을 **전체 복사해 붙여넣고 게시(Publish)**합니다.

### 8. 배포 및 친구에게 공유하기
1. 변경된 `gonggu/` 폴더를 GitHub Pages 저장소(`LeeSeungSang.github.io`)에 커밋·푸시합니다.
2. `https://leeseungsang.github.io/gonggu/`에 접속해 **새 공구방 만들기**로 방을 생성합니다.
3. 하단 **그룹** 탭에서 **초대 링크 공유 / 링크 복사 / QR 보기**로 친구에게 링크를 보냅니다.
   - 링크의 `#g=...` 해시 자체가 비밀키 역할을 하므로 아는 사람만 접속할 수 있습니다.
   - 카카오톡으로 열었을 때는 우측 하단 메뉴에서 **Safari / Chrome으로 열기** 후 **홈 화면에 추가**하면 앱처럼 편리하게 쓸 수 있습니다.

---

## 로컬 실행 및 테스트

```bash
# 1. 정산/재고 엔진 단위 테스트 (Node.js 20+)
node --test tests/

# 2. 로컬 미리보기 서버
python -m http.server 8000
# 브라우저에서 http://localhost:8000/#demo 접속
```
