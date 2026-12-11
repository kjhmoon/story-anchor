// 실행: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const { CONTEXT_HEADER, ACTION_HEADER, buildContext, planInsertion } = require('../src/prompt.js');

test('활성화된 기억만 넣고, 수정한 text를 쓴다', () => {
  const context = buildContext([
    { sourceText: '원문', text: '수정한 문장', active: true },
    { sourceText: '끈 기억', text: '끈 기억', active: false },
  ]);
  assert.strictEqual(context, `${CONTEXT_HEADER}\n- 수정한 문장`);
});

test('여러 줄 대사는 줄바꿈을 남기고 들여쓴다', () => {
  const context = buildContext([{ text: '가:  첫 줄\n\n 둘째 줄', active: true }]);
  assert.strictEqual(context, `${CONTEXT_HEADER}\n- 가: 첫 줄\n  둘째 줄`);
});

test('활성화된 기억이 없으면 삽입하지 않는다', () => {
  const context = buildContext([{ text: '끈 기억', active: false }]);
  assert.deepStrictEqual(planInsertion('작성 중', context, 5000), { ok: false, reason: 'empty' });
});

// 실제 코드처럼 prefix를 기존 입력 앞에 붙인 결과를 만든다.
function insert(currentText, context, maxLength = 5000) {
  const plan = planInsertion(currentText, context, maxLength);
  return plan.ok ? plan.prefix + currentText : plan.reason;
}

test('빈 입력창: 블록, 빈 줄, 구분자, 입력 공간 순서', () => {
  const context = buildContext([{ text: '가', active: true }, { text: '나', active: true }]);
  assert.strictEqual(insert('', context), `${CONTEXT_HEADER}\n- 가\n- 나\n\n${ACTION_HEADER}\n\n`);
});

test('쓰던 대사는 지우지 않고 구분자 아래에 둔다', () => {
  assert.strictEqual(insert('  안녕\n반가워 ', '블록'), `블록\n\n${ACTION_HEADER}\n\n  안녕\n반가워 `);
});

test('다시 삽입해도 블록과 구분자가 중복되지 않는다', () => {
  const once = insert('말', `${CONTEXT_HEADER}\n- 가`);
  assert.strictEqual(insert(once, `${CONTEXT_HEADER}\n- 가`), 'duplicate');
});

test('구분자만 남아 있으면 블록만 붙인다', () => {
  const left = `${ACTION_HEADER}\n\n말`;
  assert.strictEqual(insert(left, '블록'), `블록\n\n${left}`);
});

test('글자 수 제한과 같으면 넣고, 넘으면 넣지 않는다', () => {
  const length = insert('ab', 'cd').length;
  assert.strictEqual(planInsertion('ab', 'cd', length).ok, true);
  assert.deepStrictEqual(planInsertion('ab', 'cd', length - 1), { ok: false, reason: 'too-long' });
});
