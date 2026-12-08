const fs = require('fs');
const path = require('path');
const vm = require('vm');

const core = fs.readFileSync(path.join(__dirname, '../src/core.js'), 'utf8');
const selectionSource = core.slice(core.indexOf('  function videoSource('), core.indexOf('  function scan('));

function video(options = {}) {
  const element = {
    currentSrc: 'movie.mp4', srcObject: null,
    controls: false, muted: false, volume: 1, loop: false, duration: 5400,
    getAttribute: () => 'movie.mp4',
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 800, bottom: 450, width: 800, height: 450 }),
    ...options
  };
  return element;
}

function setup(videos, fullscreen = null) {
  const ignoredVideos = new WeakMap();
  const allowedVideos = new WeakMap();
  const context = vm.createContext({
    document: { querySelectorAll: () => videos },
    window: { innerWidth: 1280, innerHeight: 720 },
    MIN_VIDEO_WIDTH: 400, MIN_VIDEO_HEIGHT: 220,
    ignoredVideos, allowedVideos,
    getComputedStyle: v => ({ pointerEvents: v.passive ? 'none' : 'auto' }),
    isActuallyVisible: () => true,
    getFullscreenElement: () => fullscreen
  });
  vm.runInContext(selectionSource, context);
  return context;
}

test('skips a short silent loop but keeps an ordinary short video', () => {
  const background = video({ muted: true, loop: true, duration: 8 });
  const clip = video({ duration: 12 });
  expect(setup([background, clip]).pickMainVideo()).toBe(clip);
});

test('keeps long muted loops with interactive player layers', () => {
  const movie = video({ muted: true, loop: true });
  expect(setup([movie]).pickMainVideo()).toBe(movie);
});

test('pointer-events none alone does not exclude a player', () => {
  const movie = video({ passive: true });
  expect(setup([movie]).pickMainVideo()).toBe(movie);
});

test('skips a passive silent looping banner', () => {
  expect(setup([video({ passive: true, muted: true, loop: true })]).pickMainVideo()).toBeNull();
});

test('keeps videos with native controls and live streams', () => {
  const controlled = video({ controls: true, muted: true, loop: true, duration: 8 });
  const live = video({ muted: true, loop: true, duration: Infinity });
  expect(setup([controlled]).pickMainVideo()).toBe(controlled);
  expect(setup([live]).pickMainVideo()).toBe(live);
});

test('fullscreen video overrides the background filter and gets priority', () => {
  const fullscreenVideo = video({ muted: true, loop: true, duration: 8 });
  const fullscreen = { contains: v => v === fullscreenVideo };
  expect(setup([video(), fullscreenVideo], fullscreen).pickMainVideo()).toBe(fullscreenVideo);
});

test('hiding persists through scans and resets on source changes', () => {
  const movie = video();
  const context = setup([movie]);
  context.ignoredVideos.set(movie, context.videoSource(movie));
  expect(context.pickMainVideo()).toBeNull();
  expect(context.pickMainVideo()).toBeNull();
  movie.currentSrc = 'episode-2.mp4';
  expect(context.pickMainVideo()).toBe(movie);
});

test('ignores a hidden video even in fullscreen', () => {
  const movie = video();
  const context = setup([movie], movie);
  context.ignoredVideos.set(movie, context.videoSource(movie));
  expect(context.pickMainVideo()).toBeNull();
});

test('manual recovery overrides filtering only for the current source', () => {
  const background = video({ muted: true, loop: true, duration: 8 });
  const context = setup([background]);
  context.allowedVideos.set(background, context.videoSource(background));
  expect(context.pickMainVideo()).toBe(background);
  background.srcObject = {};
  expect(context.pickMainVideo()).toBeNull();
});
