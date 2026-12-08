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
