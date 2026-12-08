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
