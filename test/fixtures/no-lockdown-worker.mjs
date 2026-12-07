// Test-only worker (never copied into the build; scripts/build.mjs ships only the names in SHIP). It does NOT import the lockdown,
// so a foreign fetch here is stopped by the service worker alone (design 14 negative test d).
self.onmessage = async () => {
  let result;
  try {
    const r = await fetch('https://example.com/');
    result = { reached: true, status: r.status };
  } catch (e) {
    result = { reached: false, error: String(e && e.message) };
  }
  self.postMessage({ type: 'fixture-result', result });
};
