'use strict';

const countParam = require('./count');

const MAX_WINDOW_MS = 48 * 60 * 60 * 1000;
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

// The legacy API may filter dateString but sort by date. A date index can
// satisfy the sort yet scan the entire collection to apply the string bounds.
// Only steer small, simple, bounded reads toward the existing dateString
// index; retain the exact string comparison, numeric sort and count.
function useDateStringIndex (query, sort) {
  if (!query || !sort || Object.keys(sort).length !== 1 || sort.date !== -1) return false;
  if (Object.keys(query).some(key => key !== 'dateString' && key !== 'isValid')) return false;
  const range = query.dateString;
  if (!range || typeof range !== 'object' || Array.isArray(range) || Object.keys(range).length !== 2) return false;

  const lower = Object.prototype.hasOwnProperty.call(range, '$gte') ? range.$gte : range.$gt;
  const upper = Object.prototype.hasOwnProperty.call(range, '$lte') ? range.$lte : range.$lt;
  if (typeof lower !== 'string' || typeof upper !== 'string'
      || !UTC_TIMESTAMP.test(lower) || !UTC_TIMESTAMP.test(upper)) return false;

  const span = Date.parse(upper) - Date.parse(lower);
  return Number.isFinite(span) && span >= 0 && span <= MAX_WINDOW_MS && lower <= upper;
}

// Index creation may be disabled or incomplete on custom installations.
// Retry only the specific missing-hint error, never a network/query failure.
function missingHint (err) {
  return err && (err.code === 2 || err.code === 27)
    && /hint provided does not correspond to an existing index/i.test(err.message || '');
}

async function listEntries (collection, query, sort, opts) {
  if (countParam.isZeroCount(opts && opts.count)) return [];

  function read (hint) {
    const cursor = collection.find(query).sort(sort);
    if (hint) cursor.hint('dateString_1');
    return countParam.applyCount(cursor, opts).toArray();
  }

  if (!useDateStringIndex(query, sort)) return read(false);

  try {
    return await read(true);
  } catch (err) {
    if (!missingHint(err)) throw err;
    return read(false);
  }
}

module.exports = listEntries;
