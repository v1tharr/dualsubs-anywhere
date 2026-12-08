// ==UserScript==
// @name         Dual Subs Anywhere
// @namespace    https://github.com/v1tharr/dualsubs-anywhere
// @version      1.3.0
// @description  Overlay two subtitle tracks (e.g. English + Russian) on top of any HTML5 video, on any site
// @author       v1tharr
// @match        *://*/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_listValues
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      api.opensubtitles.com
// @connect      www.opensubtitles.com
// @run-at       document-idle
// @updateURL    https://raw.githubusercontent.com/v1tharr/dualsubs-anywhere/main/dist/dualsubs-anywhere.user.js
// @downloadURL  https://raw.githubusercontent.com/v1tharr/dualsubs-anywhere/main/dist/dualsubs-anywhere.user.js
// ==/UserScript==

// Storage adapter for the Tampermonkey/userscript build.
// Provides the same window.DualSubsStorage interface the core module expects.
// This file is concatenated into dist/dualsubs-anywhere.user.js by build.js —
// it is not loaded on its own (GM_* functions only exist in a userscript context).
(function () {
  window.DualSubsStorage = {
    get(key, callback) {
      const value = GM_getValue(key, null);
      callback(value);
    },
    set(key, value) {
      GM_setValue(key, value);
    }
  };
})();


// Pure parsing logic — no DOM access, so it can be unit tested directly
// (works both as a plain script tag in the extension and as a CommonJS
// module under Node/Vitest).

function parseSRT(text) {
  const blocks = text.replace(/^\uFEFF/, '') // strip BOM if present
    .replace(/\r/g, '')
    .trim()
    .split(/\n\n+/);

  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const timeLine = lines.find(l => l.includes('-->'));
    if (!timeLine) continue;

    const [startStr, endStr] = timeLine.split('-->').map(s => s.trim());
    const start = toSeconds(startStr);
    const end = toSeconds(endStr);
    const textLines = lines.slice(lines.indexOf(timeLine) + 1);
    const cueText = textLines.join('\n').replace(/<\/?[a-zA-Z][^>]*>/g, '').trim();
    if (!cueText) continue;

    cues.push({ start, end, text: cueText });
  }
  return cues;
}

function toSeconds(t) {
  // supports both "," and "." as the ms separator
  const m = t.match(/(\d+):(\d+):(\d+)[,.](\d+)/);
  if (!m) return 0;
  return (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) + (+m[4]) / 1000;
}

function parseVttTimestamp(value) {
  const match = value.match(/^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/);
  if (!match) return null;
  return Number(match[1] || 0) * 3600 + Number(match[2]) * 60 +
    Number(match[3]) + Number(match[4]) / 1000;
}

function parseVTT(text) {
  const blocks = text.replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split(/\n(?:[ \t]*\n)+/);
  const header = blocks.shift().split('\n')[0];
  if (!/^WEBVTT(?:[ \t].*)?$/.test(header)) return [];

  const entities = {
    amp: '&', lt: '<', gt: '>', nbsp: '\u00A0',
    lrm: '\u200E', rlm: '\u200F', quot: '"', apos: "'"
  };
  const cues = [];
  for (const block of blocks) {
    const lines = block.trim().split('\n');
    if (/^(?:NOTE(?:[ \t]|$)|STYLE[ \t]*$|REGION[ \t]*$)/.test(lines[0])) continue;
    const timingIndex = lines[0].includes('-->') ? 0 : 1;
    const timing = lines[timingIndex]?.match(/^(\S+)[ \t]+-->[ \t]+(\S+)(?:[ \t]+.*)?$/);
    if (!timing) continue;
    const start = parseVttTimestamp(timing[1]);
    const end = parseVttTimestamp(timing[2]);
    if (start === null || end === null || end <= start) continue;

    const cueText = lines.slice(timingIndex + 1).join('\n')
      .replace(/<\/?[a-zA-Z][^>]*>|<(?:\d{2,}:)?\d{2}:\d{2}\.\d{3}>/g, '')
      .replace(/&(amp|lt|gt|nbsp|lrm|rlm|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_, entity) => {
        if (entity[0] !== '#') return entities[entity];
        const code = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
        if (code === 0 || code > 0x10FFFF || (code >= 0xD800 && code <= 0xDFFF)) return '\uFFFD';
        return String.fromCodePoint(code);
      })
      .trim();
    if (cueText) cues.push({ start, end, text: cueText });
  }
  return cues;
}

function parseSubtitles(text, fileName = '') {
  if (/\.vtt$/i.test(fileName) || /^\uFEFF?WEBVTT(?:[ \t\r\n]|$)/.test(text)) {
    return parseVTT(text);
  }
  return parseSRT(text);
}

function findCue(cues, time) {
  for (const c of cues) {
    if (time >= c.start && time <= c.end) return c.text;
  }
  return '';
}

// Old Russian/CIS subtitle files are very often Windows-1251, not UTF-8.
// Try strict UTF-8 first (throws on invalid byte sequences); if that fails,
// fall back to windows-1251, which the browser's TextDecoder supports natively.
function decodeSubtitleBytes(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (e) {
    try {
      return new TextDecoder('windows-1251').decode(bytes);
    } catch (e2) {
      return new TextDecoder('utf-8').decode(bytes); // last resort, lossy
    }
  }
}

if (typeof window !== 'undefined') {
  window.DualSubs = window.DualSubs || {};
  window.DualSubs.parseSRT = parseSRT;
  window.DualSubs.parseVTT = parseVTT;
  window.DualSubs.parseSubtitles = parseSubtitles;
  window.DualSubs.toSeconds = toSeconds;
  window.DualSubs.findCue = findCue;
  window.DualSubs.decodeSubtitleBytes = decodeSubtitleBytes;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { parseSRT, parseVTT, parseSubtitles, toSeconds, findCue, decodeSubtitleBytes };
}


// Minimal ZIP reader — replaces JSZip entirely.
// Parses the central directory ourselves (simple, well-documented binary format)
// and decompresses entries using the browser's native DecompressionStream,
// instead of relying on a third-party pure-JS inflate implementation.
// Exposed as window.DualSubsZip for use by core.js.

(function () {
  'use strict';

  function listEntries(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);

    // End Of Central Directory record: scan backwards for its signature.
    // (comment field can be up to 65535 bytes, so search that far from the end)
    let eocd = -1;
    const searchStart = Math.max(0, bytes.length - 22 - 65535);
    for (let i = bytes.length - 22; i >= searchStart; i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd === -1) throw new Error('Not a valid zip file (end-of-central-directory not found)');

    const entryCount = view.getUint16(eocd + 10, true);
    const cdOffset = view.getUint32(eocd + 16, true);

    const entries = [];
    let p = cdOffset;
    for (let i = 0; i < entryCount; i++) {
      if (view.getUint32(p, true) !== 0x02014b50) {
        throw new Error('Corrupt central directory entry at index ' + i);
      }
      const method = view.getUint16(p + 10, true);
      const compSize = view.getUint32(p + 20, true);
      const uncompSize = view.getUint32(p + 24, true);
      const nameLen = view.getUint16(p + 28, true);
      const extraLen = view.getUint16(p + 30, true);
      const commentLen = view.getUint16(p + 32, true);
      const localOffset = view.getUint32(p + 42, true);
      const nameBytes = bytes.subarray(p + 46, p + 46 + nameLen);
      const name = new TextDecoder('utf-8').decode(nameBytes);
      const isDir = name.endsWith('/');

      entries.push({ name, method, compSize, uncompSize, localOffset, isDir });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return { entries, bytes, view };
  }

  async function readEntry(zipData, entry) {
    const { bytes, view } = zipData;
    const lp = entry.localOffset;
    if (view.getUint32(lp, true) !== 0x04034b50) {
      throw new Error('Corrupt local file header for "' + entry.name + '"');
    }
    const nameLen = view.getUint16(lp + 26, true);
    const extraLen = view.getUint16(lp + 28, true);
    const dataStart = lp + 30 + nameLen + extraLen;
    const dataBytes = bytes.subarray(dataStart, dataStart + entry.compSize);

    let outBytes;
    if (entry.method === 0) {
      // stored (no compression)
      outBytes = dataBytes;
    } else if (entry.method === 8) {
      // deflate — ZIP uses raw deflate streams (no zlib/gzip wrapper)
      if (typeof DecompressionStream === 'undefined') {
        throw new Error('This browser does not support DecompressionStream (needed to unzip deflate entries)');
      }
      const stream = new Blob([dataBytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      const buf = await new Response(stream).arrayBuffer();
      outBytes = new Uint8Array(buf);
    } else {
      throw new Error('Unsupported compression method (' + entry.method + ') for "' + entry.name + '"');
    }
    return window.DualSubs.decodeSubtitleBytes(outBytes);
  }

  window.DualSubsZip = { listEntries, readEntry };
})();


// OpenSubtitles REST API v1 client. Uses GM_xmlhttpRequest, not fetch() —
// a page-context fetch gets blocked by CORS on most sites.
(function () {
  'use strict';

  const API_BASE = 'https://api.opensubtitles.com/api/v1';

  class ApiError extends Error {
    constructor(message, details = {}) {
      super(message);
      this.name = 'OpenSubtitlesApiError';
      this.code = details.code || 'http_error';
      this.stage = details.stage || 'search';
      this.status = details.status ?? null;
      this.serverMessage = details.serverMessage || null;
      this.resetTime = details.resetTime || null;
      this.remaining = typeof details.remaining === 'number' ? details.remaining : null;
      this.retryAfter = details.retryAfter || null;
    }
  }

  function readResponseText(res) {
    if (typeof res?.responseText === 'string') return res.responseText;
    // fetchText requests arraybuffer; decode error body so JSON details aren't lost
    if (res?.response instanceof ArrayBuffer) {
      return new TextDecoder('utf-8').decode(new Uint8Array(res.response));
    }
    return '';
  }

  function extractServerMessage(body) {
    if (!body || typeof body !== 'object') return null;
    if (typeof body.message === 'string' && body.message.trim()) return body.message.trim();
    if (typeof body.error === 'string' && body.error.trim()) return body.error.trim();
    if (Array.isArray(body.errors)) {
      const joined = body.errors
        .map(item => (typeof item === 'string' ? item : item?.message))
        .filter(Boolean)
        .join(', ');
      if (joined) return joined;
    }
    return null;
  }

  function parseJsonSafely(text) {
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }

  function extractRetryAfter(headers) {
    if (typeof headers !== 'string') return null;
    const match = headers.match(/^retry-after:\s*([^\r\n]+)/im);
    return match ? match[1].trim() : null;
  }

  function mapHttpStatus(status) {
    if (status === 401) return 'invalid_key';
    if (status === 403) return 'forbidden';
    if (status === 406) return 'quota_exceeded';
    if (status === 429) return 'rate_limit';
    if (status === 404 || status === 410) return 'not_found';
    if (status === 400 || status === 422) return 'bad_request';
    if (status >= 500) return 'server_error';
    return 'http_error';
  }

  function gmRequest(details, stage) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        ...details,
        onload: (res) => {
          if (res.status >= 200 && res.status < 300) {
            resolve(res);
            return;
          }
          const body = parseJsonSafely(readResponseText(res));
          const serverMessage = extractServerMessage(body);
          reject(new ApiError(serverMessage || ('HTTP ' + res.status), {
            code: mapHttpStatus(res.status),
            stage,
            status: res.status,
            serverMessage,
            resetTime: body?.reset_time || body?.reset_time_utc || null,
            remaining: typeof body?.remaining === 'number' ? body.remaining : null,
            retryAfter: extractRetryAfter(res.responseHeaders)
          }));
        },
        onerror: () => reject(new ApiError('Network error', { code: 'network', stage })),
        ontimeout: () => reject(new ApiError('Request timed out', { code: 'timeout', stage }))
      });
    });
  }

  function parseApiJson(res, stage) {
    const text = readResponseText(res);
    const data = parseJsonSafely(text);
    if (!data || typeof data !== 'object') {
      throw new ApiError('Unexpected server response', {
        code: 'invalid_response',
        stage,
        status: res?.status ?? null
      });
    }
    return data;
  }

  // query: free-text title (from document.title, cleaned up by the caller)
  // languages: comma-separated ISO 639-1 codes, e.g. "en" or "ru"
  async function search(apiKey, query, languages) {
    const params = new URLSearchParams({ query, languages });
    const res = await gmRequest({
      method: 'GET',
      url: API_BASE + '/subtitles?' + params.toString(),
      headers: { 'Api-Key': apiKey },
      timeout: 15000
    }, 'search');
    const data = parseApiJson(res, 'search');
    if (!Array.isArray(data.data)) {
      throw new ApiError('Unexpected search response', {
        code: 'invalid_response',
        stage: 'search',
        status: res.status,
        serverMessage: extractServerMessage(data)
      });
    }
    return data.data.map(item => ({
      fileId: item.attributes?.files?.[0]?.file_id,
      releaseName: item.attributes?.release || item.attributes?.feature_details?.title || 'Untitled',
      language: item.attributes?.language,
      downloadCount: item.attributes?.download_count || 0
    })).filter(r => r.fileId);
  }

  async function requestDownloadLink(apiKey, fileId) {
    const res = await gmRequest({
      method: 'POST',
      url: API_BASE + '/download',
      headers: {
        'Api-Key': apiKey,
        'Content-Type': 'application/json'
      },
      data: JSON.stringify({ file_id: fileId }),
      timeout: 15000
    }, 'link');
    const data = parseApiJson(res, 'link');
    if (typeof data.link !== 'string' || !data.link) {
      const remaining = typeof data.remaining === 'number' ? data.remaining : null;
      const serverMessage = extractServerMessage(data);
      throw new ApiError(serverMessage || 'No download link in response', {
        code: remaining !== null && remaining <= 0 ? 'quota_exceeded' : 'invalid_response',
        stage: 'link',
        status: res.status,
        serverMessage,
        resetTime: data.reset_time || data.reset_time_utc || null,
        remaining
      });
    }
    return {
      link: data.link,
      remaining: data.remaining,
      requests: data.requests,
      resetTime: data.reset_time
    };
  }

  async function fetchText(url) {
    // arraybuffer, not text — decodeSubtitleBytes handles non-UTF-8 files
    const res = await gmRequest({ method: 'GET', url, responseType: 'arraybuffer', timeout: 20000 }, 'download');
    let text = '';
    if (res.response instanceof ArrayBuffer) {
      const bytes = new Uint8Array(res.response);
      if (typeof window !== 'undefined' && window.DualSubs && window.DualSubs.decodeSubtitleBytes) {
        text = window.DualSubs.decodeSubtitleBytes(bytes);
      } else {
        text = new TextDecoder('utf-8').decode(bytes);
      }
    } else if (typeof res.responseText === 'string') {
      text = res.responseText;
    }
    if (!text.trim()) {
      throw new ApiError('Empty subtitle file', {
        code: 'invalid_response',
        stage: 'download',
        status: res.status
      });
    }
    return text;
  }

  if (typeof window !== 'undefined') {
    window.DualSubsAPI = { search, requestDownloadLink, fetchText, ApiError };
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { search, requestDownloadLink, fetchText, ApiError };
  }
})();


// Shared core: finds <video> elements, overlays two subtitle tracks with a
// compact glassmorphism HUD, free Drag-and-Drop positioning, and auto-fade.
// Storage-agnostic — relies on window.DualSubsStorage, which each adapter
// (webext / userscript) sets up before this file runs.

(async function () {
  'use strict';

  if (window.__dualSubsInitialized) {
    console.log('[DualSubs] already initialized in this frame — skipping duplicate injection.');
    return;
  }
  window.__dualSubsInitialized = true;

  if (window.top === window) {
    window.addEventListener('message', (e) => {
      if (e.data?.type === 'dualsubs:get-site' && e.source) {
        e.source.postMessage({ type: 'dualsubs:site' }, '*');
      }
      if (e.data?.type === 'dualsubs:reload-site' &&
          GM_getValue('dualsubs:disabled-site:' + location.hostname, false)) {
        location.reload();
      }
    });
  }

  function getSiteHostname() {
    if (window.top === window) return location.hostname;

    return new Promise((resolve) => {
      const requestSite = () => {
        window.top.postMessage({ type: 'dualsubs:get-site' }, '*');
      };

      const finish = (hostname) => {
        clearInterval(retry);
        clearTimeout(timeout);
        window.removeEventListener('message', onMessage);
        resolve(hostname);
      };

      const onMessage = (e) => {
        if (e.source !== window.top || e.data?.type !== 'dualsubs:site') return;
        if (e.origin === 'null') return;
        finish(new URL(e.origin).hostname);
      };

      window.addEventListener('message', onMessage);
      const retry = setInterval(requestSite, 250);
      const timeout = setTimeout(() => finish(location.hostname), 2000);
      requestSite();
    });
  }

  const hostname = await getSiteHostname();
  const disabledKey = 'dualsubs:disabled-site:' + hostname;
  const disabled = GM_getValue(disabledKey, false);

  if (window.top === window) {
    const label = (disabled ? 'Enable on ' : 'Disable on ') + hostname;
    GM_registerMenuCommand(label, () => {
      if (disabled) {
        GM_deleteValue(disabledKey);
      } else {
        GM_setValue(disabledKey, true);
      }
      location.reload();
    });
  }

  if (!window.DualSubs) {
    console.error('[DualSubs] window.DualSubs is missing — srt-parser.js did not attach correctly. Aborting.');
    return;
  }
  const { parseSubtitles, findCue } = window.DualSubs;
  console.log('[DualSubs] core.js starting, zip reader available:', typeof window.DualSubsZip !== 'undefined',
    '| DecompressionStream supported:', typeof DecompressionStream !== 'undefined');
  const STORAGE_KEY = 'dualsubs:' + location.hostname + location.pathname + location.search;
  const API_KEY_STORAGE_KEY = 'dualsubs:opensubtitles-api-key';
  const UI_LANG_STORAGE_KEY = 'dualsubs:ui-lang';

  // The video is often inside a cross-origin player iframe, whose own title
  // is useless — ask the top frame for its title via postMessage instead.
  if (window.top === window) {
    window.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'dualsubs:get-title' && e.source) {
        e.source.postMessage({ type: 'dualsubs:title', title: document.title }, '*');
      }
    });
  }

  function getBestTitle() {
    if (window.top === window) {
      return Promise.resolve(guessTitleFromPage());
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = (title) => {
        if (done) return;
        done = true;
        window.removeEventListener('message', onMessage);
        resolve(title);
      };
      const onMessage = (e) => {
        if (e.data && e.data.type === 'dualsubs:title') {
          finish(cleanTitle(e.data.title));
        }
      };
      window.addEventListener('message', onMessage);
      window.top.postMessage({ type: 'dualsubs:get-title' }, '*');
      setTimeout(() => finish(guessTitleFromPage()), 500);
    });
  }

  function withTimeout(promise, ms, label) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(label + ' timed out after ' + (ms / 1000) + 's')), ms);
      promise.then(
        v => { clearTimeout(timer); resolve(v); },
        e => { clearTimeout(timer); reject(e); }
      );
    });
  }

  // ---------- inline SVG icons ----------
  const ICONS = {
    cc: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" aria-hidden="true"><rect x="2.5" y="4.5" width="19" height="15" rx="3" stroke="currentColor" stroke-width="1.75" opacity="0.85"/><rect x="6" y="9" width="10" height="2.4" rx="1.2" fill="#38BDF8"/><rect x="8" y="13" width="10" height="2.4" rx="1.2" fill="currentColor"/></svg>',
    folder: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
    clock: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    sliders: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2.2" fill="currentColor"/><circle cx="15" cy="17" r="2.2" fill="currentColor"/></svg>',
    upload: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V4"/><path d="m7 9 5-5 5 5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>',
    search: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    check: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>',
    trash: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    reset: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
    type: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7V5h16v2"/><path d="M12 5v14"/><path d="M9 19h6"/></svg>',
    minus: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 12h14"/></svg>',
    plus: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    grip: '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>',
    external: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 5h5v5"/><path d="M10 14 19 5"/><path d="M19 14v5H5V5h5"/></svg>',
    globe: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18"/><path d="M12 3a14 14 0 0 0 0 18"/></svg>',
    eyeOff: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.1A10.4 10.4 0 0 1 12 5c6 0 10 7 10 7a16.8 16.8 0 0 1-3.2 4.1"/><path d="M6.6 6.6C4.1 8.3 2 12 2 12s4 7 10 7a10.4 10.4 0 0 0 4.3-.9"/></svg>',
    ban: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg>',
    list: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1" fill="currentColor"/><circle cx="3.5" cy="12" r="1" fill="currentColor"/><circle cx="3.5" cy="18" r="1" fill="currentColor"/></svg>',
    key: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="4.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg>'
  };

  const I18N = {
    ru: {
      hideVideo: 'Скрыть для этого видео',
      hideVideoShort: 'Скрыть видео',
      hideVideoHint: 'Вернуть кнопку можно через Tampermonkey → Показать пропущенные видео. При смене источника видео скрытие сбрасывается.',
      restoreVideos: 'Показать пропущенные видео',
      restoreVideosShort: 'Вернуть видео',
      disableSite: 'Отключить на этом сайте',
      disableSiteShort: 'Выкл. на сайте',
      disableSiteConfirm: 'Отключить DualSubs на этом сайте? Включить обратно можно через меню Tampermonkey / Violentmonkey → Enable on … или «Исключённые сайты». Страница перезагрузится.',
      excludedSites: 'Исключённые сайты',
      excludedSitesShort: 'Исключения',
      noExcludedSites: 'Нет отключённых сайтов.',
      enableSite: 'Включить',
      exclusionsHint: 'Изменения применятся после обновления открытых страниц этих сайтов.',
      changeApiKey: 'Изменить API-ключ',
      ccTitle: 'Dual Subtitles (Alt+S)',
      close: 'Закрыть',
      langTitle: 'Сменить язык интерфейса (RU / EN)',
      tabSources: 'Источники',
      tabSync: 'Синхр.',
      tabAppearance: 'Вид',
      autoFind: 'Автопоиск',
      clearSubs: 'Очистить субтитры',
      notLoaded: 'Не загружено',
      resetOffset: 'Сбросить смещение в 0.0s',
      offsetUnit: 'с',
      timingKeysHint: (minus, plus) => `${minus}: −0.1 с · ${plus}: +0.1 с`,
      timingAdjusted: (slot, value) => `${slot}: смещение ${value} с`,
      fontSize: 'Размер шрифта',
      fontMinus: 'Уменьшить шрифт',
      fontPlus: 'Увеличить шрифт',
      showSubs: 'Показать субтитры',
      trackTop: 'Дорожка TOP',
      trackBottom: 'Дорожка BOTTOM',
      dragHint: 'Перетаскивайте субтитры за маркер при наведении или с зажатым Alt.',
      resetPos: 'Сбросить позиции',
      dragHandleTitle: (slot) => `Перетащить дорожку ${slot} (или Alt + клик по тексту)`,
      cancel: 'Отмена',
      save: 'Сохранить',
      search: 'Поиск',
      loading: 'Загрузка...',
      downloading: 'Скачивание...',
      fileReadError: (name) => `Не удалось прочитать файл: ${name}`,
      noCuesError: (name) => `В файле «${name}» не найдены строки субтитров — проверьте файл.`,
      subsLoaded: (slot, name) => `Субтитры ${slot} загружены: ${name}`,
      zipOpenError: (msg) => `Не удалось открыть zip: ${msg}`,
      zipReadError: 'Не удалось прочитать zip-файл с диска.',
      zipPickerTitle: (slot) => `Выберите файл субтитров (${slot})`,
      noSubtitlesInZip: 'В этом архиве не найдено файлов .srt или .vtt.',
      noCuesPickAnother: 'В этом файле нет строк субтитров — выберите другой.',
      entryReadError: (msg) => `Не удалось прочитать файл: ${msg}`,
      apiKeyTitle: 'API-ключ OpenSubtitles',
      apiKeyHint: 'Введите бесплатный API-ключ OpenSubtitles (opensubtitles.com → Consumers → API).',
      apiKeyLink: 'Получить ключ на OpenSubtitles',
      apiKeyPlaceholder: 'Вставьте API-ключ...',
      apiKeyEmpty: 'Введите API-ключ.',
      autoFindUnavailable: 'Автопоиск недоступен в этой сборке.',
      searchingToast: (q, l) => `Поиск на OpenSubtitles: «${q}» (${l})...`,
      noResultsToast: (q) => `По запросу «${q}» ничего не найдено. Попробуйте загрузить файл вручную.`,
      searchFailedToast: (msg) => `Ошибка поиска: ${msg}`,
      searchModalTitle: (slot) => `Автопоиск дорожки ${slot}`,
      searchPlaceholder: 'Название фильма / серии',
      langOther: 'Другой...',
      langOtherPlaceholder: 'Код ISO 639-1, например sv',
      langListLink: 'Полный список кодов языков',
      resultsTitle: (slot) => `Выберите результат (${slot})`,
      downloadsCount: (n) => `${n} скачиваний`,
      noCuesResult: 'В этом результате нет читаемых субтитров — выберите другой.',
      downloadsLeft: (rem, req) => `Осталось скачиваний на OpenSubtitles сегодня: ${rem}${typeof req === 'number' ? ' / ' + req : ''}`,
      downloadFailed: (msg) => `Ошибка: ${msg}`,
      errInvalidKey: 'Неверный или устаревший API-ключ OpenSubtitles. Проверьте или обновите ключ.',
      errForbiddenApi: 'Доступ к OpenSubtitles запрещён (403). Ключ мог быть отключён за неактивность — проверьте или смените ключ.',
      errForbiddenDownload: 'Ссылка на скачивание отклонена сервером (403). Попробуйте выбрать файл заново.',
      errQuotaReset: (reset) => `Исчерпан дневной лимит скачиваний OpenSubtitles. Сброс через: ${reset}.`,
      errQuota: 'Исчерпан дневной лимит скачиваний OpenSubtitles. Подождите обновления лимита.',
      errRateLimit: (retry) => `Слишком много запросов к OpenSubtitles.${retry ? ' Подождите ' + retry + 'с и повторите.' : ' Подождите пару секунд и повторите.'}`,
      errNotFoundFile: 'Файл субтитров не найден на сервере. Попробуйте другой вариант.',
      errNotFoundSearch: 'Сервис поиска OpenSubtitles не найден (404). Попробуйте позже.',
      errBadRequest: 'Некорректный запрос к OpenSubtitles. Проверьте название или код языка.',
      errServer: (status) => `Сервер OpenSubtitles временно недоступен (${status}). Повторите позже.`,
      errNetwork: (stage) => `Сетевая ошибка при ${stage}. Проверьте соединение и повторите.`,
      errTimeout: (stage) => `Превышено время ожидания при ${stage}. Повторите запрос.`,
      errInvalidSearch: 'Сервер вернул неожиданный ответ при поиске. Повторите попытку.',
      errInvalidLink: 'Сервер не вернул ссылку на скачивание. Попробуйте другой файл.',
      errInvalidDownload: 'Скачанный файл субтитров пуст или повреждён. Выберите другой вариант.',
      errGenericStatus: (stage, status) => `Не удалось ${stage} (HTTP ${status}). Повторите позже.`,
      errGeneric: (stage) => `Не удалось ${stage}. Повторите попытку.`,
      stageSearchPrep: 'поиске субтитров',
      stageLinkPrep: 'получении ссылки',
      stageDownloadPrep: 'скачивании файла',
      stageSearchVerb: 'найти субтитры',
      stageLinkVerb: 'получить ссылку на скачивание',
      stageDownloadVerb: 'скачать файл субтитров'
    },
    en: {
      hideVideo: 'Hide for this video',
      hideVideoShort: 'Hide video',
      hideVideoHint: 'Restore via Tampermonkey → Show skipped videos. Hiding resets when the video source changes.',
      restoreVideos: 'Show skipped videos',
      restoreVideosShort: 'Restore',
      disableSite: 'Disable on this site',
      disableSiteShort: 'Disable site',
      disableSiteConfirm: 'Disable DualSubs on this site? Enable it again via Tampermonkey / Violentmonkey → Enable on … or Excluded sites. The page will reload.',
      excludedSites: 'Excluded sites',
      excludedSitesShort: 'Excluded',
      noExcludedSites: 'No disabled sites.',
      enableSite: 'Enable',
      exclusionsHint: 'Reload open pages on these sites to apply changes.',
      changeApiKey: 'Change API key',
      ccTitle: 'Dual Subtitles (Alt+S)',
      close: 'Close',
      langTitle: 'Switch interface language (RU / EN)',
      tabSources: 'Sources',
      tabSync: 'Sync',
      tabAppearance: 'Style',
      autoFind: 'Auto-find',
      clearSubs: 'Clear subtitles',
      notLoaded: 'Not loaded',
      resetOffset: 'Reset offset to 0.0s',
      offsetUnit: 's',
      timingKeysHint: (minus, plus) => `${minus}: −0.1 s · ${plus}: +0.1 s`,
      timingAdjusted: (slot, value) => `${slot}: offset ${value} s`,
      fontSize: 'Font size',
      fontMinus: 'Decrease font size',
      fontPlus: 'Increase font size',
      showSubs: 'Show subtitles',
      trackTop: 'TOP track',
      trackBottom: 'BOTTOM track',
      dragHint: 'Drag subtitles using the hover handle or Alt + click on text.',
      resetPos: 'Reset positions',
      dragHandleTitle: (slot) => `Drag ${slot} track (or Alt + click text)`,
      cancel: 'Cancel',
      save: 'Save',
      search: 'Search',
      loading: 'Loading...',
      downloading: 'Downloading...',
      fileReadError: (name) => `Failed to read file: ${name}`,
      noCuesError: (name) => `No subtitle lines found in "${name}" — is this the right file?`,
      subsLoaded: (slot, name) => `${slot} subtitles loaded: ${name}`,
      zipOpenError: (msg) => `Failed to open zip: ${msg}`,
      zipReadError: 'Failed to read the zip file from disk.',
      zipPickerTitle: (slot) => `Pick a subtitle file (${slot})`,
      noSubtitlesInZip: 'No .srt or .vtt files found inside this zip.',
      noCuesPickAnother: 'No subtitle lines found in this file — pick another one.',
      entryReadError: (msg) => `Failed to read this file: ${msg}`,
      apiKeyTitle: 'OpenSubtitles API Key',
      apiKeyHint: 'Enter your free OpenSubtitles API key (opensubtitles.com → Consumers → API).',
      apiKeyLink: 'Get OpenSubtitles API key',
      apiKeyPlaceholder: 'Paste API key...',
      apiKeyEmpty: 'Please enter an API key.',
      autoFindUnavailable: 'Auto-find is not available in this build.',
      searchingToast: (q, l) => `Searching OpenSubtitles for "${q}" (${l})...`,
      noResultsToast: (q) => `No results found for "${q}". Try loading a file manually.`,
      searchFailedToast: (msg) => `Search failed: ${msg}`,
      searchModalTitle: (slot) => `Auto-find ${slot} track`,
      searchPlaceholder: 'Movie / episode title',
      langOther: 'Other...',
      langOtherPlaceholder: 'ISO 639-1 code, e.g. sv',
      langListLink: 'Full language code list',
      resultsTitle: (slot) => `Pick a result (${slot})`,
      downloadsCount: (n) => `${n} downloads`,
      noCuesResult: 'This result had no readable subtitle lines — pick another.',
      downloadsLeft: (rem, req) => `OpenSubtitles downloads left today: ${rem}${typeof req === 'number' ? ' / ' + req : ''}`,
      downloadFailed: (msg) => `Failed: ${msg}`,
      errInvalidKey: 'Invalid or expired OpenSubtitles API key. Please check or update your key.',
      errForbiddenApi: 'OpenSubtitles access forbidden (403). Your key may have been deactivated — please check or update it.',
      errForbiddenDownload: 'Download link was rejected by the server (403). Try selecting the subtitle again.',
      errQuotaReset: (reset) => `Daily OpenSubtitles download limit reached. Resets in: ${reset}.`,
      errQuota: 'Daily OpenSubtitles download limit reached. Please wait for the quota to reset.',
      errRateLimit: (retry) => `Too many requests to OpenSubtitles.${retry ? ' Wait ' + retry + 's and try again.' : ' Wait a few seconds and try again.'}`,
      errNotFoundFile: 'Subtitle file was not found on the server. Try another result.',
      errNotFoundSearch: 'OpenSubtitles search endpoint not found (404). Please try again later.',
      errBadRequest: 'Invalid OpenSubtitles request. Check the title or language code.',
      errServer: (status) => `OpenSubtitles server is temporarily unavailable (${status}). Try again later.`,
      errNetwork: (stage) => `Network error while ${stage}. Check your connection and try again.`,
      errTimeout: (stage) => `Request timed out while ${stage}. Please try again.`,
      errInvalidSearch: 'Server returned an unexpected response while searching. Please try again.',
      errInvalidLink: 'Server did not return a download link. Try another result.',
      errInvalidDownload: 'Downloaded subtitle file is empty or invalid. Pick another result.',
      errGenericStatus: (stage, status) => `Could not ${stage} (HTTP ${status}). Please try again.`,
      errGeneric: (stage) => `Could not ${stage}. Please try again.`,
      stageSearchPrep: 'searching subtitles',
      stageLinkPrep: 'requesting download link',
      stageDownloadPrep: 'downloading subtitle file',
      stageSearchVerb: 'search subtitles',
      stageLinkVerb: 'get download link',
      stageDownloadVerb: 'download subtitle file'
    }
  };

  function createIcon(name) {
    const span = document.createElement('span');
    span.className = 'ds-icon';
    span.innerHTML = ICONS[name] || '';
    return span;
  }

  // ---------- scoped modern dark theme CSS ----------
  function injectStyles() {
    if (document.getElementById('dualsubs-styles')) return;
    const style = document.createElement('style');
    style.id = 'dualsubs-styles';
    style.textContent = `
      .ds-ui, .ds-ui * {
        box-sizing: border-box;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      }

      .ds-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        line-height: 1;
      }

      /* Auto-fade state for HUD controls */
      .ds-hud-control {
        opacity: 1;
        transition: opacity 0.25s ease, transform 0.2s ease, background-color 0.15s ease, border-color 0.15s ease;
      }
      .ds-hud-control.ds-faded {
        opacity: 0 !important;
        pointer-events: none !important;
      }

      /* Toggle CC button */
      .ds-btn {
        position: fixed;
        z-index: 2147483647;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 32px;
        padding: 0 10px;
        background: rgba(18, 18, 18, 0.8);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 10px;
        color: #f4f4f5;
        font-size: 12px;
        font-weight: 600;
        letter-spacing: 0.02em;
        cursor: pointer;
        user-select: none;
        pointer-events: auto;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
      }
      .ds-btn:hover {
        background: rgba(32, 32, 36, 0.9);
        border-color: rgba(255, 255, 255, 0.16);
      }
      .ds-btn:active {
        transform: scale(0.96);
      }
      .ds-btn-dot {
        width: 6px;
        height: 6px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.28);
        transition: background-color 0.2s ease, box-shadow 0.2s ease;
      }
      .ds-btn.ds-active .ds-btn-dot {
        background: #60a5fa;
        box-shadow: 0 0 8px rgba(96, 165, 250, 0.75);
      }
      .ds-btn.ds-off {
        color: #a1a1aa;
      }

      /* Main HUD overlay panel */
      .ds-panel {
        position: fixed;
        z-index: 2147483647;
        width: 296px;
        background: rgba(18, 18, 18, 0.8);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 12px;
        color: #f4f4f5;
        font-size: 12.5px;
        line-height: 1.4;
        display: none;
        flex-direction: column;
        overflow: hidden;
        pointer-events: auto;
        box-shadow: 0 14px 40px rgba(0, 0, 0, 0.55);
      }
      .ds-panel.ds-open {
        display: flex;
      }

      .ds-panel-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 10px 12px 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.06);
      }
      .ds-panel-title {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 12.5px;
        font-weight: 600;
        color: #f4f4f5;
        letter-spacing: 0.01em;
      }
      .ds-lang-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        height: 22px;
        padding: 0 7px;
        margin-left: 4px;
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 7px;
        color: #d4d4d8;
        font-size: 10.5px;
        font-weight: 600;
        letter-spacing: 0.03em;
        cursor: pointer;
        user-select: none;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.1s ease;
      }
      .ds-lang-btn:hover {
        background: rgba(255, 255, 255, 0.14);
        border-color: rgba(255, 255, 255, 0.16);
        color: #ffffff;
      }
      .ds-lang-btn:active {
        transform: scale(0.95);
      }
      .ds-icon-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        padding: 0;
        border: 1px solid transparent;
        border-radius: 7px;
        background: transparent;
        color: #a1a1aa;
        cursor: pointer;
        transition: background-color 0.15s ease, color 0.15s ease, transform 0.1s ease;
      }
      .ds-icon-btn:hover {
        background: rgba(255, 255, 255, 0.08);
        color: #f4f4f5;
      }
      .ds-icon-btn:active {
        transform: scale(0.92);
      }

      /* Segmented tab bar */
      .ds-tabs {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 4px;
        padding: 8px 10px 0;
      }
      .ds-tab {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        padding: 6px 6px;
        border: 1px solid transparent;
        border-radius: 8px;
        background: transparent;
        color: #a1a1aa;
        font-size: 11.5px;
        font-weight: 500;
        cursor: pointer;
        transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
        white-space: nowrap;
      }
      .ds-tab:hover {
        color: #e4e4e7;
        background: rgba(255, 255, 255, 0.05);
      }
      .ds-tab.ds-tab-active {
        color: #f4f4f5;
        background: rgba(255, 255, 255, 0.11);
        border-color: rgba(255, 255, 255, 0.08);
      }

      /* Panel body */
      .ds-panel-body {
        padding: 10px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .ds-panel-body::-webkit-scrollbar,
      .ds-modal-list::-webkit-scrollbar {
        width: 5px;
      }
      .ds-panel-body::-webkit-scrollbar-thumb,
      .ds-modal-list::-webkit-scrollbar-thumb {
        background: rgba(255, 255, 255, 0.16);
        border-radius: 999px;
      }

      .ds-tab-pane {
        display: none;
        flex-direction: column;
        gap: 8px;
      }
      .ds-tab-pane.ds-pane-active {
        display: flex;
      }

      /* Cards inside HUD */
      .ds-card {
        background: rgba(255, 255, 255, 0.035);
        border: 1px solid rgba(255, 255, 255, 0.06);
        border-radius: 10px;
        padding: 9px 10px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .ds-card-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .ds-badge {
        display: inline-flex;
        align-items: center;
        padding: 2px 6px;
        border-radius: 5px;
        background: rgba(255, 255, 255, 0.08);
        color: #e4e4e7;
        font-size: 10px;
        font-weight: 700;
        letter-spacing: 0.05em;
        text-transform: uppercase;
        flex-shrink: 0;
      }
      .ds-file-status {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 11px;
        color: #71717a;
        min-width: 0;
        overflow: hidden;
      }
      .ds-file-status.ds-loaded {
        color: #93c5fd;
      }
      .ds-file-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .ds-btn-group {
        display: flex;
        gap: 6px;
      }
      .ds-btn-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 6px;
      }
      .ds-btn-grid .ds-action-btn {
        min-width: 0;
        padding: 0 8px;
        font-size: 11px;
      }
      .ds-btn-grid .ds-action-btn > span:last-child {
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .ds-action-btn {
        flex: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        height: 30px;
        padding: 0 10px;
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.06);
        color: #e4e4e7;
        font-size: 11.5px;
        font-weight: 500;
        cursor: pointer;
        transition: background-color 0.15s ease, border-color 0.15s ease, transform 0.1s ease;
        white-space: nowrap;
      }
      .ds-action-btn:hover {
        background: rgba(255, 255, 255, 0.12);
        border-color: rgba(255, 255, 255, 0.15);
        color: #ffffff;
      }
      .ds-action-btn:active {
        transform: scale(0.97);
      }
      .ds-action-btn.ds-danger {
        color: #fca5a5;
        background: rgba(239, 68, 68, 0.08);
        border-color: rgba(239, 68, 68, 0.18);
      }
      .ds-action-btn.ds-danger:hover {
        background: rgba(239, 68, 68, 0.16);
        border-color: rgba(239, 68, 68, 0.32);
        color: #fecaca;
      }

      /* Compact numeric stepper for Sync tab */
      .ds-stepper {
        display: grid;
        grid-template-columns: 38px 36px 1fr 36px 38px;
        gap: 4px;
        align-items: center;
      }
      .ds-step-btn {
        height: 28px;
        padding: 0;
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 7px;
        background: rgba(255, 255, 255, 0.06);
        color: #e4e4e7;
        font-size: 11px;
        font-weight: 500;
        cursor: pointer;
        transition: background-color 0.15s ease, transform 0.1s ease;
      }
      .ds-step-btn:hover {
        background: rgba(255, 255, 255, 0.14);
        color: #fff;
      }
      .ds-step-btn:active {
        transform: scale(0.95);
      }
      .ds-stepper-input-wrap {
        position: relative;
        display: flex;
        align-items: center;
      }
      .ds-stepper-input {
        width: 100%;
        height: 28px;
        padding: 0 16px 0 6px;
        border: 1px solid rgba(255, 255, 255, 0.1);
        border-radius: 7px;
        background: rgba(0, 0, 0, 0.35);
        color: #f4f4f5;
        font-size: 12px;
        font-weight: 600;
        text-align: center;
        outline: none;
        font-variant-numeric: tabular-nums;
      }
      .ds-stepper-input:focus {
        border-color: rgba(255, 255, 255, 0.28);
        background: rgba(0, 0, 0, 0.5);
      }
      .ds-stepper-unit {
        position: absolute;
        right: 6px;
        font-size: 10.5px;
        color: #71717a;
        pointer-events: none;
      }

      /* Appearance tab: range slider & toggles */
      .ds-slider-row {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .ds-range {
        flex: 1;
        -webkit-appearance: none;
        appearance: none;
        height: 4px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.14);
        outline: none;
        cursor: pointer;
      }
      .ds-range::-webkit-slider-thumb {
        -webkit-appearance: none;
        appearance: none;
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background: #f4f4f5;
        border: 2px solid #18181b;
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
        cursor: pointer;
        transition: transform 0.12s ease;
      }
      .ds-range::-webkit-slider-thumb:hover {
        transform: scale(1.15);
      }
      .ds-range::-moz-range-thumb {
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background: #f4f4f5;
        border: 2px solid #18181b;
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5);
        cursor: pointer;
      }
      .ds-pill-value {
        font-size: 11px;
        font-weight: 600;
        color: #e4e4e7;
        background: rgba(255, 255, 255, 0.08);
        padding: 2px 7px;
        border-radius: 6px;
        font-variant-numeric: tabular-nums;
      }

      .ds-toggle-list {
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .ds-toggle-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 6px 4px;
        border-radius: 8px;
        cursor: pointer;
        user-select: none;
        transition: background-color 0.15s ease;
      }
      .ds-toggle-row:hover {
        background: rgba(255, 255, 255, 0.04);
      }
      .ds-toggle-label {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 12px;
        color: #e4e4e7;
      }
      .ds-kbd {
        font-size: 10px;
        padding: 1px 5px;
        border-radius: 4px;
        background: rgba(255, 255, 255, 0.07);
        border: 1px solid rgba(255, 255, 255, 0.08);
        color: #a1a1aa;
      }
      .ds-switch {
        position: relative;
        width: 34px;
        height: 19px;
        flex-shrink: 0;
      }
      .ds-switch input {
        opacity: 0;
        width: 0;
        height: 0;
        position: absolute;
      }
      .ds-switch-track {
        position: absolute;
        inset: 0;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.14);
        border: 1px solid rgba(255, 255, 255, 0.08);
        transition: background-color 0.2s ease, border-color 0.2s ease;
      }
      .ds-switch-track::after {
        content: '';
        position: absolute;
        top: 2px;
        left: 2px;
        width: 13px;
        height: 13px;
        border-radius: 50%;
        background: #d4d4d8;
        transition: transform 0.2s ease, background-color 0.2s ease;
      }
      .ds-switch input:checked + .ds-switch-track {
        background: #f4f4f5;
        border-color: #f4f4f5;
      }
      .ds-switch input:checked + .ds-switch-track::after {
        transform: translateX(15px);
        background: #111113;
      }

      .ds-hint {
        font-size: 11px;
        color: #71717a;
        line-height: 1.35;
      }

      /* Subtitle overlay & Drag-and-Drop */
      .ds-sub-wrap {
        position: fixed;
        pointer-events: none;
        z-index: 2147483646;
        overflow: visible;
      }
      .ds-track {
        position: absolute;
        transform: translate(-50%, -50%);
        max-width: 90%;
        pointer-events: auto;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .ds-track.ds-track-hidden {
        visibility: hidden;
        pointer-events: none;
      }
      .ds-sub-text {
        color: #ffffff;
        background: rgba(0, 0, 0, 0.68);
        padding: 4px 12px;
        border-radius: 6px;
        line-height: 1.35;
        text-align: center;
        text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
        white-space: pre-line;
        border: 1px solid transparent;
        transition: border-color 0.15s ease, background-color 0.15s ease;
      }
      .ds-sub-wrap.ds-alt-held .ds-sub-text {
        cursor: grab;
        border-color: rgba(255, 255, 255, 0.22);
      }
      .ds-track.ds-dragging .ds-sub-text {
        cursor: grabbing !important;
        border-color: rgba(255, 255, 255, 0.42);
        background: rgba(18, 18, 18, 0.82);
        user-select: none;
      }
      .ds-drag-handle {
        position: absolute;
        left: -26px;
        top: 50%;
        transform: translateY(-50%);
        width: 22px;
        height: 26px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 7px;
        background: rgba(18, 18, 18, 0.82);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        border: 1px solid rgba(255, 255, 255, 0.14);
        color: #e4e4e7;
        cursor: grab;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.18s ease, background-color 0.15s ease;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
      }
      .ds-drag-handle::after {
        content: '';
        position: absolute;
        top: -4px;
        bottom: -4px;
        right: -8px;
        width: 10px;
      }
      .ds-track:hover .ds-drag-handle,
      .ds-track.ds-dragging .ds-drag-handle {
        opacity: 1;
        pointer-events: auto;
      }
      .ds-drag-handle:hover {
        background: rgba(38, 38, 42, 0.95);
        color: #ffffff;
      }
      .ds-track.ds-dragging .ds-drag-handle {
        cursor: grabbing;
      }
      .ds-drag-coords {
        position: absolute;
        top: -26px;
        left: 50%;
        transform: translateX(-50%);
        padding: 2px 7px;
        border-radius: 6px;
        background: rgba(18, 18, 18, 0.88);
        border: 1px solid rgba(255, 255, 255, 0.12);
        color: #e4e4e7;
        font-size: 10.5px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.15s ease;
      }
      .ds-track.ds-dragging .ds-drag-coords {
        opacity: 1;
      }

      /* Modals (Auto-find, Results, Zip picker) */
      .ds-modal-overlay {
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        background: rgba(0, 0, 0, 0.62);
        backdrop-filter: blur(4px);
        -webkit-backdrop-filter: blur(4px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
      }
      .ds-modal {
        width: 360px;
        max-width: 100%;
        max-height: 75vh;
        background: rgba(18, 18, 18, 0.88);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 12px;
        color: #f4f4f5;
        padding: 16px;
        display: flex;
        flex-direction: column;
        gap: 12px;
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.6);
      }
      .ds-modal.ds-modal-wide {
        width: 440px;
      }
      .ds-modal-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .ds-modal-title {
        font-size: 14px;
        font-weight: 600;
        color: #f4f4f5;
      }
      .ds-field {
        width: 100%;
        height: 36px;
        padding: 0 10px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.1);
        background: rgba(255, 255, 255, 0.05);
        color: #f4f4f5;
        font-size: 13px;
        outline: none;
        transition: border-color 0.15s ease, background-color 0.15s ease;
      }
      .ds-field:focus {
        border-color: rgba(255, 255, 255, 0.28);
        background: rgba(255, 255, 255, 0.08);
      }
      .ds-field option {
        background: #18181b;
        color: #f4f4f5;
      }
      .ds-link {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        color: #a1a1aa;
        font-size: 11.5px;
        text-decoration: none;
        width: fit-content;
        transition: color 0.15s ease;
      }
      .ds-link:hover {
        color: #f4f4f5;
        text-decoration: underline;
      }
      .ds-modal-status {
        font-size: 12px;
        min-height: 16px;
        color: #a1a1aa;
      }
      .ds-modal-status.ds-error {
        color: #fca5a5;
      }
      .ds-modal-list {
        display: flex;
        flex-direction: column;
        gap: 4px;
        overflow-y: auto;
        max-height: 45vh;
      }
      .ds-list-item {
        padding: 8px 10px;
        border-radius: 8px;
        border: 1px solid transparent;
        background: rgba(255, 255, 255, 0.03);
        color: #e4e4e7;
        font-size: 12.5px;
        cursor: pointer;
        word-break: break-word;
        transition: background-color 0.15s ease, border-color 0.15s ease;
      }
      .ds-list-item:hover {
        background: rgba(255, 255, 255, 0.1);
        border-color: rgba(255, 255, 255, 0.1);
        color: #ffffff;
      }
      .ds-modal-actions {
        display: flex;
        align-items: center;
        justify-content: flex-end;
        gap: 8px;
        margin-top: 2px;
      }
      .ds-btn-ghost {
        height: 34px;
        padding: 0 14px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.08);
        background: transparent;
        color: #a1a1aa;
        font-size: 12.5px;
        font-weight: 500;
        cursor: pointer;
        transition: background-color 0.15s ease, color 0.15s ease;
      }
      .ds-btn-ghost:hover {
        background: rgba(255, 255, 255, 0.08);
        color: #f4f4f5;
      }
      .ds-btn-primary {
        height: 34px;
        padding: 0 16px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.15);
        background: #f4f4f5;
        color: #111113;
        font-size: 12.5px;
        font-weight: 600;
        cursor: pointer;
        transition: background-color 0.15s ease, transform 0.1s ease;
      }
      .ds-btn-primary:hover {
        background: #ffffff;
      }
      .ds-btn-primary:active {
        transform: scale(0.97);
      }

      /* Toast notifications */
      .ds-toast {
        position: fixed;
        bottom: 20px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 2147483647;
        background: rgba(18, 18, 18, 0.9);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border: 1px solid rgba(255, 255, 255, 0.12);
        color: #f4f4f5;
        padding: 9px 16px;
        border-radius: 10px;
        font-size: 12.5px;
        max-width: 80vw;
        text-align: center;
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
        pointer-events: none;
      }
      .ds-toast.ds-toast-error {
        border-color: rgba(239, 68, 68, 0.45);
        color: #fecaca;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  // ---------- state ----------
  const DEFAULT_TOP_POS = { x: 50, y: 74 };
  const DEFAULT_BOTTOM_POS = { x: 50, y: 86 };
  const AUTO_FADE_MS = 2800;

  let topCues = [], bottomCues = [];
  let topOffset = 0, bottomOffset = 0;
  let topFileName = null, bottomFileName = null;
  let fontSize = 20;
  let topPos = { ...DEFAULT_TOP_POS };
  let bottomPos = { ...DEFAULT_BOTTOM_POS };
  let visible = true;
  let topVisible = true, bottomVisible = true;
  let activeSlot = null;
  let activeTab = 'sources';
  let uiLang = (navigator.language || '').toLowerCase().startsWith('ru') ? 'ru' : 'en';

  const t = (key, ...args) => {
    const dict = I18N[uiLang] || I18N.en;
    const val = dict[key];
    return typeof val === 'function' ? val(...args) : val;
  };

  let wrap, topTrack, bottomTrack, topTextEl, bottomTextEl, currentVideo;
  const videoResizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(positionElements)
    : null;
  let btnEl, panelEl;
  let onSubtitleKeydown;

  let panelOpen = false;
  let uiHovered = false;
  let activeModalCount = 0;
  let isDraggingSub = false;
  let fadeTimer = null;
  const ignoredVideos = new WeakMap();
  const allowedVideos = new WeakMap();

  let refreshStatus = () => {};
  let refreshOffsets = () => {};
  let refreshFontUI = () => {};
  let refreshLanguage = () => {};

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const round1 = (value) => Math.round(value * 10) / 10;

  function loadSaved(callback) {
    window.DualSubsStorage.get(UI_LANG_STORAGE_KEY, (savedLang) => {
      if (savedLang === 'ru' || savedLang === 'en') {
        uiLang = savedLang;
      }
      window.DualSubsStorage.get(STORAGE_KEY, (data) => {
        if (data) {
          topCues = data.top || [];
          bottomCues = data.bottom || [];
          topOffset = round1(data.topOffset || 0);
          bottomOffset = round1(data.bottomOffset || 0);
          topFileName = data.topFileName || null;
          bottomFileName = data.bottomFileName || null;
          fontSize = clamp(data.fontSize || 20, 10, 48);
          visible = data.visible !== false;
          topVisible = data.topVisible !== false;
          bottomVisible = data.bottomVisible !== false;

          if (data.topPos && typeof data.topPos.x === 'number' && typeof data.topPos.y === 'number') {
            topPos = { x: clamp(data.topPos.x, 5, 95), y: clamp(data.topPos.y, 5, 95) };
          } else if (typeof data.subPosition === 'number') {
            const legacyTopY = clamp(data.subPosition + (data.topPositionOffset || 0), 5, 95);
            topPos = { x: 50, y: round1(legacyTopY) };
          }

          if (data.bottomPos && typeof data.bottomPos.x === 'number' && typeof data.bottomPos.y === 'number') {
            bottomPos = { x: clamp(data.bottomPos.x, 5, 95), y: clamp(data.bottomPos.y, 5, 95) };
          } else if (typeof data.subPosition === 'number') {
            const base = data.subPosition + (data.bottomPositionOffset || 0);
            const legacyBottomY = clamp(
              Math.abs(base - topPos.y) < 4 ? topPos.y + 10 : base,
              5,
              95
            );
            bottomPos = { x: 50, y: round1(legacyBottomY) };
          }
        }
        callback();
      });
    });
  }

  function save() {
    window.DualSubsStorage.set(STORAGE_KEY, {
      top: topCues,
      bottom: bottomCues,
      topOffset,
      bottomOffset,
      topFileName,
      bottomFileName,
      fontSize,
      topPos,
      bottomPos,
      visible,
      topVisible,
      bottomVisible
    });
  }

  function setVisible(v) {
    visible = v;
    if (wrap) wrap.style.display = visible ? 'block' : 'none';
    save();
  }

  // ---------- auto-fade inactivity timer ----------
  function shouldKeepControlsVisible() {
    return panelOpen || uiHovered || activeModalCount > 0 || isDraggingSub;
  }

  function hideControls() {
    if (shouldKeepControlsVisible()) return;
    if (btnEl) btnEl.classList.add('ds-faded');
    if (panelEl) panelEl.classList.add('ds-faded');
  }

  function resetFadeTimer() {
    clearTimeout(fadeTimer);
    if (shouldKeepControlsVisible()) {
      if (btnEl) btnEl.classList.remove('ds-faded');
      if (panelEl) panelEl.classList.remove('ds-faded');
      return;
    }
    fadeTimer = setTimeout(hideControls, AUTO_FADE_MS);
  }

  function showControls() {
    if (btnEl) btnEl.classList.remove('ds-faded');
    if (panelEl) panelEl.classList.remove('ds-faded');
    resetFadeTimer();
  }

  function isPointInVideo(clientX, clientY) {
    if (!currentVideo) return false;
    const r = currentVideo.getBoundingClientRect();
    return clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
  }

  function handlePlayerActivity(e) {
    if (!currentVideo || !btnEl) return;
    if (shouldKeepControlsVisible() || isPointInVideo(e.clientX, e.clientY)) {
      showControls();
    }
  }

  // ---------- toast notifications ----------
  function showToast(message, isError) {
    injectStyles();
    const toast = document.createElement('div');
    toast.className = 'ds-ui ds-toast' + (isError ? ' ds-toast-error' : '');
    toast.textContent = message;
    (getFullscreenElement() || document.body).appendChild(toast);
    setTimeout(() => toast.remove(), 4000);
    return toast;
  }

  // ---------- modal helper ----------
  function createModal(titleText, wide) {
    injectStyles();
    activeModalCount++;
    showControls();

    const overlay = document.createElement('div');
    overlay.className = 'ds-ui ds-modal-overlay';

    const box = document.createElement('div');
    box.className = 'ds-modal' + (wide ? ' ds-modal-wide' : '');

    const header = document.createElement('div');
    header.className = 'ds-modal-header';

    const title = document.createElement('div');
    title.className = 'ds-modal-title';
    title.textContent = titleText;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ds-icon-btn';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.appendChild(createIcon('close'));

    header.appendChild(title);
    header.appendChild(closeBtn);
    box.appendChild(header);
    overlay.appendChild(box);

    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onEsc, true);
      overlay.remove();
      activeModalCount = Math.max(0, activeModalCount - 1);
      resetFadeTimer();
    };

    const onEsc = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener('keydown', onEsc, true);

    closeBtn.onclick = close;
    overlay.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === overlay) close();
    });
    overlay.addEventListener('dblclick', e => e.stopPropagation());
    overlay.addEventListener('mousedown', e => e.stopPropagation());
    overlay.addEventListener('keydown', e => e.stopPropagation());
    overlay.addEventListener('keyup', e => e.stopPropagation());
    overlay.addEventListener('keypress', e => e.stopPropagation());

    (getFullscreenElement() || document.body).appendChild(overlay);
    return { overlay, box, close };
  }

  // ---------- file loading (.srt, .vtt or .zip) ----------
  function pickFile(slot) {
    activeSlot = slot;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.srt,.vtt,.zip';
    input.onchange = () => {
      const file = input.files[0];
      if (!file) return;
      if (file.name.toLowerCase().endsWith('.zip')) {
        handleZip(file);
      } else {
        const reader = new FileReader();
        reader.onload = () => {
          const text = window.DualSubs.decodeSubtitleBytes(new Uint8Array(reader.result));
          applyCues(slot, text, file.name);
        };
        reader.onerror = () => showToast(t('fileReadError', file.name), true);
        reader.readAsArrayBuffer(file);
      }
    };
    input.click();
  }

  function applyCues(slot, text, fileName) {
    const cues = parseSubtitles(text, fileName);
    if (cues.length === 0) {
      showToast(t('noCuesError', fileName), true);
      return;
    }
    if (slot === 'top') { topCues = cues; topFileName = fileName; }
    else { bottomCues = cues; bottomFileName = fileName; }
    save();
    refreshStatus();
    updateSubs();
    showToast(t('subsLoaded', slot === 'top' ? 'TOP' : 'BOTTOM', fileName), false);
  }

  function handleZip(file) {
    console.log('[DualSubs] zip selected:', file.name, file.size, 'bytes');
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const zipData = window.DualSubsZip.listEntries(reader.result);
        const entries = zipData.entries.filter(
          e => !e.isDir && /\.(srt|vtt)$/i.test(e.name)
        );
        showZipPicker(zipData, entries);
      } catch (err) {
        console.error('[DualSubs] zip parse error', err);
        showZipPicker(null, [], t('zipOpenError', err.message));
      }
    };
    reader.onerror = () => showZipPicker(null, [], t('zipReadError'));
    reader.readAsArrayBuffer(file);
  }

  function showZipPicker(zipData, entries, errorMsg) {
    const { box, close } = createModal(t('zipPickerTitle', activeSlot.toUpperCase()), true);

    const status = document.createElement('div');
    status.className = 'ds-modal-status';
    box.appendChild(status);

    if (errorMsg) {
      status.textContent = errorMsg;
      status.classList.add('ds-error');
    } else if (entries.length === 0) {
      status.textContent = t('noSubtitlesInZip');
      status.classList.add('ds-error');
    }

    const list = document.createElement('div');
    list.className = 'ds-modal-list';
    entries.forEach(entry => {
      const row = document.createElement('div');
      row.className = 'ds-list-item';
      row.textContent = entry.name;
      row.onclick = async () => {
        status.classList.remove('ds-error');
        status.textContent = t('loading');
        try {
          const text = await withTimeout(window.DualSubsZip.readEntry(zipData, entry), 15000, 'Reading file');
          const cues = parseSubtitles(text, entry.name);
          if (cues.length === 0) {
            status.textContent = t('noCuesPickAnother');
            status.classList.add('ds-error');
            return;
          }
          applyCues(activeSlot, text, entry.name);
          close();
        } catch (err) {
          console.error('[DualSubs] entry read error', err);
          status.textContent = t('entryReadError', err.message);
          status.classList.add('ds-error');
        }
      };
      list.appendChild(row);
    });
    box.appendChild(list);

    const actions = document.createElement('div');
    actions.className = 'ds-modal-actions';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'ds-btn-ghost';
    cancelBtn.textContent = t('cancel');
    cancelBtn.onclick = close;
    actions.appendChild(cancelBtn);
    box.appendChild(actions);
  }

  // ---------- OpenSubtitles auto-search ----------
  function cleanTitle(rawTitle) {
    const t = (rawTitle || '')
      .replace(/\s*[|\-–—]\s*[^|\-–—]{1,40}$/, '')
      .trim();
    return t || rawTitle || '';
  }

  function guessTitleFromPage() {
    return cleanTitle(document.title);
  }

  function showApiKeyModal(onComplete, initialKey = '') {
    let resolved = false;
    const finish = (val) => {
      if (resolved) return;
      resolved = true;
      onComplete(val);
    };

    const { overlay, box, close } = createModal(t('apiKeyTitle'), false);

    const origRemove = overlay.remove.bind(overlay);
    overlay.remove = () => {
      origRemove();
      finish(null);
    };

    const hint = document.createElement('div');
    hint.className = 'ds-hint';
    hint.textContent = t('apiKeyHint');
    box.appendChild(hint);

    const link = document.createElement('a');
    link.className = 'ds-link';
    link.href = 'https://www.opensubtitles.com/consumers';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.appendChild(document.createTextNode(t('apiKeyLink')));
    link.appendChild(createIcon('external'));
    box.appendChild(link);

    const keyInput = document.createElement('input');
    keyInput.type = 'password';
    keyInput.value = initialKey;
    keyInput.className = 'ds-field';
    keyInput.placeholder = t('apiKeyPlaceholder');
    keyInput.autocomplete = 'off';
    keyInput.spellcheck = false;
    box.appendChild(keyInput);

    const status = document.createElement('div');
    status.className = 'ds-modal-status';
    status.style.display = 'none';
    box.appendChild(status);

    const submit = () => {
      const entered = keyInput.value.trim();
      if (!entered) {
        status.textContent = t('apiKeyEmpty');
        status.classList.add('ds-error');
        status.style.display = 'block';
        keyInput.focus();
        return;
      }
      resolved = true;
      close();
      onComplete(entered);
    };

    keyInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      }
    });

    const btnRow = document.createElement('div');
    btnRow.className = 'ds-modal-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'ds-btn-ghost';
    cancelBtn.textContent = t('cancel');
    cancelBtn.onclick = close;

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'ds-btn-primary';
    saveBtn.textContent = t('save');
    saveBtn.onclick = submit;

    btnRow.appendChild(cancelBtn);
    btnRow.appendChild(saveBtn);
    box.appendChild(btnRow);

    keyInput.focus();
  }

  function getApiKey(callback) {
    window.DualSubsStorage.get(API_KEY_STORAGE_KEY, (key) => {
      if (key) { callback(key); return; }
      showApiKeyModal((entered) => {
        if (!entered) { callback(null); return; }
        window.DualSubsStorage.set(API_KEY_STORAGE_KEY, entered);
        callback(entered);
      });
    });
  }

  const COMMON_LANGUAGES = [
    ['en', 'English'], ['ru', 'Russian'], ['es', 'Spanish'], ['pt-br', 'Portuguese (BR)'],
    ['pt', 'Portuguese'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'],
    ['pl', 'Polish'], ['uk', 'Ukrainian'], ['tr', 'Turkish'], ['ar', 'Arabic'],
    ['zh-cn', 'Chinese (Simplified)'], ['ja', 'Japanese'], ['ko', 'Korean']
  ];

  function formatOpenSubtitlesError(err) {
    const code = err?.code;
    const stage = err?.stage || 'search';
    const prepKey = stage === 'link' ? 'stageLinkPrep' : stage === 'download' ? 'stageDownloadPrep' : 'stageSearchPrep';
    const verbKey = stage === 'link' ? 'stageLinkVerb' : stage === 'download' ? 'stageDownloadVerb' : 'stageSearchVerb';

    if (code === 'invalid_key') return { message: t('errInvalidKey'), canChangeKey: true };
    if (code === 'forbidden') {
      return stage === 'download'
        ? { message: t('errForbiddenDownload'), canChangeKey: false }
        : { message: t('errForbiddenApi'), canChangeKey: true };
    }
    if (code === 'quota_exceeded') {
      return { message: err.resetTime ? t('errQuotaReset', err.resetTime) : t('errQuota'), canChangeKey: false };
    }
    if (code === 'rate_limit') return { message: t('errRateLimit', err.retryAfter), canChangeKey: false };
    if (code === 'not_found') {
      return { message: t(stage === 'search' ? 'errNotFoundSearch' : 'errNotFoundFile'), canChangeKey: false };
    }
    if (code === 'bad_request') return { message: t('errBadRequest'), canChangeKey: false };
    if (code === 'server_error') return { message: t('errServer', err.status), canChangeKey: false };
    if (code === 'network') return { message: t('errNetwork', t(prepKey)), canChangeKey: false };
    if (code === 'timeout') return { message: t('errTimeout', t(prepKey)), canChangeKey: false };
    if (code === 'invalid_response') {
      const key = stage === 'link' ? 'errInvalidLink' : stage === 'download' ? 'errInvalidDownload' : 'errInvalidSearch';
      return { message: t(key), canChangeKey: false };
    }
    if (err?.status) return { message: t('errGenericStatus', t(verbKey), err.status), canChangeKey: false };
    return { message: t('errGeneric', t(verbKey)), canChangeKey: false };
  }

  async function autoFindSubtitles(slot) {
    if (!window.DualSubsAPI) {
      showToast(t('autoFindUnavailable'), true);
      return;
    }
    getApiKey(async (apiKey) => {
      if (!apiKey) return;
      const guessed = await getBestTitle();
      showSearchSetupModal(slot, guessed, (query, lang) => {
        apiKey = GM_getValue(API_KEY_STORAGE_KEY, apiKey);
        showToast(t('searchingToast', query, lang), false);
        window.DualSubsAPI.search(apiKey, query, lang)
          .then(results => {
            if (results.length === 0) {
              showToast(t('noResultsToast', query), true);
              return;
            }
            showSearchResultsPicker(slot, apiKey, results);
          })
          .catch(err => {
            console.error('[DualSubs] OpenSubtitles search failed', err);
            const info = formatOpenSubtitlesError(err);
            showToast(info.message, true);
            if (info.canChangeKey) {
              showApiKeyModal((entered) => {
                if (entered) window.DualSubsStorage.set(API_KEY_STORAGE_KEY, entered);
              }, GM_getValue(API_KEY_STORAGE_KEY, apiKey));
            }
          });
      });
    });
  }

  function showSearchSetupModal(slot, guessedTitle, onSearch, selectedLang) {
    const defaultLang = selectedLang || (slot === 'top' ? 'en' : 'ru');
    const { box, close } = createModal(t('searchModalTitle', slot.toUpperCase()), false);

    const queryInput = document.createElement('input');
    queryInput.type = 'text';
    queryInput.className = 'ds-field';
    queryInput.value = guessedTitle;
    queryInput.placeholder = t('searchPlaceholder');
    box.appendChild(queryInput);

    const changeKey = document.createElement('button');
    changeKey.type = 'button';
    changeKey.className = 'ds-action-btn';
    changeKey.appendChild(createIcon('key'));
    changeKey.appendChild(document.createTextNode(t('changeApiKey')));
    changeKey.onclick = () => {
      const query = queryInput.value;
      const lang = langSelect.value === '__other__' ? otherInput.value : langSelect.value;
      close();
      showApiKeyModal(entered => {
        if (entered) window.DualSubsStorage.set(API_KEY_STORAGE_KEY, entered);
        showSearchSetupModal(slot, query, onSearch, lang);
      }, GM_getValue(API_KEY_STORAGE_KEY, ''));
    };
    box.appendChild(changeKey);

    const langSelect = document.createElement('select');
    langSelect.className = 'ds-field';
    COMMON_LANGUAGES.forEach(([code, name]) => {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = name + ' (' + code + ')';
      if (code === defaultLang) opt.selected = true;
      langSelect.appendChild(opt);
    });
    const otherOpt = document.createElement('option');
    otherOpt.value = '__other__';
    otherOpt.textContent = t('langOther');
    const customLanguage = !COMMON_LANGUAGES.some(([code]) => code === defaultLang);
    otherOpt.selected = customLanguage;
    langSelect.appendChild(otherOpt);
    box.appendChild(langSelect);

    const otherInput = document.createElement('input');
    otherInput.type = 'text';
    otherInput.className = 'ds-field';
    otherInput.placeholder = t('langOtherPlaceholder');
    otherInput.value = customLanguage ? defaultLang : '';
    otherInput.style.display = customLanguage ? 'block' : 'none';
    box.appendChild(otherInput);
    langSelect.onchange = () => {
      otherInput.style.display = langSelect.value === '__other__' ? 'block' : 'none';
      if (langSelect.value === '__other__') otherInput.focus();
    };

    const helpLink = document.createElement('a');
    helpLink.className = 'ds-link';
    helpLink.href = 'https://en.wikipedia.org/wiki/List_of_ISO_639_language_codes';
    helpLink.target = '_blank';
    helpLink.rel = 'noopener noreferrer';
    helpLink.appendChild(document.createTextNode(t('langListLink')));
    helpLink.appendChild(createIcon('external'));
    box.appendChild(helpLink);

    const submit = () => {
      const query = queryInput.value.trim();
      if (!query) return;
      const lang = (langSelect.value === '__other__' ? otherInput.value : langSelect.value).trim().toLowerCase();
      if (!lang) return;
      close();
      onSearch(query, lang);
    };

    queryInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
    });
    otherInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
    });

    const btnRow = document.createElement('div');
    btnRow.className = 'ds-modal-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'ds-btn-ghost';
    cancelBtn.textContent = t('cancel');
    cancelBtn.onclick = close;

    const searchBtn = document.createElement('button');
    searchBtn.type = 'button';
    searchBtn.className = 'ds-btn-primary';
    searchBtn.textContent = t('search');
    searchBtn.onclick = submit;

    btnRow.appendChild(cancelBtn);
    btnRow.appendChild(searchBtn);
    box.appendChild(btnRow);

    queryInput.focus();
    queryInput.select();
  }

  function showSearchResultsPicker(slot, apiKey, results) {
    const { box, close } = createModal(t('resultsTitle', slot.toUpperCase()), true);
    let currentKey = apiKey;

    const status = document.createElement('div');
    status.className = 'ds-modal-status';
    box.appendChild(status);

    const actions = document.createElement('div');
    actions.className = 'ds-modal-actions';

    const changeKeyBtn = document.createElement('button');
    changeKeyBtn.type = 'button';
    changeKeyBtn.className = 'ds-action-btn';
    changeKeyBtn.style.flex = '0 0 auto';
    changeKeyBtn.style.display = 'none';
    changeKeyBtn.appendChild(createIcon('key'));
    changeKeyBtn.appendChild(document.createTextNode(t('changeApiKey')));
    changeKeyBtn.onclick = () => {
      showApiKeyModal((entered) => {
        if (!entered) return;
        currentKey = entered;
        window.DualSubsStorage.set(API_KEY_STORAGE_KEY, entered);
        changeKeyBtn.style.display = 'none';
        status.classList.remove('ds-error');
        status.textContent = '';
      }, GM_getValue(API_KEY_STORAGE_KEY, currentKey));
    };

    const list = document.createElement('div');
    list.className = 'ds-modal-list';
    results.forEach(r => {
      const row = document.createElement('div');
      row.className = 'ds-list-item';
      row.textContent = `[${r.language}] ${r.releaseName} (${t('downloadsCount', r.downloadCount)})`;
      row.onclick = async () => {
        status.classList.remove('ds-error');
        status.textContent = t('downloading');
        changeKeyBtn.style.display = 'none';
        try {
          const { link, remaining, requests } = await window.DualSubsAPI.requestDownloadLink(currentKey, r.fileId);
          const text = await window.DualSubsAPI.fetchText(link);
          const cues = parseSubtitles(text);
          if (cues.length === 0) {
            status.textContent = t('noCuesResult');
            status.classList.add('ds-error');
            return;
          }
          applyCues(slot, text, r.releaseName + '.srt');
          close();
          if (typeof remaining === 'number') {
            showToast(t('downloadsLeft', remaining, requests), false);
          }
        } catch (err) {
          console.error('[DualSubs] OpenSubtitles download failed', err);
          const info = formatOpenSubtitlesError(err);
          status.textContent = info.message;
          status.classList.add('ds-error');
          if (info.canChangeKey) {
            changeKeyBtn.style.display = 'inline-flex';
          }
        }
      };
      list.appendChild(row);
    });
    box.appendChild(list);

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'ds-btn-ghost';
    cancelBtn.textContent = t('cancel');
    cancelBtn.onclick = close;
    actions.appendChild(changeKeyBtn);
    actions.appendChild(cancelBtn);
    box.appendChild(actions);
  }

  // ---------- Drag-and-Drop subtitle positioning ----------
  function applyTrackPositions() {
    if (topTrack) {
      topTrack.style.left = topPos.x + '%';
      topTrack.style.top = topPos.y + '%';
    }
    if (bottomTrack) {
      bottomTrack.style.left = bottomPos.x + '%';
      bottomTrack.style.top = bottomPos.y + '%';
    }
  }

  function createSubtitleTrack(slot, getPos, setPos) {
    const track = document.createElement('div');
    track.className = 'ds-ui ds-track ds-track-hidden';
    track.dataset.slot = slot;

    const handle = document.createElement('div');
    handle.className = 'ds-drag-handle';
    handle.title = t('dragHandleTitle', slot.toUpperCase());
    handle.appendChild(createIcon('grip'));

    const textEl = document.createElement('div');
    textEl.className = 'ds-sub-text';
    textEl.style.fontSize = fontSize + 'px';

    const coords = document.createElement('div');
    coords.className = 'ds-drag-coords';

    track.appendChild(handle);
    track.appendChild(textEl);
    track.appendChild(coords);

    const startDrag = (e) => {
      if (e.button !== 0 || !currentVideo) return;
      const r = currentVideo.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;

      e.preventDefault();
      e.stopPropagation();

      isDraggingSub = true;
      track.classList.add('ds-dragging');
      showControls();

      const cur = getPos();
      const centerX = r.left + (r.width * cur.x) / 100;
      const centerY = r.top + (r.height * cur.y) / 100;
      const offsetX = e.clientX - centerX;
      const offsetY = e.clientY - centerY;

      coords.textContent = `${Math.round(cur.x)}% · ${Math.round(cur.y)}%`;

      const onMove = (moveEvent) => {
        const rect = currentVideo.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;
        const nextX = round1(clamp(((moveEvent.clientX - offsetX - rect.left) / rect.width) * 100, 5, 95));
        const nextY = round1(clamp(((moveEvent.clientY - offsetY - rect.top) / rect.height) * 100, 5, 95));
        setPos({ x: nextX, y: nextY });
        track.style.left = nextX + '%';
        track.style.top = nextY + '%';
        coords.textContent = `${Math.round(nextX)}% · ${Math.round(nextY)}%`;
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove, true);
        window.removeEventListener('mouseup', onUp, true);
        track.classList.remove('ds-dragging');
        isDraggingSub = false;
        save();
        resetFadeTimer();
      };

      window.addEventListener('mousemove', onMove, true);
      window.addEventListener('mouseup', onUp, true);
    };

    handle.addEventListener('mousedown', startDrag);
    handle.addEventListener('click', e => e.stopPropagation());
    handle.addEventListener('dblclick', e => e.stopPropagation());

    textEl.addEventListener('mousedown', (e) => {
      if (e.altKey && e.button === 0) {
        startDrag(e);
      }
    });
    textEl.addEventListener('click', (e) => {
      if (e.altKey) e.stopPropagation();
    });

    return { track, textEl };
  }

  // ---------- HUD panel UI ----------
  function showExcludedSites() {
    const { box } = createModal(t('excludedSites'), false);
    const hint = document.createElement('div');
    hint.className = 'ds-hint';
    hint.textContent = t('exclusionsHint');
    box.appendChild(hint);
    const list = document.createElement('div');
    list.className = 'ds-modal-list';
    box.appendChild(list);
    const render = () => {
      list.replaceChildren();
      const prefix = 'dualsubs:disabled-site:';
      const keys = GM_listValues().filter(key => key.startsWith(prefix) && GM_getValue(key, false)).sort();
      if (!keys.length) {
        list.textContent = t('noExcludedSites');
      }
      for (const key of keys) {
        const row = document.createElement('div');
        row.className = 'ds-card';
        const name = document.createElement('div');
        name.textContent = key.slice(prefix.length);
        name.style.overflowWrap = 'anywhere';
        const enable = document.createElement('button');
        enable.type = 'button';
        enable.className = 'ds-action-btn';
        enable.textContent = t('enableSite');
        enable.onclick = () => {
          GM_deleteValue(key);
          render();
        };
        row.append(name, enable);
        list.appendChild(row);
      }
    };
    render();
  }

  function restoreVideos() {
    document.querySelectorAll('video').forEach(video => {
      ignoredVideos.delete(video);
      allowedVideos.set(video, videoSource(video));
    });
    document.querySelectorAll('iframe').forEach(frame => {
      if (frame.contentWindow) frame.contentWindow.postMessage({ type: 'dualsubs:restore-videos' }, '*');
    });
    scan(true);
  }

  function disableSite() {
    if (!window.confirm(t('disableSiteConfirm'))) return;
    GM_setValue(disabledKey, true);
    removeOverlay();
    if (window.top === window) location.reload();
    else {
      window.top.postMessage({ type: 'dualsubs:reload-site' }, '*');
      location.reload();
    }
  }

  function buildPanel() {
    injectStyles();

    const btn = document.createElement('button');
    btn.type = 'button';
    btnEl = btn;
    btn.className = 'ds-ui ds-btn ds-hud-control';
    btn.title = t('ccTitle');

    const btnDot = document.createElement('span');
    btnDot.className = 'ds-btn-dot';
    btn.appendChild(createIcon('cc'));
    const btnLabel = document.createElement('span');
    btnLabel.textContent = 'CC';
    btn.appendChild(btnLabel);
    btn.appendChild(btnDot);

    const paintBtn = () => {
      btn.classList.toggle('ds-active', visible);
      btn.classList.toggle('ds-off', !visible);
    };

    const panel = document.createElement('div');
    panelEl = panel;
    panel.className = 'ds-ui ds-panel ds-hud-control';

    const setPanelOpen = (open) => {
      panelOpen = open;
      panel.classList.toggle('ds-open', open);
      if (open) {
        positionElements();
        showControls();
      } else {
        resetFadeTimer();
      }
    };

    // Header
    const header = document.createElement('div');
    header.className = 'ds-panel-header';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'ds-panel-title';
    titleWrap.appendChild(createIcon('cc'));
    titleWrap.appendChild(document.createTextNode('DualSubs'));

    const langBtn = document.createElement('button');
    langBtn.type = 'button';
    langBtn.className = 'ds-lang-btn';
    langBtn.appendChild(createIcon('globe'));
    const langText = document.createElement('span');
    langBtn.appendChild(langText);
    langBtn.onclick = () => {
      uiLang = uiLang === 'ru' ? 'en' : 'ru';
      window.DualSubsStorage.set(UI_LANG_STORAGE_KEY, uiLang);
      refreshLanguage();
    };
    titleWrap.appendChild(langBtn);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ds-icon-btn';
    closeBtn.title = t('close');
    closeBtn.appendChild(createIcon('close'));
    closeBtn.onclick = () => setPanelOpen(false);
    header.appendChild(titleWrap);
    header.appendChild(closeBtn);
    panel.appendChild(header);

    // Tabs
    const tabDefs = [
      { id: 'sources', key: 'tabSources', icon: 'folder' },
      { id: 'sync', key: 'tabSync', icon: 'clock' },
      { id: 'appearance', key: 'tabAppearance', icon: 'sliders' }
    ];
    const tabsBar = document.createElement('div');
    tabsBar.className = 'ds-tabs';
    const tabButtons = {};
    const tabLabels = {};
    const tabPanes = {};

    const switchTab = (id) => {
      activeTab = id;
      for (const def of tabDefs) {
        tabButtons[def.id].classList.toggle('ds-tab-active', def.id === id);
        tabPanes[def.id].classList.toggle('ds-pane-active', def.id === id);
      }
      positionElements();
    };

    const body = document.createElement('div');
    body.className = 'ds-panel-body';

    for (const def of tabDefs) {
      const tabBtn = document.createElement('button');
      tabBtn.type = 'button';
      tabBtn.className = 'ds-tab';
      tabBtn.appendChild(createIcon(def.icon));
      const tabLabel = document.createElement('span');
      tabBtn.appendChild(tabLabel);
      tabBtn.onclick = () => switchTab(def.id);
      tabsBar.appendChild(tabBtn);
      tabButtons[def.id] = tabBtn;
      tabLabels[def.id] = tabLabel;

      const pane = document.createElement('div');
      pane.className = 'ds-tab-pane';
      body.appendChild(pane);
      tabPanes[def.id] = pane;
    }

    panel.appendChild(tabsBar);
    panel.appendChild(body);

    // ===== TAB 1: Sources =====
    const searchBtnLabels = [];
    const createSourceCard = (slot, badgeText) => {
      const card = document.createElement('div');
      card.className = 'ds-card';

      const head = document.createElement('div');
      head.className = 'ds-card-head';
      const badge = document.createElement('span');
      badge.className = 'ds-badge';
      badge.textContent = badgeText;

      const status = document.createElement('div');
      status.className = 'ds-file-status';
      const statusIcon = createIcon('check');
      statusIcon.style.display = 'none';
      const statusName = document.createElement('span');
      statusName.className = 'ds-file-name';
      status.appendChild(statusIcon);
      status.appendChild(statusName);

      head.appendChild(badge);
      head.appendChild(status);
      card.appendChild(head);

      const btnGroup = document.createElement('div');
      btnGroup.className = 'ds-btn-group';

      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'ds-action-btn';
      loadBtn.appendChild(createIcon('upload'));
      loadBtn.appendChild(document.createTextNode('SRT / VTT / ZIP'));
      loadBtn.onclick = () => pickFile(slot);
      btnGroup.appendChild(loadBtn);

      if (window.DualSubsAPI) {
        const searchBtn = document.createElement('button');
        searchBtn.type = 'button';
        searchBtn.className = 'ds-action-btn';
        searchBtn.appendChild(createIcon('search'));
        const searchLabel = document.createElement('span');
        searchBtn.appendChild(searchLabel);
        searchBtnLabels.push(searchLabel);
        searchBtn.onclick = () => autoFindSubtitles(slot);
        btnGroup.appendChild(searchBtn);
      }

      card.appendChild(btnGroup);
      return { card, status, statusIcon, statusName };
    };

    const topSource = createSourceCard('top', 'TOP');
    const bottomSource = createSourceCard('bottom', 'BOTTOM');
    tabPanes.sources.appendChild(topSource.card);
    tabPanes.sources.appendChild(bottomSource.card);

    const sourcesFooter = document.createElement('div');
    sourcesFooter.className = 'ds-btn-group';

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'ds-action-btn ds-danger';
    clearBtn.appendChild(createIcon('trash'));
    const clearLabel = document.createElement('span');
    clearBtn.appendChild(clearLabel);
    clearBtn.onclick = () => {
      topCues = []; bottomCues = [];
      topOffset = 0; bottomOffset = 0;
      topFileName = null; bottomFileName = null;
      updateSubs();
      save();
      refreshStatus();
      refreshOffsets();
    };
    sourcesFooter.appendChild(clearBtn);

    let apiKeyBtn = null;
    if (window.DualSubsAPI) {
      apiKeyBtn = document.createElement('button');
      apiKeyBtn.type = 'button';
      apiKeyBtn.className = 'ds-action-btn';
      apiKeyBtn.style.flex = '0 0 auto';
      apiKeyBtn.appendChild(createIcon('key'));
      apiKeyBtn.appendChild(document.createTextNode('API'));
      apiKeyBtn.onclick = () => {
        showApiKeyModal((entered) => {
          if (entered) window.DualSubsStorage.set(API_KEY_STORAGE_KEY, entered);
        }, GM_getValue(API_KEY_STORAGE_KEY, ''));
      };
      sourcesFooter.appendChild(apiKeyBtn);
    }

    tabPanes.sources.appendChild(sourcesFooter);

    refreshStatus = () => {
      const updateSlotStatus = (ui, fileName) => {
        ui.status.classList.toggle('ds-loaded', Boolean(fileName));
        ui.statusIcon.style.display = fileName ? 'inline-flex' : 'none';
        ui.statusName.textContent = fileName || t('notLoaded');
        ui.status.title = fileName || '';
      };
      updateSlotStatus(topSource, topFileName);
      updateSlotStatus(bottomSource, bottomFileName);
    };

    // ===== TAB 2: Sync =====
    const offsetRefreshers = [];
    const offsetUnits = [];
    const offsetResetBtns = [];
    const offsetAdjusters = {};
    const offsetShortcutHints = [];
    const createOffsetCard = (badgeText, get, set) => {
      const card = document.createElement('div');
      card.className = 'ds-card';

      const head = document.createElement('div');
      head.className = 'ds-card-head';
      const badge = document.createElement('span');
      badge.className = 'ds-badge';
      badge.textContent = badgeText;

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'ds-icon-btn';
      resetBtn.appendChild(createIcon('reset'));
      offsetResetBtns.push(resetBtn);

      head.appendChild(badge);
      head.appendChild(resetBtn);
      card.appendChild(head);

      const stepper = document.createElement('div');
      stepper.className = 'ds-stepper';

      const inputWrap = document.createElement('div');
      inputWrap.className = 'ds-stepper-input-wrap';
      const input = document.createElement('input');
      input.type = 'text';
      input.inputMode = 'decimal';
      input.className = 'ds-stepper-input';
      input.setAttribute('aria-label', badgeText + ' offset seconds');
      const unit = document.createElement('span');
      unit.className = 'ds-stepper-unit';
      offsetUnits.push(unit);
      inputWrap.appendChild(input);
      inputWrap.appendChild(unit);

      const syncUI = () => {
        const val = round1(get());
        input.value = (val > 0 ? '+' : '') + val.toFixed(1);
        resetBtn.style.visibility = val === 0 ? 'hidden' : 'visible';
      };

      const applyVal = (nextVal) => {
        set(round1(nextVal));
        syncUI();
        updateSubs();
        save();
      };
      offsetAdjusters[badgeText] = delta => {
        applyVal(get() + delta);
        return get();
      };

      resetBtn.onclick = () => applyVal(0);

      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          input.blur();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          applyVal(get() + 0.1);
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          applyVal(get() - 0.1);
        }
      });
      input.addEventListener('change', () => {
        const parsed = parseFloat(input.value.replace(',', '.'));
        if (!Number.isNaN(parsed)) {
          applyVal(parsed);
        } else {
          syncUI();
        }
      });

      const mkStepBtn = (label, delta) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ds-step-btn';
        b.textContent = label;
        b.onclick = () => applyVal(get() + delta);
        return b;
      };

      stepper.appendChild(mkStepBtn('−0.5', -0.5));
      stepper.appendChild(mkStepBtn('−0.1', -0.1));
      stepper.appendChild(inputWrap);
      stepper.appendChild(mkStepBtn('+0.1', 0.1));
      stepper.appendChild(mkStepBtn('+0.5', 0.5));

      card.appendChild(stepper);
      const shortcutHint = document.createElement('div');
      shortcutHint.className = 'ds-hint';
      const keys = badgeText === 'TOP' ? ['Alt+[', 'Alt+]'] : ['Alt+;', "Alt+'"];
      offsetShortcutHints.push([shortcutHint, ...keys]);
      card.appendChild(shortcutHint);
      offsetRefreshers.push(syncUI);
      syncUI();
      return card;
    };

    tabPanes.sync.appendChild(createOffsetCard('TOP', () => topOffset, v => (topOffset = v)));
    tabPanes.sync.appendChild(createOffsetCard('BOTTOM', () => bottomOffset, v => (bottomOffset = v)));
    refreshOffsets = () => offsetRefreshers.forEach(fn => fn());

    // ===== TAB 3: Appearance =====
    const fontCard = document.createElement('div');
    fontCard.className = 'ds-card';

    const fontHead = document.createElement('div');
    fontHead.className = 'ds-card-head';
    const fontLabel = document.createElement('span');
    fontLabel.className = 'ds-toggle-label';
    fontLabel.appendChild(createIcon('type'));
    const fontLabelText = document.createElement('span');
    fontLabel.appendChild(fontLabelText);
    const fontBadge = document.createElement('span');
    fontBadge.className = 'ds-pill-value';
    fontHead.appendChild(fontLabel);
    fontHead.appendChild(fontBadge);
    fontCard.appendChild(fontHead);

    const sliderRow = document.createElement('div');
    sliderRow.className = 'ds-slider-row';

    const fMinus = document.createElement('button');
    fMinus.type = 'button';
    fMinus.className = 'ds-icon-btn';
    fMinus.appendChild(createIcon('minus'));

    const fontSlider = document.createElement('input');
    fontSlider.type = 'range';
    fontSlider.className = 'ds-range';
    fontSlider.min = '10';
    fontSlider.max = '48';
    fontSlider.step = '1';
    fontSlider.value = String(fontSize);

    const fPlus = document.createElement('button');
    fPlus.type = 'button';
    fPlus.className = 'ds-icon-btn';
    fPlus.appendChild(createIcon('plus'));

    refreshFontUI = () => {
      fontBadge.textContent = fontSize + 'px';
      fontSlider.value = String(fontSize);
      if (topTextEl) topTextEl.style.fontSize = fontSize + 'px';
      if (bottomTextEl) bottomTextEl.style.fontSize = fontSize + 'px';
    };

    fontSlider.oninput = () => {
      fontSize = clamp(parseInt(fontSlider.value, 10) || 20, 10, 48);
      refreshFontUI();
    };
    fontSlider.onchange = save;
    fMinus.onclick = () => { fontSize = clamp(fontSize - 2, 10, 48); refreshFontUI(); save(); };
    fPlus.onclick = () => { fontSize = clamp(fontSize + 2, 10, 48); refreshFontUI(); save(); };

    sliderRow.appendChild(fMinus);
    sliderRow.appendChild(fontSlider);
    sliderRow.appendChild(fPlus);
    fontCard.appendChild(sliderRow);
    refreshFontUI();
    tabPanes.appearance.appendChild(fontCard);

    // Visibility toggles card
    const visCard = document.createElement('div');
    visCard.className = 'ds-card';
    const toggleList = document.createElement('div');
    toggleList.className = 'ds-toggle-list';

    const addToggle = (checked, onChange, kbdHint) => {
      const row = document.createElement('label');
      row.className = 'ds-toggle-row';

      const textWrap = document.createElement('span');
      textWrap.className = 'ds-toggle-label';
      const labelSpan = document.createElement('span');
      textWrap.appendChild(labelSpan);
      if (kbdHint) {
        const kbd = document.createElement('span');
        kbd.className = 'ds-kbd';
        kbd.textContent = kbdHint;
        textWrap.appendChild(kbd);
      }

      const sw = document.createElement('span');
      sw.className = 'ds-switch';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = checked;
      checkbox.onchange = () => onChange(checkbox.checked);
      const track = document.createElement('span');
      track.className = 'ds-switch-track';
      sw.appendChild(checkbox);
      sw.appendChild(track);

      row.appendChild(textWrap);
      row.appendChild(sw);
      toggleList.appendChild(row);
      return { checkbox, labelSpan };
    };

    const toggleSubtitles = (checked) => { setVisible(checked); paintBtn(); };
    const masterToggle = addToggle(visible, toggleSubtitles, 'Alt+S');
    const masterCheckbox = masterToggle.checkbox;
    const topToggle = addToggle(topVisible, (checked) => {
      topVisible = checked;
      updateSubs();
      save();
    });
    const bottomToggle = addToggle(bottomVisible, (checked) => {
      bottomVisible = checked;
      updateSubs();
      save();
    });
    visCard.appendChild(toggleList);
    tabPanes.appearance.appendChild(visCard);

    // Drag hint & reset positions
    const posCard = document.createElement('div');
    posCard.className = 'ds-card';
    const dragHint = document.createElement('div');
    dragHint.className = 'ds-hint';
    const resetPosBtn = document.createElement('button');
    resetPosBtn.type = 'button';
    resetPosBtn.className = 'ds-action-btn';
    resetPosBtn.appendChild(createIcon('reset'));
    const resetPosLabel = document.createElement('span');
    resetPosBtn.appendChild(resetPosLabel);
    resetPosBtn.onclick = () => {
      topPos = { ...DEFAULT_TOP_POS };
      bottomPos = { ...DEFAULT_BOTTOM_POS };
      applyTrackPositions();
      save();
    };
    posCard.appendChild(dragHint);
    posCard.appendChild(resetPosBtn);
    tabPanes.appearance.appendChild(posCard);

    const siteCard = document.createElement('div');
    siteCard.className = 'ds-card';
    const siteGrid = document.createElement('div');
    siteGrid.className = 'ds-btn-grid';
    const siteActions = [
      ['hideVideoShort', 'hideVideo', 'eyeOff', false, () => {
        if (!currentVideo) return;
        ignoredVideos.set(currentVideo, videoSource(currentVideo));
        showToast(t('hideVideoHint'), false);
        removeOverlay();
        scan(true);
      }],
      ['restoreVideosShort', 'restoreVideos', 'reset', false, restoreVideos],
      ['disableSiteShort', 'disableSite', 'ban', true, disableSite],
      ['excludedSitesShort', 'excludedSites', 'list', false, showExcludedSites]
    ];
    const siteLabels = [];
    for (const [shortKey, fullKey, iconName, isDanger, action] of siteActions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ds-action-btn' + (isDanger ? ' ds-danger' : '');
      button.appendChild(createIcon(iconName));
      const labelSpan = document.createElement('span');
      button.appendChild(labelSpan);
      button.onclick = action;
      siteLabels.push([button, labelSpan, shortKey, fullKey]);
      siteGrid.appendChild(button);
    }
    siteCard.appendChild(siteGrid);
    tabPanes.appearance.appendChild(siteCard);

    refreshLanguage = () => {
      btn.title = t('ccTitle');
      langText.textContent = uiLang.toUpperCase();
      langBtn.title = t('langTitle');
      closeBtn.title = t('close');
      for (const def of tabDefs) {
        tabLabels[def.id].textContent = t(def.key);
      }
      searchBtnLabels.forEach(el => { el.textContent = t('autoFind'); });
      clearLabel.textContent = t('clearSubs');
      if (apiKeyBtn) apiKeyBtn.title = t('changeApiKey');
      refreshStatus();
      offsetUnits.forEach(el => { el.textContent = t('offsetUnit'); });
      offsetResetBtns.forEach(el => { el.title = t('resetOffset'); });
      offsetShortcutHints.forEach(([el, minus, plus]) => {
        el.textContent = t('timingKeysHint', minus, plus);
      });
      fontLabelText.textContent = t('fontSize');
      fMinus.title = t('fontMinus');
      fPlus.title = t('fontPlus');
      masterToggle.labelSpan.textContent = t('showSubs');
      topToggle.labelSpan.textContent = t('trackTop');
      bottomToggle.labelSpan.textContent = t('trackBottom');
      dragHint.textContent = t('dragHint');
      resetPosLabel.textContent = t('resetPos');
      siteLabels.forEach(([button, labelSpan, shortKey, fullKey]) => {
        labelSpan.textContent = t(shortKey);
        button.title = t(fullKey);
      });
      if (topTrack) {
        const h = topTrack.querySelector('.ds-drag-handle');
        if (h) h.title = t('dragHandleTitle', 'TOP');
      }
      if (bottomTrack) {
        const h = bottomTrack.querySelector('.ds-drag-handle');
        if (h) h.title = t('dragHandleTitle', 'BOTTOM');
      }
    };

    refreshLanguage();
    switchTab(activeTab);

    btn.onclick = () => setPanelOpen(!panelOpen);
    paintBtn();

    document.body.appendChild(btn);
    document.body.appendChild(panel);

    // Hover lock for auto-fade + prevent click/double-click leaking to player
    [btn, panel].forEach(el => {
      el.addEventListener('mouseenter', () => {
        uiHovered = true;
        showControls();
      });
      el.addEventListener('mouseleave', () => {
        uiHovered = false;
        resetFadeTimer();
      });
      el.addEventListener('click', e => e.stopPropagation());
      el.addEventListener('dblclick', e => e.stopPropagation());
      el.addEventListener('mousedown', e => e.stopPropagation());
    });

    if (onSubtitleKeydown) document.removeEventListener('keydown', onSubtitleKeydown);
    const timingShortcuts = {
      BracketLeft: ['TOP', -0.1],
      BracketRight: ['TOP', 0.1],
      Semicolon: ['BOTTOM', -0.1],
      Quote: ['BOTTOM', 0.1]
    };
    onSubtitleKeydown = (e) => {
      const target = e.composedPath()[0];
      if (e.defaultPrevented || e.isComposing || target?.isContentEditable ||
          target?.closest?.('input, textarea, select, [role="textbox"]')) return;
      const shortcut = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && timingShortcuts[e.code];
      if (shortcut && activeModalCount === 0) {
        e.preventDefault();
        e.stopPropagation();
        const [slot, delta] = shortcut;
        const value = offsetAdjusters[slot](delta);
        document.querySelector('.ds-timing-toast')?.remove();
        const toast = showToast(t('timingAdjusted', slot, (value > 0 ? '+' : '') + value.toFixed(1)), false);
        toast.classList.add('ds-timing-toast');
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey &&
                 (e.code === 'KeyS' || e.key.toLowerCase() === 's') && activeModalCount === 0) {
        e.preventDefault();
        masterCheckbox.checked = !masterCheckbox.checked;
        toggleSubtitles(masterCheckbox.checked);
      } else if (e.key === 'Escape' && panelOpen && activeModalCount === 0) {
        setPanelOpen(false);
      }
    };
    document.addEventListener('keydown', onSubtitleKeydown);

    showControls();
  }

  // ---------- positioning (fixed, computed from the video's on-screen rect) ----------
  function positionElements() {
    if (!currentVideo || !wrap) return;
    const r = currentVideo.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;

    wrap.style.left = r.left + 'px';
    wrap.style.top = r.top + 'px';
    wrap.style.width = r.width + 'px';
    wrap.style.height = r.height + 'px';
    applyTrackPositions();

    const btnLeft = clamp(r.left + 12, 8, Math.max(8, window.innerWidth - 72));
    const btnTop = clamp(r.top + r.height * 0.55, 8, Math.max(8, window.innerHeight - 44));

    if (btnEl) {
      btnEl.style.left = btnLeft + 'px';
      btnEl.style.top = btnTop + 'px';
    }
    if (panelEl) {
      const panelWidth = 296;
      const panelLeft = clamp(btnLeft, 8, Math.max(8, window.innerWidth - panelWidth - 8));
      const availableBelow = window.innerHeight - (btnTop + 40) - 10;
      const availableAbove = btnTop - 16;

      panelEl.style.left = panelLeft + 'px';
      if (availableBelow >= 240 || availableBelow >= availableAbove) {
        const panelTop = btnTop + 38;
        panelEl.style.top = panelTop + 'px';
        panelEl.style.bottom = 'auto';
        panelEl.style.maxHeight = Math.max(160, Math.min(availableBelow, window.innerHeight * 0.72)) + 'px';
      } else {
        panelEl.style.top = 'auto';
        panelEl.style.bottom = (window.innerHeight - btnTop + 6) + 'px';
        panelEl.style.maxHeight = Math.max(160, Math.min(availableAbove, window.innerHeight * 0.72)) + 'px';
      }
    }
  }

  // ---------- fullscreen handling ----------
  function getFullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement ||
      document.mozFullScreenElement || document.msFullscreenElement || null;
  }

  function reparentForFullscreen() {
    const target = getFullscreenElement() || document.body;
    [wrap, btnEl, panelEl].forEach(el => {
      if (el && el.parentElement !== target) target.appendChild(el);
    });
    positionElements();
  }

  ['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'MSFullscreenChange']
    .forEach(evt => document.addEventListener(evt, reparentForFullscreen));

  // ---------- video overlay ----------
  function removeOverlay() {
    if (videoResizeObserver) videoResizeObserver.disconnect();
    if (currentVideo) currentVideo.removeEventListener('timeupdate', updateSubs);
    if (onSubtitleKeydown) document.removeEventListener('keydown', onSubtitleKeydown);
    clearTimeout(fadeTimer);
    document.querySelector('.ds-timing-toast')?.remove();
    for (const element of [wrap, btnEl, panelEl]) {
      if (element) element.remove();
    }
    currentVideo = null;
    wrap = btnEl = panelEl = null;
    topTrack = bottomTrack = topTextEl = bottomTextEl = null;
    panelOpen = false;
    uiHovered = false;
  }

  function ensureOverlay(video) {
    if (currentVideo === video && wrap && document.body.contains(wrap)) return;

    removeOverlay();

    currentVideo = video;
    panelOpen = false;
    uiHovered = false;
    injectStyles();

    wrap = document.createElement('div');
    wrap.className = 'ds-ui ds-sub-wrap';
    wrap.style.display = visible ? 'block' : 'none';

    const topBuilt = createSubtitleTrack('top', () => topPos, (p) => { topPos = p; });
    const bottomBuilt = createSubtitleTrack('bottom', () => bottomPos, (p) => { bottomPos = p; });
    topTrack = topBuilt.track;
    topTextEl = topBuilt.textEl;
    bottomTrack = bottomBuilt.track;
    bottomTextEl = bottomBuilt.textEl;

    wrap.appendChild(topTrack);
    wrap.appendChild(bottomTrack);
    document.body.appendChild(wrap);
    buildPanel();
    reparentForFullscreen();

    video.addEventListener('timeupdate', updateSubs);
    updateSubs();
    if (videoResizeObserver) videoResizeObserver.observe(video, { box: 'border-box' });

    if (!window.__dualSubsGlobalListenersAttached) {
      window.__dualSubsGlobalListenersAttached = true;
      window.addEventListener('resize', positionElements);
      window.addEventListener('scroll', positionElements, true);
      document.addEventListener('mousemove', handlePlayerActivity, { passive: true });
      document.addEventListener('mousedown', handlePlayerActivity, { passive: true });
      document.addEventListener('touchstart', handlePlayerActivity, { passive: true });
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Alt' && wrap) wrap.classList.add('ds-alt-held');
      });
      window.addEventListener('keyup', (e) => {
        if (e.key === 'Alt' && wrap) wrap.classList.remove('ds-alt-held');
      });
      window.addEventListener('blur', () => {
        if (wrap) wrap.classList.remove('ds-alt-held');
      });
      // Layout shifts can move the player without changing its size.
      setInterval(positionElements, 500);
    }
  }

  function updateSubs() {
    if (!currentVideo || !topTextEl || !bottomTextEl) return;
    const t = currentVideo.currentTime;
    const topText = findCue(topCues, t + topOffset);
    const bottomText = findCue(bottomCues, t + bottomOffset);
    topTextEl.textContent = topText;
    bottomTextEl.textContent = bottomText;
    topTrack.classList.toggle('ds-track-hidden', !(topVisible && topText));
    bottomTrack.classList.toggle('ds-track-hidden', !(bottomVisible && bottomText));
  }

  // skip hover previews and hidden videos, the largest visible one is the player
  const MIN_VIDEO_WIDTH = 400;
  const MIN_VIDEO_HEIGHT = 220;

  function isActuallyVisible(el) {
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && parseFloat(style.opacity) > 0;
  }

  function videoSource(video) {
    return {
      src: video.currentSrc,
      attribute: video.getAttribute('src'),
      sources: Array.from(video.querySelectorAll('source'), source => source.src).join('\n'),
      object: video.srcObject
    };
  }

  function matchesSource(saved, source) {
    return saved && saved.src === source.src && saved.attribute === source.attribute &&
      saved.sources === source.sources && saved.object === source.object;
  }

  function isBackgroundVideo(video) {
    const silent = video.muted || video.volume === 0;
    const short = Number.isFinite(video.duration) && video.duration > 0 && video.duration < 30;
    const passive = getComputedStyle(video).pointerEvents === 'none';
    return !video.controls && silent && video.loop && (short || passive);
  }

  function pickMainVideo() {
    let best = null, bestScore = 0;
    const fullscreen = getFullscreenElement();
    document.querySelectorAll('video').forEach(v => {
      const source = videoSource(v);
      if (matchesSource(ignoredVideos.get(v), source)) return;
      const inFullscreen = fullscreen && (fullscreen === v || fullscreen.contains(v));
      if (!inFullscreen && !matchesSource(allowedVideos.get(v), source) && isBackgroundVideo(v)) return;
      const r = v.getBoundingClientRect();
      if (r.width < MIN_VIDEO_WIDTH || r.height < MIN_VIDEO_HEIGHT) return;
      if (r.bottom < 0 || r.right < 0 || r.top > window.innerHeight || r.left > window.innerWidth) return;
      if (!isActuallyVisible(v)) return;
      const score = r.width * r.height * (inFullscreen ? 1000 : 1);
      if (score > bestScore) { bestScore = score; best = v; }
    });
    return best;
  }

  function scan(full) {
    if (GM_getValue(disabledKey, false)) {
      removeOverlay();
      return;
    }
    if (!full && currentVideo && currentVideo.isConnected) return;
    const video = pickMainVideo();
    if (!video) {
      removeOverlay();
      return;
    }
    if (video.readyState >= 1 || video.src || video.currentSrc) {
      ensureOverlay(video);
    } else {
      removeOverlay();
    }
  }

  let scanQueued = false;
  function scheduleScan() {
    if (scanQueued) return;
    scanQueued = true;
    setTimeout(() => { scanQueued = false; scan(false); }, 1000);
  }

  loadSaved(() => {
    window.addEventListener('message', e => {
      if (window.top !== window && e.source === window.parent && e.data?.type === 'dualsubs:restore-videos') {
        restoreVideos();
      }
    });
    if (window.top === window) {
      GM_registerMenuCommand(t('excludedSites'), showExcludedSites);
      GM_registerMenuCommand(t('restoreVideos'), restoreVideos);
    }
    document.addEventListener('loadedmetadata', () => scan(true), true);
    document.addEventListener('fullscreenchange', () => scan(true));
    scan(true);
    new MutationObserver(scheduleScan).observe(document.documentElement, { childList: true, subtree: true });
    setInterval(() => scan(true), 3000);
  });
})();
