import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalPoint, estimateHeadPose, project, focalLengthPx } from '../headpose.js';
import { faceScale, plausiblePose } from '../pose-check.js';

// a straight-on canonical face, about 300 px wide in a 720 x 1280 picture
const W = 720, H = 1280;
function face() {
  const f = focalLengthPx(W, H), s = 2, cam = { f, zRef: 0, cx: W / 2, cy: H / 2 };
  return Array.from({ length: 468 }, (_, i) => {
    const p = canonicalPoint(i), Z = p[2] * s;
    const q = project([W / 2 + p[0] * s, H / 2 + p[1] * s, Z], cam);
    return { x: q[0] / W, y: q[1] / H, z: Z / W };
  });
}

test('a good reading passes the size check', () => {
  const lm = face(), pose = estimateHeadPose(lm, W, H);
  assert.ok(faceScale(lm, W, H) > 1);
  assert.equal(plausiblePose(pose, lm, W, H), true);
});

test('a fit far wider or narrower than the face is refused', () => {
  const lm = face(), pose = estimateHeadPose(lm, W, H);
  assert.equal(plausiblePose({ ...pose, s: pose.s * 2 }, lm, W, H), false);
  assert.equal(plausiblePose({ ...pose, s: pose.s * 0.5 }, lm, W, H), false);
});
