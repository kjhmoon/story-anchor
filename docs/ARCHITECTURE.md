# 구조

## 두 개의 문서

```text
zeta-ai.io/{언어}/rooms/{roomId}            ← bridge.js, storage.js, prompt.js, panel.js (panel.css)
└─ iframe frame.pingpong.ai/v2/index.html   ← storage.js, prompt.js, content.js (styles.css)
```

채팅은 다른 도메인의 iframe 안에 있다. 패널은 채팅 바깥인 상위 페이지에 두고, 채팅 안에서는 클릭을 듣고 짧은 알림만 띄운다.

## 파일 역할

| 파일 | 역할 | 주요 함수 |
|---|---|---|
| `bridge.js` | 방 ID를 알려준다 | `currentRoomId()` |
| `panel.js` | 오른쪽 기억 패널 | `render()`, `syncRoom()` |
| `content.js` | 대사·묘사 클릭 저장, 저장 표시, 입력창 삽입 | `unitOf()`, `saveClickedUnit()`, `markSaved()`, `insertContext()` |
| `storage.js` | 방별 기억 읽기·추가·수정·삭제 | `loadMemories()`, `toggleMemory()`, `updateMemory()`, `removeMemory()` |
| `prompt.js` | 순수 함수 | `buildContext()`, `planInsertion()` |

파일은 manifest의 `js` 배열 순서로 같은 전역 범위에 로드된다.

## 흐름

1. **저장:** 클릭 → `unitOf()` (대사면 말풍선의 대사 전체, 묘사면 그 문단) → 방 ID 확인 → `toggleMemory()`
2. **반영:** 저장소가 바뀌면 패널 `render()`와 채팅의 `markSaved()`. 말풍선이 다시 그려지면 `MutationObserver`가 `markSaved()`를 부른다.
3. **삽입:** 패널 버튼 → 명령 → `buildContext()` → `planInsertion()` → 기존 입력 **앞에** `setRangeText` + `input` 이벤트 → 포커스와 커서를 끝으로 → 결과를 패널에 알림

## 문서 사이의 메시지

| 메시지 | 방향 | 값 |
|---|---|---|
| `room-request` / `room-response` | iframe ↔ 상위 | 방 ID |
| `insert` / `insert-result` | 상위 ↔ iframe | 결과 이름 |

저장한 글과 채팅 내용은 메시지로 보내지 않는다. 받는 쪽은 origin과 보낸 창을 확인한다. 다만 상위 페이지의 스크립트는 같은 창에서 명령을 보낼 수 있으므로, 명령은 해가 작은 것만 둔다.

## 데이터

키 `room:{roomId}`에 배열 하나를 저장한다.

| 필드 | 필요한 이유 |
|---|---|
| `id` | 수정·삭제 대상 지정 |
| `sourceText` | 처음 고른 원문. 같은 기억인지 비교하고 저장 표시를 맞춘다 |
| `text` | 컨텍스트에 넣는 문장 (수정 가능) |
| `active` | 삽입에 포함할지 여부 |
| `createdAt` | 저장한 순서와 시각 |

## 권한

`storage`와 두 도메인의 content script. `panel.css`는 `zeta-ai.io`에만 공개한다. 이 때문에 제타 페이지는 확장 프로그램의 설치 여부를 알 수 있다.

## 제타에 의존하는 지점 (유지보수 위험)

| 값 | 위치 |
|---|---|
| `/rooms/{id}` 경로 | `bridge.js` |
| `frame.pingpong.ai/v2/index.html` | `manifest.json`, `bridge.js`, `panel.js` |
| `[role="log"]`, `saved-room-messages` | `content.js` |
| `composer-input-box`, `textarea[name="message"]` | `content.js` |
| 말풍선 글 `.chat`, 문단 `<p>`, 묘사 `<em>` | `content.js`의 `unitOf()` |
| 이름 칸 `.min-w-0.flex-col.gap-1`, `span.caption1` | `content.js`의 `speakerOf()` |
| 채팅 폭 480px | `panel.js`의 `WIDE_SCREEN` |

공식 API가 아니어서 제타 업데이트로 깨질 수 있다.
