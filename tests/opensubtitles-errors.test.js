const fs = require('fs');
const path = require('path');
const vm = require('vm');
const api = require('../src/opensubtitles-api.js');

const core = fs.readFileSync(path.join(__dirname, '../src/core.js'), 'utf8');
const i18nSource = core.slice(core.indexOf('  const I18N = {'), core.indexOf('  function createIcon('));
const formatSource = core.slice(core.indexOf('  function formatOpenSubtitlesError('), core.indexOf('  async function autoFindSubtitles('));

function createFormatter(lang = 'ru') {
  const context = vm.createContext({ uiLang: lang });
  vm.runInContext(
    i18nSource + '\nconst t = (key, ...args) => { const d = I18N[uiLang] || I18N.en; const v = d[key]; return typeof v === "function" ? v(...args) : v; };\n' + formatSource,
    context
  );
  return context.formatOpenSubtitlesError;
}

function mockGm(handler) {
  global.GM_xmlhttpRequest = (details) => handler(details);
}

afterEach(() => {
  delete global.GM_xmlhttpRequest;
});

test('maps 401 on search to invalid_key', async () => {
  mockGm(d => d.onload({ status: 401, responseText: JSON.stringify({ message: 'Invalid API key' }) }));
  await expect(api.search('bad', 'Matrix', 'en')).rejects.toMatchObject({
    code: 'invalid_key',
    stage: 'search',
    status: 401,
    serverMessage: 'Invalid API key'
  });
});

test('maps 403 on link and download stages separately', async () => {
  mockGm(d => d.onload({ status: 403, responseText: '{}' }));
  await expect(api.requestDownloadLink('k', 123)).rejects.toMatchObject({
    code: 'forbidden',
    stage: 'link',
    status: 403
  });

  mockGm(d => d.onload({ status: 403, response: new TextEncoder().encode('Forbidden').buffer }));
  await expect(api.fetchText('https://cdn.example/sub.srt')).rejects.toMatchObject({
    code: 'forbidden',
    stage: 'download',
    status: 403
  });
});

test('extracts quota resetTime and remaining from 406 response', async () => {
  mockGm(d => d.onload({
    status: 406,
    responseText: JSON.stringify({
      requests: 21,
      remaining: -1,
      message: 'Quota exceeded',
      reset_time: '11 hours and 05 minutes'
    })
  }));
  await expect(api.requestDownloadLink('k', 123)).rejects.toMatchObject({
    code: 'quota_exceeded',
    stage: 'link',
    status: 406,
    remaining: -1,
    resetTime: '11 hours and 05 minutes'
  });
});

test('extracts Retry-After header on 429 rate limit', async () => {
  mockGm(d => d.onload({
    status: 429,
    responseHeaders: 'Content-Type: application/json\r\nRetry-After: 5\r\n',
    responseText: '{}'
  }));
  await expect(api.search('k', 'Matrix', 'en')).rejects.toMatchObject({
    code: 'rate_limit',
    stage: 'search',
    status: 429,
    retryAfter: '5'
  });
});

test('maps 404, 503, network, and timeout errors', async () => {
  mockGm(d => d.onload({ status: 404, response: new ArrayBuffer(0) }));
  await expect(api.fetchText('https://cdn.example/missing.srt')).rejects.toMatchObject({
    code: 'not_found',
    stage: 'download'
  });

  mockGm(d => d.onload({ status: 503, responseText: 'Service Unavailable' }));
  await expect(api.search('k', 'Matrix', 'en')).rejects.toMatchObject({
    code: 'server_error',
    stage: 'search',
    status: 503
  });

  mockGm(d => d.onerror());
  await expect(api.search('k', 'Matrix', 'en')).rejects.toMatchObject({
    code: 'network',
    stage: 'search'
  });

  mockGm(d => d.ontimeout());
  await expect(api.requestDownloadLink('k', 123)).rejects.toMatchObject({
    code: 'timeout',
    stage: 'link'
  });
});

test('detects unexpected 200 responses across all stages', async () => {
  mockGm(d => d.onload({ status: 200, responseText: 'not-json' }));
  await expect(api.search('k', 'Matrix', 'en')).rejects.toMatchObject({
    code: 'invalid_response',
    stage: 'search'
  });

  mockGm(d => d.onload({ status: 200, responseText: JSON.stringify({ remaining: 0 }) }));
  await expect(api.requestDownloadLink('k', 123)).rejects.toMatchObject({
    code: 'quota_exceeded',
    stage: 'link'
  });

  mockGm(d => d.onload({ status: 200, responseText: JSON.stringify({ ok: true }) }));
  await expect(api.requestDownloadLink('k', 123)).rejects.toMatchObject({
    code: 'invalid_response',
    stage: 'link'
  });

  mockGm(d => d.onload({ status: 200, response: new TextEncoder().encode('   ').buffer }));
  await expect(api.fetchText('https://cdn.example/empty.srt')).rejects.toMatchObject({
    code: 'invalid_response',
    stage: 'download'
  });
});

test('formats localized RU/EN messages and flags key errors', () => {
  const formatRu = createFormatter('ru');
  const formatEn = createFormatter('en');

  expect(formatRu({ code: 'invalid_key', stage: 'search' })).toEqual({
    message: expect.stringContaining('API-ключ'),
    canChangeKey: true
  });
  expect(formatEn({ code: 'forbidden', stage: 'link' })).toEqual({
    message: expect.stringContaining('403'),
    canChangeKey: true
  });
  expect(formatRu({ code: 'forbidden', stage: 'download' })).toEqual({
    message: expect.stringContaining('Ссылка'),
    canChangeKey: false
  });
  expect(formatRu({ code: 'quota_exceeded', stage: 'link', resetTime: '2h' }).message).toContain('2h');
  expect(formatEn({ code: 'rate_limit', stage: 'search', retryAfter: '5' }).message).toContain('5s');
  expect(formatRu({ code: 'network', stage: 'download' }).message).toContain('скачивании');
  expect(formatEn({ code: 'invalid_response', stage: 'link' }).message).toContain('download link');
  expect(formatRu({ code: 'unknown', stage: 'search', status: 418 }).message).toContain('HTTP 418');
  expect(formatEn(new Error('boom')).message).toContain('Could not search subtitles');
});
