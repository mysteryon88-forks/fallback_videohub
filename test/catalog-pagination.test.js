const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');

const settle = () => new Promise(resolve => setImmediate(resolve));
function catalog(fetchCatalog) {
  const elements = new Map();
  function element() {
    return {
      value: '', dataset: {}, style: {}, classList: { toggle() {}, remove() {} },
      querySelector: element, append() {}, appendChild(child) { this.last = child; },
      replaceChildren(child) { this.last = child; },
      addEventListener(type, fn) { this[type] = fn; }
    };
  }
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
    querySelectorAll: () => [], addEventListener() {}, createElement: element, createTextNode: element
  };
  const window = {
    location: {}, localStorage: { getItem: () => '1' },
    REMOVI_CLIENT: {
      fetchCatalog, FILTERS: [], SETTINGS: { initial: 30, batch: 10, max: 60 },
      buildChannelUrl: String, buildPlayerUrl: String
    }
  };
  const timers = new Map();
  let observer, id = 0;
  vm.runInNewContext(readFileSync(require.resolve('../scripts/app.js'), 'utf8'), {
    window, document,
    setTimeout(fn) { timers.set(++id, fn); return id; },
    clearTimeout(key) { timers.delete(key); },
    IntersectionObserver: class {
      constructor(callback) { this.notify = () => callback([{ isIntersecting: true }]); }
      observe() { observer = this; }
      disconnect() { observer = null; }
    }
  });
  return {
    reset: window.clearSearch, sentinel: document.getElementById('sentinel'),
    intersect() { observer?.notify(); },
    timer() { const [key, fn] = timers.entries().next().value; timers.delete(key); return fn; },
    get watching() { return Boolean(observer); }
  };
}

test('new view ignores queued timers and observes again after each page', async () => {
  const offsets = [];
  const feed = catalog(async ({ offset, limit }) => {
    offsets.push(offset);
    return { items: Array(limit).fill({}), total: 100 };
  });
  await settle();
  feed.intersect();
  const old = feed.timer();
  feed.reset();
  await settle();
  old();
  await settle();
  assert.deepEqual(offsets, [0, 0]);
  for (const offset of [30, 40, 50]) {
    feed.intersect();
    feed.timer()();
    assert.equal(feed.watching, false);
    await settle();
    assert.equal(offsets.at(-1), offset);
    assert.equal(feed.watching, offset < 50);
  }
});

test('later page error waits for explicit retry at the same offset', async () => {
  const offsets = [];
  const feed = catalog(async ({ offset, limit }) => {
    offsets.push(offset);
    if (offsets.length === 2) throw Error('offline');
    return { items: Array(limit).fill({}), total: 40 };
  });
  await settle();
  feed.intersect();
  feed.timer()();
  await settle();
  assert.equal(feed.watching, false);
  feed.sentinel.last.click();
  await settle();
  assert.deepEqual(offsets, [0, 30, 30]);
  assert.equal(feed.watching, false);
});
