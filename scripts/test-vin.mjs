import assert from 'node:assert/strict';
import { extractVin, isValidVinCheckDigit, mapObjectFitCoverCrop, normalizeVin } from '../src/lib/vin.js';

const VALID = ['1HGCM82633A004352', '11111111111111111', '1M8GDM9AXKP042788'];
const INVALID = ['1HGCM82633A004353', '1HGCM82633A004351', '12345678901234567'];

for (const vin of VALID) {
  assert.equal(isValidVinCheckDigit(vin), true, `${vin} should pass the check digit`);
  assert.equal(extractVin(vin), vin);
}

for (const vin of INVALID) {
  assert.equal(vin.length, 17);
  assert.equal(isValidVinCheckDigit(vin), false, `${vin} should fail the check digit`);
}

assert.equal(isValidVinCheckDigit(''), false);
assert.equal(isValidVinCheckDigit('1HGCM82633A00435'), false);
assert.equal(isValidVinCheckDigit('1HGCM82633A00435I'), false);

assert.equal(extractVin('VIN: 1hgcm82633a004352'), '1HGCM82633A004352');
assert.equal(extractVin('*1HGCM82633A004352*'), '1HGCM82633A004352');
assert.equal(extractVin('https://example.com/sticker?vin=1HGCM82633A004352'), '1HGCM82633A004352');
assert.equal(extractVin('{"vin":"1HGCM82633A004352"}'), '1HGCM82633A004352');
assert.equal(extractVin('1HGCMO2633A004352'), '1HGCM02633A004352');
assert.equal(normalizeVin(' 1hg-cm8 2633 a004352 '), '1HGCM82633A004352');

const wideCover = mapObjectFitCoverCrop(1000, 500, 500, 500, { x: 50, y: 200, width: 400, height: 80 });
assert.deepEqual(wideCover, { x: 300, y: 200, width: 400, height: 80 });

const tallCover = mapObjectFitCoverCrop(1000, 1000, 400, 200, { x: 40, y: 60, width: 320, height: 40 });
assert.deepEqual(tallCover, { x: 100, y: 400, width: 800, height: 100 });

assert.equal(mapObjectFitCoverCrop(0, 100, 100, 100, { x: 0, y: 0, width: 10, height: 10 }), null);

console.log('vin tests passed');
