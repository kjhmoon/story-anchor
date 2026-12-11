// 채팅방마다 저장 키를 따로 둔다. 한 방의 저장이 다른 방의 데이터를 덮어쓸 수 없다.
function roomKey(roomId) {
  return `room:${roomId}`;
}

async function loadMemories(roomId) {
  const key = roomKey(roomId);
  const result = await chrome.storage.local.get(key);
  return result[key] || [];
}

async function saveMemories(roomId, memories) {
  await chrome.storage.local.set({ [roomKey(roomId)]: memories });
}

// 처음 고른 원문(sourceText)이 같으면 같은 기억이다. 'added', 'removed', 'kept' 중 하나를 돌려준다.
async function toggleMemory(roomId, line) {
  const memories = await loadMemories(roomId);
  const saved = memories.find((memory) => memory.sourceText === line);

  if (!saved) {
    memories.push({
      id: crypto.randomUUID(),
      sourceText: line, // 처음 고른 원문. 수정하지 않는다.
      text: line, // 컨텍스트에 넣을 내용. 사용자가 수정할 수 있다.
      active: true,
      createdAt: Date.now(),
    });
    await saveMemories(roomId, memories);
    return 'added';
  }
  // 편집한 내용은 실수로 한 번 눌렀다고 사라지면 안 된다.
  if (saved.text !== saved.sourceText) return 'kept';
  await saveMemories(roomId, memories.filter((memory) => memory !== saved));
  return 'removed';
}

async function updateMemory(roomId, id, changes) {
  const memories = await loadMemories(roomId);
  const updated = memories.map((memory) => (memory.id === id ? { ...memory, ...changes } : memory));
  await saveMemories(roomId, updated);
}

async function removeMemory(roomId, id) {
  const memories = await loadMemories(roomId);
  await saveMemories(roomId, memories.filter((memory) => memory.id !== id));
}
