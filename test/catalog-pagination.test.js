const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { setImmediate: settle } = require('node:timers/promises');

// Drive the real page through its observer and filter controls. Keep the
// observer's delayed callbacks separate from the network response queue.
function catalog() {
  const timers = [];
  const requests = [];
  let intersect;
  const element = () => ({
    dataset: {}, style: {}, classList: { toggle() {}, remove() {} },
    addEventListener() {}, querySelector: element, replaceChildren() {},
    append() {}, appendChild() {}
  });
  const cards = [];
  const grid = {
    set innerHTML(value) { assert.equal(value, ''); cards.length = 0; },
    appendChild(card) { cards.push(card.dataset.category); }
  };
  const window = {
    location: {}, localStorage: { getItem: () => '1' }, scrollTo() {},
    REMOVI_CLIENT: {
      FILTERS: [], SETTINGS: { initial: 30, batch: 10, max: 60 },
      buildPlayerUrl: String, buildChannelUrl: String,
      fetchCatalog({ filter, offset, limit }) {
        return new Promise(resolve => requests.push({
          filter, offset,
          finish: () => resolve({ total: 100, items: Array(limit).fill({ category: filter }) })
        }));
      }
    }
  };
  const context = {
    window,
    document: {
      getElementById: id => id === 'cardsGrid' ? grid : element(),
      createElement: element, createTextNode: String, querySelectorAll: () => [], addEventListener() {}
    },
    IntersectionObserver: class {
      constructor(callback) { intersect = () => callback([{ isIntersecting: true }]); }
      observe() {}
    },
    setTimeout: callback => timers.push(callback)
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../scripts/app.js'), 'utf8'), context);
  return {
    requests, cards,
    filter: category => window.chipClick({ dataset: { category } }),
    queue() { intersect(); return timers.shift(); }
  };
}

test('a queued callback from an old filter cannot fetch or lock the new feed', async () => {
  const page = catalog();
  page.requests[0].finish();
  await settle();
  const stale = page.queue();
  page.filter('ambient');
  page.requests[1].finish();
  await settle();

  stale();
  assert.equal(page.requests.length, 2);
  for (const offset of [30, 40, 50]) {
    page.queue()();
    const next = page.requests.at(-1);
    assert.equal(next.offset, offset);
    next.finish();
    await settle();
  }
  assert.deepEqual(page.cards, Array(60).fill('ambient'));
  assert.equal(page.queue(), undefined);
});

test('an old response cannot append cards or unlock an in-flight replacement', async () => {
  const page = catalog();
  page.filter('ambient');
  page.requests[0].finish();
  await settle();
  assert.equal(page.cards.length, 0);
  assert.equal(page.queue(), undefined);

  page.requests[1].finish();
  await settle();
  page.queue()();
  assert.equal(page.requests[2].offset, 30);
  page.requests[2].finish();
  await settle();
  assert.deepEqual(page.cards, Array(40).fill('ambient'));
});
