import test from 'node:test';
import assert from 'node:assert/strict';
import { makeAllowlist } from '../src/net-allowlist.mjs';

const ORIGIN = 'https://user.example.test';
const sub = makeAllowlist({ origin: ORIGIN, appPath: '/underwater-enhancer/', modelsPath: '/underwater-enhancer-models/' });
const root = makeAllowlist({ origin: 'http://127.0.0.1:8080', appPath: '/' });

const SUB_CASES = [
  // [url, expected, why]
  [ORIGIN + '/underwater-enhancer/index.html', true, 'app path'],
  [ORIGIN + '/underwater-enhancer/src/ui/app.mjs', true, 'app path nested'],
  [ORIGIN + '/underwater-enhancer-models/m/resolve/main/x.onnx', true, 'models path'],
  ['src/ui/app.mjs', false, 'relative to origin root resolves outside the app path'],
  [ORIGIN + '/other-project/app.js', false, 'other project on the same origin'],
  [ORIGIN + '/underwater-enhancerX/a.js', false, 'prefix without separator'],
  [ORIGIN + '/underwater-enhancer', false, 'app path without trailing slash is not inside it'],
  ['https://example.com/underwater-enhancer/index.html', false, 'other origin, same path'],
  ['http://user.example.test/underwater-enhancer/index.html', false, 'same host, other scheme (origin differs)'],
  ['//example.com/underwater-enhancer/a.js', false, 'protocol-relative to another host'],
  [ORIGIN + '/underwater-enhancer/../other-project/a.js', false, 'dot-dot escape'],
  [ORIGIN + '/underwater-enhancer/%2e%2e/other-project/a.js', false, 'encoded dot-dot escape'],
  ['https://user.example.test@example.com/underwater-enhancer/a.js', false, 'userinfo trick: host is example.com'],
  ['https://example.com@user.example.test/underwater-enhancer/a.js', false, 'userinfo present even though host matches'],
  ['https://example.com\\@user.example.test/underwater-enhancer/a.js', false, 'backslash trick'],
  ['data:text/plain,hello', false, 'data: URL'],
  ['blob:' + ORIGIN + '/1234-5678', false, 'blob: URL'],
  ['javascript:alert(1)', false, 'javascript: URL'],
  ['wss://user.example.test/underwater-enhancer/', false, 'websocket scheme'],
  ['ftp://user.example.test/underwater-enhancer/a', false, 'ftp scheme'],
  ['', false, 'empty string resolves to origin root, outside the app path'],
];

for (const [url, expected, why] of SUB_CASES) {
  test(`subpath allowlist: ${why}`, () => {
    const base = ORIGIN + '/underwater-enhancer/';
    // Relative strings are resolved against the app origin root (the check default), the others are absolute.
    const r = sub.check(url);
    assert.equal(r.ok, expected, `${url} -> ${JSON.stringify(r)}`);
    if (!expected) assert.ok(r.reason);
  });
}

test('relative URL resolved against a base inside the app is allowed', () => {
  assert.equal(sub.isAllowed('../src/a.mjs', ORIGIN + '/underwater-enhancer/css/app.css'), true);
  assert.equal(sub.isAllowed('../../other/a.mjs', ORIGIN + '/underwater-enhancer/css/app.css'), false);
});

test('root hosting: whole origin allowed, other origins and userinfo still blocked', () => {
  assert.equal(root.isAllowed('http://127.0.0.1:8080/src/a.mjs'), true);
  assert.equal(root.isAllowed('http://127.0.0.1:8081/src/a.mjs'), false);
  assert.equal(root.isAllowed('http://localhost:8080/src/a.mjs'), false);
  assert.equal(root.isAllowed('http://a@127.0.0.1:8080/src/a.mjs'), false);
  assert.equal(root.isAllowed('https://example.com/'), false);
});

test('accepts Request-like and URL-like inputs', () => {
  assert.equal(root.isAllowed({ url: 'http://127.0.0.1:8080/a' }), true);
  assert.equal(root.isAllowed({ url: 'https://example.com/a' }), false);
  assert.equal(root.isAllowed(new URL('http://127.0.0.1:8080/a')), true);
});
