// 방 전환과 삽입 요청의 경계 조건. 다른 방의 기억이 섞이거나, 의도하지 않은 내용이 복사되지 않는지 본다.
module.exports = async function roomSwitchChecks(t) {
  const { check, sleep, top, evalIn, page, panel, clickAt, frame, rect, memories, text, goto } = t;

  const active = (id, line) => ({ id, sourceText: line, text: line, active: true, createdAt: 1 });
  const store = (room, list) => panel(`chrome.storage.local.set({'room:${room}':${JSON.stringify(list)}})`);
  const pushRoom = (room) => evalIn(top(), `history.pushState({},'','/ko/rooms/${room}')`);
  const mountFrame = () => evalIn(top(), 'mountFrame()');
  const clickDialogue = async () => {
    const box = await rect(page, `document.getElementById('s1')`);
    await clickAt(frame(), { x: box.l + 12, y: box.y });
  };
  const composer = () => page(`document.querySelector('textarea').value`);
  const clipboard = () => evalIn(top(), 'navigator.clipboard.readText()');
  const resetClipboard = () => evalIn(top(), `navigator.clipboard.writeText('untouched')`);

  async function openRoomA() {
    await goto('https://zeta-ai.io/ko/rooms/room-aaaa');
    await panel('chrome.storage.local.clear()');
    await sleep(500);
  }

  // 1. 주소는 B로 바뀌었는데 화면(iframe)은 아직 A인 순간에 클릭
  await openRoomA();
  await pushRoom('room-bbbb');
  await clickDialogue();
  check(
    'click on a stale frame saves to neither room',
    (await memories('room-aaaa')).length === 0 && (await memories('room-bbbb')).length === 0,
    JSON.stringify({ a: await memories('room-aaaa'), b: await memories('room-bbbb') }),
  );

  // 2. 패널은 아직 A를 보여주는데 채팅은 B로 바뀐 순간에 삽입
  await openRoomA();
  await store('room-bbbb', [active('b1', 'memory of room B')]);
  await pushRoom('room-bbbb');
  await mountFrame();
  await sleep(1500);
  await panel(`(roomId = 'room-aaaa', requestInsert())`);
  await sleep(700);
  check('stale panel cannot insert into another room', (await composer()) === '', JSON.stringify(await composer()));

  // 3. 채팅창이 응답하지 않는 동안 방을 옮김
  await openRoomA();
  await store('room-aaaa', [active('a1', 'memory of room A')]);
  await store('room-bbbb', [active('b1', 'memory of room B')]);
  await sleep(300);
  await resetClipboard();
  await evalIn(top(), `document.querySelector('iframe').remove()`);
  await panel('requestInsert()');
  await pushRoom('room-bbbb');
  await sleep(2800);
  check('room change cancels the pending clipboard copy', (await clipboard()) === 'untouched', JSON.stringify(await clipboard()));

  // 4. 넣을 기억이 없는데 입력창도 없을 때
  await openRoomA();
  await store('room-aaaa', [{ ...active('a1', 'inactive memory'), active: false }]);
  await resetClipboard();
  await page(`document.querySelector('[data-testid="composer-input-box"]').remove()`);
  await panel('requestInsert()');
  await sleep(700);
  check(
    'nothing selected: clipboard untouched, no success message',
    (await clipboard()) === 'untouched' && !(await text('.status')).includes('복사했'),
    JSON.stringify({ clipboard: await clipboard(), status: await text('.status') }),
  );

  // 5. 삽입 버튼 연속 요청
  await openRoomA();
  await store('room-aaaa', [active('a1', 'memory of room A')]);
  await sleep(300);
  await panel('(requestInsert(), requestInsert())');
  await sleep(700);
  check(
    'two quick insert requests: one block, success message kept',
    (await composer()).split('[스토리 설정 참고]').length === 2 && (await text('.status')).includes('입력창에 넣었'),
    JSON.stringify({ composer: await composer(), status: await text('.status') }),
  );

  // 6. 편집 중에 방을 옮김
  await openRoomA();
  await store('room-aaaa', [active('a1', 'memory of room A')]);
  await sleep(300);
  await panel(`(editing = { id: 'a1', draft: 'unsaved draft' }, render())`);
  await pushRoom('room-bbbb');
  await mountFrame();
  await sleep(1200);
  check(
    'room change while editing: draft dropped, both rooms unchanged',
    (await memories('room-aaaa'))[0].text === 'memory of room A' &&
      (await memories('room-bbbb')).length === 0 &&
      (await panel(`!panelRoot.querySelector('li textarea')`)),
  );

  // 7. 방을 옮긴 뒤 새 화면에서는 저장과 삽입이 정상 동작
  await clickDialogue();
  await panel('requestInsert()');
  await sleep(700);
  check(
    'after switching, the new room still saves and inserts',
    (await memories('room-bbbb')).length === 1 && (await composer()).includes('I hid the ring'),
    JSON.stringify({ b: await memories('room-bbbb'), composer: await composer() }),
  );
};
