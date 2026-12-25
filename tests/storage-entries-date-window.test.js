'use strict';

const assert = require('node:assert/strict');
const listEntries = require('../lib/server/entries-list');

describe('entries list dateString range index', function () {
  const lower = '2026-01-01T12:00:00Z';
  const upper = '2026-01-02T13:00:00Z';
  const sort = { date: -1 };

  function collection (failure) {
    const calls = [];
    return {
      calls,
      find: function (filter) {
        const call = { filter };
        calls.push(call);
        return {
          sort: function (value) { call.sort = value; return this; },
          hint: function (value) { call.hint = value; return this; },
          limit: function (value) { call.limit = value; return this; },
          toArray: async function () {
            if (call.hint && failure) throw failure;
            return ['result'];
          }
        };
      }
    };
  }

  it('hints the dateString index without changing bounds, sort, visibility or count', async function () {
    const db = collection();
    const filter = { dateString: { $gte: lower, $lte: upper }, isValid: { $ne: false } };
    const before = JSON.stringify(filter);
    assert.deepEqual(await listEntries(db, filter, sort, { count: '5760' }), ['result']);
    assert.deepEqual(db.calls, [{ filter, sort, hint: 'dateString_1', limit: 5760 }]);
    assert.equal(JSON.stringify(filter), before);
  });

  it('keeps strict bounds and legacy second/millisecond formats verbatim', async function () {
    const db = collection();
    const filter = { dateString: { $gt: '2026-01-01T12:00:00.000Z', $lt: upper } };
    await listEntries(db, filter, sort, { count: 10 });
    assert.equal(db.calls[0].hint, 'dateString_1');
    assert.strictEqual(db.calls[0].filter, filter);
  });

  it('does not rewrite offset, non-string, open-ended, wide or complex ranges', async function () {
    const filters = [
      { dateString: { $gte: '2026-01-01T12:00:00+01:00', $lte: upper } },
      { dateString: { $gte: 123, $lte: upper } },
      { dateString: { $gte: lower } },
      { dateString: { $gte: lower, $lte: '2026-01-04T12:00:00Z' } },
      { dateString: { $gte: upper, $lte: lower } },
      { dateString: { $gte: lower, $lte: upper }, type: 'sgv' },
      { date: { $gte: 123, $lte: 456 } },
      { $or: [{ dateString: { $gte: lower, $lte: upper } }] }
    ];
    for (const filter of filters) {
      const db = collection();
      await listEntries(db, filter, sort, { count: 2 });
      assert.deepEqual(db.calls, [{ filter, sort, limit: 2 }]);
    }
  });

  it('leaves custom sorts unchanged', async function () {
    const db = collection();
    const filter = { dateString: { $gte: lower, $lte: upper } };
    const custom = { dateString: -1 };
    await listEntries(db, filter, custom, {});
    assert.deepEqual(db.calls, [{ filter, sort: custom }]);
  });

  it('does not query for a zero count', async function () {
    const db = collection();
    assert.deepEqual(await listEntries(db, { dateString: { $gte: lower, $lte: upper } }, sort, { count: '0' }), []);
    assert.deepEqual(db.calls, []);
  });

  it('falls back to the original query only when the index is missing', async function () {
    const db = collection(Object.assign(new Error('hint provided does not correspond to an existing index'), { code: 2 }));
    const filter = { dateString: { $gte: lower, $lte: upper } };
    assert.deepEqual(await listEntries(db, filter, sort, { count: 10 }), ['result']);
    assert.deepEqual(db.calls, [
      { filter, sort, hint: 'dateString_1', limit: 10 },
      { filter, sort, limit: 10 }
    ]);
  });

  it('propagates unrelated failures without retrying', async function () {
    const failure = Object.assign(new Error('connection lost'), { code: 2 });
    const db = collection(failure);
    await assert.rejects(listEntries(db, { dateString: { $gte: lower, $lte: upper } }, sort, {}), err => err === failure);
    assert.equal(db.calls.length, 1);
  });
});
