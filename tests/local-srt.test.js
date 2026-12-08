const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { decodeSubtitleBytes, parseSRT } = require('../src/srt-parser');

const core = fs.readFileSync(path.join(__dirname, '../src/core.js'), 'utf8');
const pickFileSource = core.slice(core.indexOf('  function pickFile(slot) {'), core.indexOf('  function applyCues('));
const timing = '1\n00:00:01,000 --> 00:00:03,000\n';
const cp1251 = Buffer.concat([
  Buffer.from(timing),
  Buffer.from([0xCF, 0xEE, 0xF1, 0xEB, 0xF3, 0xF8, 0xE0, 0xE9, 0x21])
]);

test.each([
  ['Windows-1251', cp1251, 'Послушай!'],
  ['UTF-8', Buffer.from(timing + 'Привет, мир!'), 'Привет, мир!'],
  ['UTF-8 with BOM', Buffer.from('\uFEFF' + timing + 'Привет!'), 'Привет!']
])('loads a local %s SRT through the file picker', (_, bytes, expectedText) => {
  const file = { name: 'subtitles.srt' };
  const input = { files: [file], click: jest.fn() };
  let reader;
  const applyCues = jest.fn();
  const context = vm.createContext({
    activeSlot: null,
    document: { createElement: () => input },
    window: { DualSubs: { decodeSubtitleBytes } },
    Uint8Array,
    FileReader: class {
      constructor() {
        reader = this;
      }
      readAsArrayBuffer(selectedFile) {
        expect(selectedFile).toBe(file);
        this.result = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      }
    },
    applyCues
  });
  vm.runInContext(pickFileSource, context);

  context.pickFile('top');
  expect(input.click).toHaveBeenCalledTimes(1);
  input.onchange();
  context.activeSlot = 'bottom';
  reader.onload();

  expect(applyCues).toHaveBeenCalledWith('top', expect.any(String), file.name);
  expect(parseSRT(applyCues.mock.calls[0][1])).toEqual([
    { start: 1, end: 3, text: expectedText }
  ]);
});
