// 실행: node tests/e2e/run.js
// 가짜 페이지에서의 통과는 실제 제타에서의 통과를 뜻하지 않는다.
const { launch } = require('./browser.js');
const checks = require('./checks.js');
const roomSwitchChecks = require('./room-switch-checks.js');

(async () => {
  const browser = await launch();
  const results = [];
  const check = (name, ok, detail = '') => {
    results.push(ok);
    console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);
  };

  try {
    await checks({ ...browser, check });
    await roomSwitchChecks({ ...browser, check });
    check('no uncaught exceptions', browser.errors.length === 0, browser.errors.join('\n'));
  } catch (error) {
    check('harness finished', false, `${error.message}\n${browser.errors.join('\n')}`);
  } finally {
    await browser.close();
  }

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} passed`);
  process.exitCode = passed === results.length ? 0 : 1;
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
