// 채팅 iframe 안에서 실행된다. 대사·묘사 클릭 → 저장(다시 클릭하면 해제), 저장 표시, 입력창 삽입을 담당한다.
// 패널은 상위 페이지(panel.js)에 있고, 패널에서는 내용 없는 명령만 온다.
// loadMemories, toggleMemory(storage.js)와 buildContext, planInsertion, ACTION_HEADER(prompt.js)를 먼저 불러온다.

const HOST_ORIGIN = 'https://zeta-ai.io';
// 저장된 대화 미리보기는 다른 대화의 메시지라서 제외한다.
const CHAT_LOG = '[role="log"]:not([data-testid="saved-room-messages"])';
const CHAT_INPUT = '[data-testid="composer-input-box"] textarea[name="message"]';
// 아래 세 class는 제타의 공개 코드에서 확인한 것이다. 바뀌면 저장이 안 되거나 이름이 빠진다.
const BUBBLE_TEXT = '.chat'; // 말풍선의 글을 담는 칸
const SPEAKER_COLUMN = '.min-w-0.flex-col.gap-1'; // 캐릭터와 내 말풍선에서 이름과 글을 감싸는 칸
const SPEAKER_NAME = ':scope > span.caption1, :scope > div > span.caption1';
const DEFAULT_MAX_LENGTH = 5000;
const ROOM_TIMEOUT_MS = 1000;
const CLICK_SLOP = 5; // 이보다 많이 움직였으면 클릭이 아니라 드래그(넘기기, 글 복사)로 본다.
const PREVIEW_LENGTH = 30;
const MARK_DELAY_MS = 200;
const TOGGLE_MESSAGES = {
  added: '⚓ 기억했어요',
  removed: '기억에서 뺐어요',
  kept: '편집한 기억은 남겨 뒀어요. 패널에서 삭제해 주세요',
};

const toast = document.createElement('div');

let pressedAt = null; // 마우스를 누른 위치
let toastTimer;
let markTimer = null;
let frameRoomId = null; // 이 iframe이 처음 확인한 방

// ---------- 채팅방 ID ----------

// 상위 페이지(bridge.js)에 묻는다. 확인할 수 없으면 null이다.
function requestRoomId() {
  const requestId = crypto.randomUUID();

  return new Promise((resolve) => {
    const timer = setTimeout(() => finish(null), ROOM_TIMEOUT_MS);

    function onMessage(event) {
      if (event.source !== window.parent || event.origin !== HOST_ORIGIN) return;
      if (event.data?.type !== 'story-anchor:room-response') return;
      if (event.data.requestId !== requestId) return;
      finish(typeof event.data.roomId === 'string' ? event.data.roomId : null);
    }

    function finish(roomId) {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve(roomId);
    }

    window.addEventListener('message', onMessage);
    window.parent.postMessage({ type: 'story-anchor:room-request', requestId }, HOST_ORIGIN);
  });
}

// 제타는 방마다 채팅 iframe을 새로 만들기 때문에, 처음 확인한 방에 고정한다.
// 주소는 다른 방으로 바뀌었는데 이 화면이 남아 있는 동안에는 null이라서 저장도 삽입도 하지 않는다.
async function frameRoom() {
  const roomId = await requestRoomId();
  frameRoomId ??= roomId;
  return roomId === frameRoomId ? roomId : null;
}

// ---------- 저장 단위 ----------

// 마크다운 기호가 있는 말풍선은 문단(p)으로 나뉘고, 없는 말풍선은 글자만 통째로 들어 있다.
function blocksOf(bubble) {
  const paragraphs = Array.from(bubble.querySelectorAll('p'));
  return paragraphs.length > 0 ? paragraphs : [bubble];
}

// *지문*은 <em>이 된다. 글자가 모두 em 안에 있는 문단은 행동·상황 묘사다.
function isNarration(block) {
  return Array.from(block.childNodes).every((node) => node.nodeName === 'EM' || !node.textContent.trim());
}

// 대사를 고르면 그 말풍선의 모든 대사가 한 단위다. 묘사와 서술은 고른 문단 하나가 한 단위다.
function unitOf(block) {
  const bubble = block.closest(BUBBLE_TEXT);
  const column = bubble.closest(SPEAKER_COLUMN); // 서술 메시지에는 없다.
  let blocks = [block];
  if (column && !isNarration(block)) {
    const dialogue = blocksOf(bubble).filter((each) => !isNarration(each));
    // 내가 보낸 메시지에 붙어 있던 기억 블록은 다시 저장하지 않는다.
    const header = dialogue.findIndex((each) => each.textContent.includes(ACTION_HEADER));
    blocks = dialogue.slice(header + 1);
  }

  const text = blocks.map((each) => each.textContent.trim()).filter(Boolean).join('\n');
  const speaker = speakerOf(column);
  return { blocks, line: speaker && text ? `${speaker}: ${text}` : text };
}

function speakerOf(column) {
  if (!column) return '';
  const name = column.querySelector(SPEAKER_NAME)?.textContent.trim();
  // 오른쪽 말풍선은 내 말이다. 이름이 표시되지 않으면 '나'로 적는다.
  return name || (column.classList.contains('items-end') ? '나' : '');
}

// ---------- 클릭 저장 ----------

// 말풍선의 글을 눌렀을 때만 { blocks, line }을 돌려준다.
function clickedUnit(target) {
  const bubble = target.closest(BUBBLE_TEXT);
  if (!bubble?.closest(CHAT_LOG) || target.closest('a, button')) return null;

  const block = target.closest('p') ?? bubble;
  if (!blocksOf(bubble).includes(block)) return null; // 문단 사이의 빈 곳
  return unitOf(block);
}

async function saveClickedUnit(event) {
  // detail은 연속 클릭 횟수다. 더블클릭이 저장 후 바로 해제하지 않게 첫 클릭만 받는다.
  if (event.button !== 0 || event.detail > 1) return;
  if (!pressedAt || Math.hypot(event.clientX - pressedAt.x, event.clientY - pressedAt.y) > CLICK_SLOP) return;
  // 선택 상태는 보지 않는다. 마지막 답변에서는 클릭해도 이전 선택이 풀리지 않아 저장이 막힌다.

  const line = clickedUnit(event.target)?.line;
  if (!line) return;

  const roomId = await frameRoom();
  if (!roomId) {
    showToast('채팅방을 확인할 수 없어 저장할 수 없어요.');
    return;
  }

  try {
    const result = await toggleMemory(roomId, line);
    const oneLine = line.replaceAll('\n', ' ');
    const preview = oneLine.length > PREVIEW_LENGTH ? `${oneLine.slice(0, PREVIEW_LENGTH)}…` : oneLine;
    showToast(`${TOGGLE_MESSAGES[result]}: ${preview}`);
  } catch {
    showToast('저장하지 못했어요. 페이지를 새로고침해 주세요.');
  }
}

// ---------- 저장 표시 ----------

async function markSaved() {
  const roomId = await frameRoom();
  const memories = roomId ? await loadMemories(roomId) : [];
  const saved = new Set(memories.map((memory) => memory.sourceText));

  for (const bubble of document.querySelectorAll(`${CHAT_LOG} ${BUBBLE_TEXT}`)) {
    for (const block of blocksOf(bubble)) {
      // class는 제타(React)가 다시 그릴 때 지워질 수 있어서 data 속성을 쓴다.
      block.toggleAttribute('data-story-anchor-saved', saved.has(unitOf(block).line));
    }
  }
}

// 채팅이 자주 바뀌므로 모아서 한 번만 다시 표시한다.
function scheduleMark() {
  markTimer ??= setTimeout(() => {
    markTimer = null;
    markSaved().catch(() => {});
  }, MARK_DELAY_MS);
}

// ---------- 입력창 삽입 ----------

// 결과 이름을 돌려준다. 안내 문구는 패널이 정한다.
async function insertContext(panelRoomId) {
  const roomId = await frameRoom();
  if (!roomId || roomId !== panelRoomId) return 'no-room'; // 패널이 다른 방을 보여주고 있으면 넣지 않는다.

  const context = buildContext(await loadMemories(roomId));
  const input = document.querySelector(CHAT_INPUT);
  if (!input || input.disabled) return 'no-input';

  const maxLength = input.maxLength > 0 ? input.maxLength : DEFAULT_MAX_LENGTH;
  const plan = planInsertion(input.value, context, maxLength);
  if (plan.ok) {
    input.setRangeText(plan.prefix, 0, 0);
    // 값만 바꾸면 제타(React)가 모른다. input 이벤트를 보내야 앱 상태에 반영된다.
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  // 이미 블록이 있을 때도 바로 이어 쓸 수 있게 한다.
  if (plan.ok || plan.reason === 'duplicate') moveCursorToEnd(input);
  return plan.ok ? 'inserted' : plan.reason;
}

function moveCursorToEnd(input) {
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  input.scrollTop = input.scrollHeight; // 커서가 있는 마지막 줄이 보이게 한다.
}

window.addEventListener('message', async (event) => {
  if (event.source !== window.parent || event.origin !== HOST_ORIGIN) return;
  if (event.data?.type !== 'story-anchor:insert') return;

  const { requestId, roomId } = event.data;
  const result = await insertContext(roomId).catch(() => 'storage-error');
  window.parent.postMessage({ type: 'story-anchor:insert-result', requestId, result }, HOST_ORIGIN);
});

// ---------- UI와 이벤트 ----------

function showToast(message) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.hidden = true), 3000);
}

toast.className = 'story-anchor-toast';
toast.setAttribute('role', 'status');
toast.hidden = true;
document.body.append(toast);

// 듣기만 하고 아무것도 막지 않는다. capture 단계라서 제타가 전파를 막아도 받는다.
window.addEventListener('pointerdown', (event) => (pressedAt = { x: event.clientX, y: event.clientY }), true);
window.addEventListener('click', saveClickedUnit, true);

// 저장 목록이 바뀌거나, 스크롤·답변 후보 전환으로 말풍선이 새로 그려지면 다시 표시한다.
chrome.storage.onChanged.addListener(scheduleMark);
new MutationObserver(scheduleMark).observe(document.body, { childList: true, subtree: true, characterData: true });
scheduleMark();
