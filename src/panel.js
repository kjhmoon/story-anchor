// zeta-ai.io 상위 페이지에서 실행된다. 채팅 바깥 오른쪽에 기억 패널을 그린다.
// currentRoomId·FRAME_ORIGIN(bridge.js), 저장 함수(storage.js), buildContext(prompt.js)를 함께 쓴다.

const CHAT_FRAME = `iframe[src^="${FRAME_ORIGIN}/"]`;
const WIDE_SCREEN = 1120; // 480px 채팅 양옆에 300px 패널이 들어가는 너비
const ROOM_CHECK_MS = 500;
const FRAME_TIMEOUT_MS = 2000;

const INSERT_MESSAGES = {
  inserted: '입력창에 넣었어요. 바로 이어 쓰고 직접 전송해 주세요.',
  empty: '선택한 기억이 없어요.',
  duplicate: '입력창에 이미 기억 블록이 있어요.',
  'too-long': '입력 글자 수 제한을 넘어서 추가하지 않았어요.',
  'no-room': '채팅방이 바뀌었거나 확인되지 않아 넣지 않았어요.',
  'storage-error': '기억을 불러오지 못했어요. 페이지를 새로고침해 주세요.',
};

let roomId = null;
let isOpen = window.innerWidth >= WIDE_SCREEN;
let editing = null; // { id, draft }
let pending = null; // 응답을 기다리는 삽입 요청 { requestId, roomId, timer, timedOut }

// ---------- 화면 뼈대 ----------

// 사용자 글은 항상 textContent나 value로 넣는다. HTML로 해석되지 않는다.
function createElement(tag, props, ...children) {
  const element = Object.assign(document.createElement(tag), props);
  element.append(...children);
  return element;
}

function createButton(label, onClick, className = '') {
  const button = createElement('button', { type: 'button', textContent: label, className });
  button.addEventListener('click', onClick);
  return button;
}

const launcher = createButton('⚓ 기억', () => setOpen(true), 'launcher');
const countText = createElement('p', { className: 'count' });
const list = createElement('ul', {});
const emptyText = createElement('p', {
  className: 'empty',
  textContent: '대화에서 기억하고 싶은 대사를 클릭해 보세요.',
});
const statusText = createElement('p', { className: 'status', role: 'status' });
const insertButton = createButton('', requestInsert, 'primary');

const panel = createElement(
  'aside',
  {},
  createElement('header', {}, createElement('h2', { textContent: '⚓ Story Anchor' }), createButton('닫기', () => setOpen(false))),
  createElement('p', { className: 'hint', textContent: '대사를 누르면 말풍선의 대사가 함께, 묘사는 그 문단만 저장돼요. 다시 누르면 해제돼요.' }),
  countText,
  list,
  emptyText,
  statusText,
  insertButton,
);

const host = createElement('div', { hidden: true });
// closed Shadow DOM: 제타의 CSS와 섞이지 않고, 저장한 글이 페이지 스크립트에 바로 읽히지 않는다.
const panelRoot = host.attachShadow({ mode: 'closed' });
const stylesheet = createElement('link', { rel: 'stylesheet', href: chrome.runtime.getURL('src/panel.css') });
panelRoot.append(stylesheet, launcher, panel);
document.documentElement.append(host);

function updateView() {
  launcher.hidden = isOpen;
  panel.hidden = !isOpen;
}

function setOpen(open) {
  isOpen = open;
  updateView();
}

function showStatus(message) {
  statusText.textContent = message;
}

// ---------- 기억 목록 ----------

async function render() {
  const requested = roomId;
  let memories;
  try {
    memories = await loadMemories(requested);
  } catch {
    showStatus(INSERT_MESSAGES['storage-error']);
    return;
  }
  if (requested !== roomId) return; // 불러오는 사이에 방이 바뀌었다.

  const activeCount = memories.filter((memory) => memory.active).length;
  countText.textContent = `저장 ${memories.length}개 · 선택 ${activeCount}개`;
  list.replaceChildren(...memories.map(renderMemory));
  emptyText.hidden = memories.length > 0;
  insertButton.textContent = `선택한 기억 ${activeCount}개 입력창에 넣기`;
  insertButton.disabled = activeCount === 0;
}

function renderMemory(memory) {
  if (editing?.id === memory.id) return renderEditor(memory);

  const checkbox = createElement('input', { type: 'checkbox', checked: memory.active });
  checkbox.addEventListener('change', () => change(() => updateMemory(roomId, memory.id, { active: checkbox.checked })));

  const edit = createButton('편집', () => {
    editing = { id: memory.id, draft: memory.text };
    render();
  });
  const remove = createButton('삭제', () => {
    if (confirm('이 기억을 삭제할까요?')) change(() => removeMemory(roomId, memory.id));
  });

  return createElement(
    'li',
    {},
    createElement('label', {}, checkbox, createElement('span', { textContent: memory.text })),
    ...renderSource(memory),
    createElement('div', { className: 'actions' }, edit, remove),
  );
}

function renderEditor(memory) {
  const area = createElement('textarea', { value: editing.draft, rows: 6 });
  // 다시 그려져도 쓰던 글이 남도록 보관한다.
  area.addEventListener('input', () => (editing.draft = area.value));

  const save = createButton('저장', () => {
    const text = editing.draft.trim();
    if (!text) return showStatus('내용이 비어 있어요. 지우려면 삭제를 눌러 주세요.');
    editing = null;
    change(() => updateMemory(roomId, memory.id, { text }));
  });
  const cancel = createButton('취소', () => {
    editing = null;
    render();
  });

  return createElement('li', {}, area, ...renderSource(memory), createElement('div', { className: 'actions' }, save, cancel));
}

// 수정한 기억에만 처음 선택한 원문을 보여준다.
function renderSource(memory) {
  if (memory.text === memory.sourceText) return [];
  const summary = createElement('summary', { textContent: '원문 보기' });
  return [createElement('details', {}, summary, createElement('p', { textContent: memory.sourceText }))];
}

async function change(action) {
  try {
    await action();
    showStatus('');
  } catch {
    showStatus('저장하지 못했어요. 페이지를 새로고침해 주세요.');
  }
  render();
}

// ---------- 채팅 iframe과 통신 ----------

function sendToFrame(message) {
  document.querySelector(CHAT_FRAME)?.contentWindow.postMessage(message, FRAME_ORIGIN);
}

function requestInsert() {
  if (pending && !pending.timedOut) return; // 연속으로 누른 경우

  const request = { requestId: crypto.randomUUID(), roomId };
  pending = request;
  showStatus('');
  request.timer = setTimeout(() => {
    request.timedOut = true; // 채팅창이 응답하지 않을 때. 늦게 온 응답은 계속 받는다.
    copyToClipboard(request.roomId);
  }, FRAME_TIMEOUT_MS);
  sendToFrame({ type: 'story-anchor:insert', requestId: request.requestId, roomId: request.roomId });
}

function cancelInsert() {
  clearTimeout(pending?.timer);
  pending = null;
}

// 입력창에 넣지 못했을 때만 쓴다. 삽입으로 취급하지 않는다.
async function copyToClipboard(requestedRoomId) {
  try {
    const context = buildContext(await loadMemories(requestedRoomId));
    if (requestedRoomId !== currentRoomId()) return; // 그 사이에 방이 바뀌었으면 복사하지 않는다.

    const plan = planInsertion('', context, Infinity); // 입력창에 넣는 것과 같은 형식
    if (!plan.ok) return showStatus(INSERT_MESSAGES.empty);
    await navigator.clipboard.writeText(plan.prefix);
    showStatus('입력창에 넣지 못해 클립보드에 복사했어요.');
  } catch {
    showStatus('입력창에 넣지 못했고 복사도 실패했어요.');
  }
}

window.addEventListener('message', (event) => {
  if (event.origin !== FRAME_ORIGIN) return;
  if (event.source !== document.querySelector(CHAT_FRAME)?.contentWindow) return;

  if (event.data?.type !== 'story-anchor:insert-result') return;
  if (!pending || event.data.requestId !== pending.requestId) return; // 취소했거나 이전 요청의 응답

  const requestedRoomId = pending.roomId;
  cancelInsert();
  if (event.data.result === 'no-input') copyToClipboard(requestedRoomId);
  else showStatus(INSERT_MESSAGES[event.data.result] ?? '');
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && roomId && changes[roomKey(roomId)]) render();
});

// 제타는 새로고침 없이 방을 옮긴다. content script는 그 순간을 알 수 없어서 URL을 주기적으로 확인한다.
function syncRoom() {
  const next = currentRoomId();
  if (next === roomId) return;

  roomId = next;
  editing = null;
  cancelInsert();
  showStatus('');
  host.hidden = roomId === null;
  updateView();
  if (roomId) render();
}

syncRoom();
setInterval(syncRoom, ROOM_CHECK_MS);
