import assert from 'node:assert/strict';
import {
  checkServiceArea,
  extractZip,
  haversineMiles,
  normalizeAllowedZips,
  outOfAreaMessage,
} from '../src/lib/serviceArea.js';
import { lookupZip } from '../src/lib/zipCentroids.js';

assert.equal(haversineMiles(32.7767, -96.797, 32.7767, -96.797), 0);

const oneDegree = haversineMiles(0, 0, 1, 0);
assert.ok(Math.abs(oneDegree - 69.093) < 0.02, `expected ~69.093 miles per degree, got ${oneDegree}`);
assert.ok(Math.abs(haversineMiles(0, 0, 0, 1) - oneDegree) < 0.001);

const dallas = { lat: 32.7767, lng: -96.797 };
const north = { lat: dallas.lat + 0.3, lng: dallas.lng };
const far = { lat: dallas.lat + 1.2, lng: dallas.lng };
const insideMiles = haversineMiles(dallas.lat, dallas.lng, north.lat, north.lng);
const outsideMiles = haversineMiles(dallas.lat, dallas.lng, far.lat, far.lng);
assert.ok(insideMiles < 25, `nearby point should be inside 25 miles, got ${insideMiles}`);
assert.ok(outsideMiles > 25, `distant point should be outside 25 miles, got ${outsideMiles}`);

const dallasArea = {
  id: 'dallas',
  label: 'Dallas, TX storm',
  centerLat: dallas.lat,
  centerLng: dallas.lng,
  radiusMiles: 25,
  active: true,
  allowedZips: ['75001'],
};
const austinArea = {
  id: 'austin',
  label: 'Austin, TX storm',
  centerLat: 30.2672,
  centerLng: -97.7431,
  radiusMiles: 25,
  active: true,
  allowedZips: [],
};

const inside = checkServiceArea({
  enforcementEnabled: true,
  areas: [dallasArea],
  lat: north.lat,
  lng: north.lng,
});
assert.equal(inside.inArea, true);
assert.equal(inside.status, 'in_area');
assert.equal(inside.label, 'Dallas, TX storm');
assert.equal(inside.areaId, 'dallas');
assert.equal(inside.via, 'radius');
assert.ok(inside.miles <= 25);

const outside = checkServiceArea({
  enforcementEnabled: true,
  areas: [dallasArea],
  lat: far.lat,
  lng: far.lng,
});
assert.equal(outside.inArea, false);
assert.equal(outside.status, 'out_of_area');
assert.equal(outside.label, 'Dallas, TX storm');
assert.equal(outOfAreaMessage(outside.label), "We're currently serving the Dallas, TX storm area. Leave your info and we'll let you know when we're near you.");

const edge = haversineMiles(dallas.lat, dallas.lng, dallas.lat + 0.2, dallas.lng);
const onTheLine = checkServiceArea({
  enforcementEnabled: true,
  areas: [{ ...dallasArea, radiusMiles: edge, allowedZips: [] }],
  lat: dallas.lat + 0.2,
  lng: dallas.lng,
});
assert.equal(onTheLine.inArea, true, 'a point exactly on the radius is inside');

const justPast = checkServiceArea({
  enforcementEnabled: true,
  areas: [{ ...dallasArea, radiusMiles: edge - 0.05, allowedZips: [] }],
  lat: dallas.lat + 0.2,
  lng: dallas.lng,
});
assert.equal(justPast.inArea, false);

const zipOverride = checkServiceArea({
  enforcementEnabled: true,
  areas: [dallasArea, austinArea],
  lat: austinArea.centerLat,
  lng: austinArea.centerLng,
  zip: '75001-1234',
});
assert.equal(zipOverride.inArea, true);
assert.equal(zipOverride.via, 'zip_list');
assert.equal(zipOverride.areaId, 'dallas');

const inAustin = checkServiceArea({
  enforcementEnabled: true,
  areas: [dallasArea, austinArea],
  lat: austinArea.centerLat,
  lng: austinArea.centerLng,
  zip: '78701',
});
assert.equal(inAustin.inArea, true);
assert.equal(inAustin.areaId, 'austin');
assert.equal(inAustin.via, 'radius');

assert.deepEqual(
  checkServiceArea({ enforcementEnabled: false, areas: [dallasArea], lat: far.lat, lng: far.lng }),
  { enforced: false, inArea: true, status: 'open', label: null, areaId: null, miles: null, via: 'open' },
);

const inactive = checkServiceArea({
  enforcementEnabled: true,
  areas: [{ ...dallasArea, active: false }],
  lat: far.lat,
  lng: far.lng,
});
assert.equal(inactive.enforced, false);
assert.equal(inactive.inArea, true);

const missingPoint = checkServiceArea({
  enforcementEnabled: true,
  areas: [dallasArea],
  lat: null,
  lng: null,
  zip: '',
});
assert.equal(missingPoint.inArea, false);
assert.equal(missingPoint.via, 'unlocated');
assert.equal(missingPoint.label, 'Dallas, TX storm');

assert.equal(checkServiceArea({
  enforcementEnabled: true,
  areas: [dallasArea],
  lat: 'nope',
  lng: 400,
}).inArea, false);

assert.equal(extractZip('Dallas, TX 75201-1234'), '75201');
assert.equal(extractZip('Website popup lead'), '');
assert.deepEqual(normalizeAllowedZips('75001, 75201\n78701 and 75201'), ['75001', '75201', '78701']);

const centroid = lookupZip('75201');
assert.ok(centroid, '75201 should be in the bundled ZIP file');
assert.ok(Math.abs(centroid.lat - 32.79) < 0.2);
assert.ok(Math.abs(centroid.lng + 96.8) < 0.2);
assert.equal(lookupZip('00000'), null);
assert.equal(lookupZip('75201-9999')?.lat, centroid.lat);

const defaultRadius = checkServiceArea({
  enforcementEnabled: true,
  areas: [{ label: 'Storm', centerLat: dallas.lat, centerLng: dallas.lng, active: true }],
  lat: north.lat,
  lng: north.lng,
});
assert.equal(defaultRadius.inArea, true);

console.log('service area tests passed');
