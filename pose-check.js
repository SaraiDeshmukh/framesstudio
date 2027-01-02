// Sanity checks on the first readings of a face, so a bad one can't draw the
// frame far too wide or too narrow. No DOM: unit-tested (tests/pose-check.test.mjs).

import { canonicalPoint, eulerFromMatrix } from './headpose.js';

// outer eye corners, and the sides of the face
var PAIRS = [[33, 263], [234, 454]];

function flat(a, b) { return Math.hypot(b[0] - a[0], b[1] - a[1]); }

// Face size in pixels per canonical mm, from the flat picture alone.
export function faceScale(lm, w, h) {
  var best = 0;
  PAIRS.forEach(function (p) {
    var a = lm[p[0]], b = lm[p[1]];
    var s = flat([a.x * w, a.y * h], [b.x * w, b.y * h]) / flat(canonicalPoint(p[0]), canonicalPoint(p[1]));
    if (s > best) best = s;
  });
  return best;
}

// False when the 3D fit disagrees badly with the size of the face in the
// picture. Only judged when the face is roughly towards the camera.
export function plausiblePose(pose, lm, w, h) {
  if (Math.abs(eulerFromMatrix(pose.R).yaw) > 0.5) return true;
  var s = faceScale(lm, w, h);
  if (!(s > 0)) return false;
  var r = pose.s / s;
  return r > 0.7 && r < 1.4;
}
