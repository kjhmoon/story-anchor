// DOM과 저장소를 쓰지 않는 순수 함수만 둔다. Node에서 바로 테스트할 수 있다.

const CONTEXT_HEADER = '[스토리 설정 참고]';
const ACTION_HEADER = '[나의 행동 및 대사]';

// 여러 줄 대사는 줄바꿈을 남기고, 둘째 줄부터 들여써서 한 항목임을 보인다.
function toItem(text) {
  const lines = text.split('\n').map((line) => line.replace(/\s+/g, ' ').trim());
  return lines.filter(Boolean).join('\n  ');
}

// 활성화된 기억만 항목으로 나열한다. 없으면 빈 문자열이다.
function buildContext(memories) {
  const lines = memories
    .filter((memory) => memory.active)
    .map((memory) => toItem(memory.text))
    .filter((text) => text !== '')
    .map((text) => `- ${text}`);

  if (lines.length === 0) return '';
  return [CONTEXT_HEADER, ...lines].join('\n');
}

// 기존 입력은 바꾸지 않고, 그 앞에 붙일 문자열만 계산한다. 쓰던 대사는 구분자 아래에 놓인다.
function planInsertion(currentText, context, maxLength) {
  if (!context) return { ok: false, reason: 'empty' };
  if (currentText.includes(CONTEXT_HEADER)) return { ok: false, reason: 'duplicate' };

  // 사용자가 블록만 지우고 구분자를 남겼다면 구분자를 또 만들지 않는다.
  const separator = currentText.includes(ACTION_HEADER) ? '\n\n' : `\n\n${ACTION_HEADER}\n\n`;
  const prefix = context + separator;
  if (prefix.length + currentText.length > maxLength) return { ok: false, reason: 'too-long' };

  return { ok: true, prefix };
}

// 브라우저에는 module이 없으므로 이 줄은 테스트에서만 동작한다.
if (typeof module !== 'undefined') module.exports = { CONTEXT_HEADER, ACTION_HEADER, buildContext, planInsertion };
