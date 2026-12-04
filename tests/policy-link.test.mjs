// The section and trip must both survive a real checkout link's URL round-trip.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const checkout=readFileSync(new URL('../reserve.html',import.meta.url),'utf8');
const page=readFileSync(new URL('../trip.html',import.meta.url),'utf8');
const template=checkout.match(/<a href="([^"]+)">cancellation policy<\/a>/)?.[1];
assert.ok(template,'Checkout must have a cancellation-policy link');
for(const id of ['receipt-test','mt-mariglem-raa1','mt-pulag-akiki']){
 const href=vm.runInNewContext('`'+template+'`',{T:{id},encodeURIComponent});
 const url=new URL(href,'https://example.test/trailpeak/reserve.html?env=staging');
 assert.equal(url.pathname,'/trailpeak/trip.html');
 assert.equal(url.hash,'#'+id,'Policy link must keep the original trip');
 assert.equal(url.searchParams.get('section'),'cancellation-policy','Policy link must select the policy');
 assert.equal(new URL(url.href).searchParams.get('section'),'cancellation-policy','Selection must survive reload/share');
}
assert.match(page,/<h2 id="cancellation-policy" tabindex="-1">Cancellation policy<\/h2>/);
assert.match(page,/tripById\(location\.hash\.slice\(1\)\)/,'Legacy trip hash routing must stay supported');
console.log('Cancellation link keeps its trip and section through navigation and reload.');
