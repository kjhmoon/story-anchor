// zeta-ai.io 상위 페이지에서 실행된다.
// 채팅 iframe의 주소에는 채팅방 ID가 없어서, 여기서 URL을 읽어 알려준다.

const FRAME_ORIGIN = 'https://frame.pingpong.ai';
const ROOM_PATH = /^\/(?:[a-z]{2}\/)?rooms\/([A-Za-z0-9-]+)/;

// 부를 때마다 URL을 다시 읽는다. 저장해 둔 값이 없으므로 방을 옮겨도 낡은 ID가 남지 않는다.
function currentRoomId() {
  return location.pathname.match(ROOM_PATH)?.[1] ?? null;
}

window.addEventListener('message', (event) => {
  if (event.origin !== FRAME_ORIGIN) return;
  if (event.data?.type !== 'story-anchor:room-request') return;
  if (typeof event.data.requestId !== 'string') return;
  if (!isFrameOfThisPage(event.source)) return;

  const { requestId } = event.data;
  const response = { type: 'story-anchor:room-response', requestId, roomId: currentRoomId() };
  event.source.postMessage(response, FRAME_ORIGIN);
});

function isFrameOfThisPage(source) {
  const frames = Array.from(document.querySelectorAll('iframe'));
  return frames.some((frame) => frame.contentWindow === source);
}
