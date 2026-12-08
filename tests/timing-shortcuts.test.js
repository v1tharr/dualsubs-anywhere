const fs = require('fs');
const path = require('path');
const vm = require('vm');

const core = fs.readFileSync(path.join(__dirname, '../src/core.js'), 'utf8');
const shortcutSource = core.slice(
  core.indexOf('    const timingShortcuts = {'),
  core.indexOf("    document.addEventListener('keydown', onSubtitleKeydown);")
);

function setup() {
  const context = vm.createContext({
    onSubtitleKeydown: null,
    offsetAdjusters: { TOP: jest.fn(() => 0.1), BOTTOM: jest.fn(() => -0.1) },
    document: { querySelector: () => null },
    activeModalCount: 0,
    masterCheckbox: { checked: true },
    toggleSubtitles: jest.fn(),
    panelOpen: false,
    t: (key, ...args) => [key, ...args].join(' '),
    showToast: jest.fn(() => ({ classList: { add: jest.fn() } }))
  });
  vm.runInContext(shortcutSource, context);
  return context;
}

function keyEvent(overrides = {}) {
  return {
    code: 'BracketRight', key: ']', altKey: true,
    ctrlKey: false, metaKey: false, shiftKey: false,
    defaultPrevented: false, isComposing: false,
    composedPath: () => [{ closest: () => null, isContentEditable: false }],
    preventDefault: jest.fn(), stopPropagation: jest.fn(),
    ...overrides
  };
}

test.each([
  ['BracketLeft', 'TOP', -0.1],
  ['BracketRight', 'TOP', 0.1],
  ['Semicolon', 'BOTTOM', -0.1],
  ['Quote', 'BOTTOM', 0.1]
])('%s adjusts only %s by %s seconds', (code, slot, delta) => {
  const context = setup();
  const event = keyEvent({ code });
  context.onSubtitleKeydown(event);
  expect(context.offsetAdjusters[slot]).toHaveBeenCalledWith(delta);
  const otherSlot = slot === 'TOP' ? 'BOTTOM' : 'TOP';
  expect(context.offsetAdjusters[otherSlot]).not.toHaveBeenCalled();
  expect(event.preventDefault).toHaveBeenCalled();
});

test('uses physical key positions with a Russian layout', () => {
  const context = setup();
  context.onSubtitleKeydown(keyEvent({ key: 'ъ', code: 'BracketRight' }));
  expect(context.offsetAdjusters.TOP).toHaveBeenCalledWith(0.1);
});

test.each([
  { altKey: false }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true },
  { isComposing: true }, { defaultPrevented: true },
  { composedPath: () => [{ closest: () => ({}), isContentEditable: false }] },
  { composedPath: () => [{ closest: () => null, isContentEditable: true }] }
])('ignores typing or conflicting event state %#', overrides => {
  const context = setup();
  const event = keyEvent(overrides);
  context.onSubtitleKeydown(event);
  expect(context.offsetAdjusters.TOP).not.toHaveBeenCalled();
  expect(context.offsetAdjusters.BOTTOM).not.toHaveBeenCalled();
  expect(event.preventDefault).not.toHaveBeenCalled();
});

test('pauses timing shortcuts while a modal is open', () => {
  const context = setup();
  context.activeModalCount = 1;
  context.onSubtitleKeydown(keyEvent());
  expect(context.offsetAdjusters.TOP).not.toHaveBeenCalled();
});

test('preserves the master toggle and supports its physical key in Russian', () => {
  const context = setup();
  context.onSubtitleKeydown(keyEvent({ code: 'KeyS', key: 'ы' }));
  expect(context.masterCheckbox.checked).toBe(false);
  expect(context.toggleSubtitles).toHaveBeenCalledWith(false);
});
