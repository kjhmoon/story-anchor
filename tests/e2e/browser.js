// 설치된 Chrome을 headless로 띄워 이 저장소의 확장 프로그램을 실제로 로드한다. 외부 패키지는 쓰지 않는다.
// zeta-ai.io와 frame.pingpong.ai 요청은 DevTools 프로토콜로 가로채 fixtures/의 가짜 페이지를 돌려주고,
// 그 밖의 주소는 찾을 수 없게 막는다. 실제 제타에는 접속하지 않는다.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const EXTENSION_DIR = path.resolve(__dirname, '../..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const DEFAULT_CHROME = {
  win32: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  linux: '/usr/bin/google-chrome',
};

function fixtureFor(url) {
  const name = new URL(url).host === 'frame.pingpong.ai' ? 'chat-frame.html' : 'zeta-page.html';
  return fs.readFileSync(path.join(__dirname, 'fixtures', name)).toString('base64');
}

async function launch() {
  const chromePath = process.env.CHROME_PATH || DEFAULT_CHROME[process.platform];
  if (!chromePath || !fs.existsSync(chromePath)) {
    throw new Error(`Chrome을 찾을 수 없습니다. CHROME_PATH 환경 변수로 실행 파일을 지정해 주세요. (${chromePath})`);
  }

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'story-anchor-e2e-'));
  const chrome = spawn(
    chromePath,
    [
      '--headless=new',
      '--remote-debugging-pipe',
      '--enable-unsafe-extension-debugging',
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-proxy-server',
      '--disable-background-networking',
      '--window-size=1600,1000',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
  );

  const waiting = new Map();
  const frames = [];
  const contexts = [];
  const errors = [];
  const dialog = { accept: true };
  let nextId = 1;
  let buffer = '';
  let topSession;

  function send(method, params = {}, sessionId) {
    const id = nextId++;
    chrome.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    return new Promise((resolve, reject) => waiting.set(id, { resolve, reject, method }));
  }

  function onMessage(message) {
    const { id, method, params, sessionId, error, result } = message;
    if (id) {
      const request = waiting.get(id);
      waiting.delete(id);
      return error ? request.reject(new Error(`${request.method}: ${error.message}`)) : request.resolve(result);
    }
    if (method === 'Fetch.requestPaused') {
      send(
        'Fetch.fulfillRequest',
        {
          requestId: params.requestId,
          responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
          body: fixtureFor(params.request.url),
        },
        sessionId,
      ).catch((cause) => errors.push(cause.message));
    }
    if (method === 'Target.attachedToTarget' && params.targetInfo.type === 'iframe') {
      frames.push(params.sessionId);
      send('Runtime.enable', {}, params.sessionId);
      send('Page.enable', {}, params.sessionId);
    }
    if (method === 'Page.javascriptDialogOpening') {
      send('Page.handleJavaScriptDialog', { accept: dialog.accept }, sessionId);
    }
    if (method === 'Runtime.executionContextCreated') contexts.push({ sessionId, ...params.context });
    if (method === 'Runtime.exceptionThrown') {
      errors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
    }
  }

  chrome.stdio[4].on('data', (data) => {
    buffer += data;
    let end;
    while ((end = buffer.indexOf('\0')) >= 0) {
      onMessage(JSON.parse(buffer.slice(0, end)));
      buffer = buffer.slice(end + 1);
    }
  });

  await send('Extensions.loadUnpacked', { path: EXTENSION_DIR });
  await send('Browser.grantPermissions', {
    origin: 'https://zeta-ai.io',
    permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  topSession = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await send('Runtime.enable', {}, topSession);
  await send('Page.enable', {}, topSession);
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] }, topSession);
  await send('Target.setAutoAttach', { autoAttach: true, flatten: true, waitForDebuggerOnStart: false }, topSession);

  // ---------- 도우미 ----------

  const top = () => topSession;
  const frame = () => frames[frames.length - 1];

  async function evalIn(sessionId, expression, contextId) {
    const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, contextId }, sessionId);
    if (response.exceptionDetails) {
      throw new Error(response.exceptionDetails.exception?.description || response.exceptionDetails.text);
    }
    return response.result.value;
  }

  // 확장 프로그램의 content script가 도는 격리 영역에서 실행한다.
  function isolated(sessionId, expression) {
    const context = [...contexts].reverse().find((each) => each.sessionId === sessionId && each.auxData.type === 'isolated');
    return evalIn(sessionId, expression, context.id);
  }

  const page = (expression) => evalIn(frame(), expression); // 채팅 iframe의 페이지
  const panel = (expression) => isolated(top(), expression); // 상위 페이지의 panel.js
  const content = (expression) => isolated(frame(), expression); // iframe의 content.js

  const mouse = (sessionId, type, x, y) =>
    send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 }, sessionId);
  const rect = (run, element) =>
    run(`(()=>{const r=${element}.getBoundingClientRect();return {l:r.left,r:r.right,t:r.top,b:r.bottom,x:r.left+r.width/2,y:r.top+r.height/2}})()`);

  async function drag(selector) {
    await page('getSelection().removeAllRanges()');
    const box = await rect(page, `document.querySelector('${selector}')`);
    await mouse(frame(), 'mousePressed', box.l + 1, box.y);
    for (let i = 1; i <= 8; i++) await mouse(frame(), 'mouseMoved', box.l + 1 + ((box.r - 2 - box.l) * i) / 8, box.y);
    await mouse(frame(), 'mouseReleased', box.r - 1, box.y);
    await sleep(300);
  }

  async function clickAt(sessionId, point) {
    await mouse(sessionId, 'mousePressed', point.x, point.y);
    await mouse(sessionId, 'mouseReleased', point.x, point.y);
    await sleep(400);
  }

  const q = (selector) => `panelRoot.querySelector('${selector}')`;
  const store = () => panel('chrome.storage.local.get(null)');

  return {
    send,
    sleep,
    top,
    frame,
    evalIn,
    page,
    panel,
    content,
    mouse,
    rect,
    drag,
    clickAt,
    dialog,
    errors,
    q,
    clickFrame: async (selector) => clickAt(frame(), await rect(page, `document.querySelector('${selector}')`)),
    clickPanel: async (element) => clickAt(top(), await rect(panel, element)),
    byText: (label) => `[...panelRoot.querySelectorAll('button')].find((b)=>b.textContent===${JSON.stringify(label)})`,
    text: (selector) => panel(`${q(selector)}.textContent`),
    memories: async (room) => (await store())[`room:${room}`] || [],
    selected: () => page('getSelection().toString()'),
    goto: async (url) => {
      await send('Page.navigate', { url }, top());
      await sleep(1800);
    },
    async close() {
      await send('Browser.close').catch(() => {});
      await sleep(800);
      chrome.kill();
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    },
  };
}

module.exports = { launch };
