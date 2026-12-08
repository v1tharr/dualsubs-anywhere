const { parseVTT, parseSubtitles, findCue } = require('../src/srt-parser');

test('reads VTT with short timestamps, identifiers, settings and multiline cues', () => {
  const cues = parseVTT(`WEBVTT

intro
00:01.250 --> 00:03.500 line:90% position:50% align:center
Hello
there!

01:02:03.000 --> 01:02:05.250
Another cue
`);
  expect(cues).toEqual([
    { start: 1.25, end: 3.5, text: 'Hello\nthere!' },
    { start: 3723, end: 3725.25, text: 'Another cue' }
  ]);
  expect(findCue(cues, 2)).toBe('Hello\nthere!');
});

test.each(['\n', '\r\n', '\r'])('accepts BOM, header metadata and line endings %j', newline => {
  const text = '\uFEFFWEBVTT captions\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:0\n \t\n00:01.000 --> 00:02.000\nПривет!';
  expect(parseVTT(text.replace(/\n/g, newline))).toEqual([
    { start: 1, end: 2, text: 'Привет!' }
  ]);
});

test('ignores NOTE, STYLE and REGION blocks including fake cues in comments', () => {
  const text = `WEBVTT

NOTE explanatory comment
00:00.000 --> 00:05.000
This is not a cue

STYLE
::cue { color: lime; }

REGION
id:main
width:80%

00:01.000 --> 00:02.000 region:main
Actual cue
`;
  expect(parseVTT(text)).toEqual([{ start: 1, end: 2, text: 'Actual cue' }]);
});

test('strips VTT markup and inline timestamps, then decodes text entities safely', () => {
  const cues = parseVTT(`WEBVTT

00:00.000 --> 00:05.000
<v Alice><c.green><b>Hello</b></c> <00:01.000><i>world</i></v>
&amp; &lt;b&gt; &#39; &#x1F600; &nbsp; &lrm;&rlm;
`);
  expect(cues[0].text).toBe("Hello world\n& <b> ' 😀 \u00A0 \u200E\u200F");
});

test('replaces invalid numeric character references without throwing', () => {
  expect(parseVTT('WEBVTT\n\n00:00.000 --> 00:01.000\n&#0; &#xD800; &#1114112;')[0].text)
    .toBe('\uFFFD \uFFFD \uFFFD');
});

test.each([
  'bad --> 00:02.000',
  '00:01.000 --> bad',
  '00:60.000 --> 00:61.000',
  '00:02.000 --> 00:01.000',
  '00:01.000 --> 00:01.000',
  '00:01.00 --> 00:02.000'
])('skips invalid VTT cue timings %s', timing => {
  const text = 'WEBVTT\n\n' + timing + '\nInvalid\n\n00:03.000 --> 00:04.000\nValid';
  expect(parseVTT(text)).toEqual([{ start: 3, end: 4, text: 'Valid' }]);
});

test('skips empty cues and requires the WEBVTT header', () => {
  expect(parseVTT('WEBVTT\n\n00:01.000 --> 00:02.000\n<i></i>')).toEqual([]);
  expect(parseVTT('00:01.000 --> 00:02.000\nMissing header')).toEqual([]);
});

test('recognizes VTT content and uppercase extensions while retaining SRT parsing', () => {
  const vtt = '\uFEFFWEBVTT\n\n00:01.000 --> 00:02.000\nVTT cue';
  expect(parseSubtitles(vtt)).toEqual([{ start: 1, end: 2, text: 'VTT cue' }]);
  expect(parseSubtitles(vtt, 'folder/CAPTIONS.VTT')).toEqual(parseVTT(vtt));
  expect(parseSubtitles('invalid', 'bad.vtt')).toEqual([]);
  expect(parseSubtitles('1\n00:00:01,000 --> 00:00:02,000\nSRT cue', 'subtitles.srt'))
    .toEqual([{ start: 1, end: 2, text: 'SRT cue' }]);
});
