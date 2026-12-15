// The search page tells "no trips have dates yet" apart from "your search matched nothing".
// hasUpcoming() in index.html decides which empty message shows.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const start = html.indexOf('function hasUpcoming(');
assert.ok(start > 0, 'index.html defines hasUpcoming()');
const source = html.slice(start, html.indexOf('\n}\n', start) + 2);
const hasUpcoming = vm.runInNewContext(source + ';hasUpcoming');
const trip = dates => ({ departures: dates.map(d => [d, 5]) });
const today = '2026-12-16';
assert.equal(hasUpcoming([], today), false, 'no trips at all');
assert.equal(hasUpcoming([trip(['2026-11-30', '2026-12-07'])], today), false, 'only past dates');
assert.equal(hasUpcoming([trip(['2026-12-16'])], today), true, 'a date today counts');
assert.equal(hasUpcoming([trip(['2026-12-07']), trip(['2027-02-14'])], today), true, 'one later date is enough');
assert.equal(hasUpcoming([{ departures: [['2027-01-10', 0]] }], today), true, 'a full upcoming date still counts as upcoming');
assert.ok(html.includes('New trip dates are on the way'), 'empty message for no dates is on the page');
assert.ok(html.includes('No trips match yet'), 'empty message for a search with no match is kept');
console.log('Search page empty-state checks passed.');
