// Security rules for the limit of 250 frames per shop (shopCounts/{shopId})
// and the closed old library. Run in the emulator (npm run test:rules).
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, writeBatch, serverTimestamp, increment } from 'firebase/firestore';
import { makeEnv, seed, addProduct, ADMIN, A, B, CUSTOMER, VERIFIED, ANON, draft } from './helpers.mjs';

var env;
before(async function () { env = await makeEnv(); });
beforeEach(async function () { await seed(env); });
after(async function () { if (env) await env.cleanup(); });

function as(uid, token) { return env.authenticatedContext(uid, token).firestore(); }
function setCount(shopId, n) {
  return env.withSecurityRulesDisabled(function (ctx) { return setDoc(doc(ctx.firestore(), 'shopCounts', shopId), { n: n, last: '', updatedAt: serverTimestamp() }); });
}
async function getCount(shopId) {
  var n;
  await env.withSecurityRulesDisabled(async function (ctx) { var s = await getDoc(doc(ctx.firestore(), 'shopCounts', shopId)); n = s.exists() ? s.data().n : null; });
  return n;
}
function step(last, by) { return { n: increment(by), last: last, updatedAt: serverTimestamp() }; }
function remove(db, shopId, id) {
  var b = writeBatch(db);
  b.delete(doc(db, 'products', id));
  b.set(doc(db, 'shopCounts', shopId), step(id, -1), { merge: true });
  return b.commit();
}

test('frame 250 is accepted, 251 is not, for the shop and the admin; deleting one makes room', async function () {
  var a = as(A, VERIFIED), admin = as(ADMIN, VERIFIED);
  await setCount(A, 249);
  await assertSucceeds(addProduct(a, 'f250', draft(A)));
  assert.equal(await getCount(A), 250);
  await assertFails(addProduct(a, 'f251', draft(A)));
  await assertFails(addProduct(admin, 'f251', draft(A)));
  await assertSucceeds(addProduct(as(B, VERIFIED), 'b3', draft(B)));       // other shops are not affected
  await assertSucceeds(updateDoc(doc(a, 'products', 'f250'), { name: 'Still editable', updatedAt: serverTimestamp() }));
  await assertSucceeds(remove(a, A, 'f250'));
  assert.equal(await getCount(A), 249);
  await assertSucceeds(addProduct(admin, 'f251', draft(A)));
});

test('a frame can\'t be added without being counted', async function () {
  var a = as(A, VERIFIED);
  await assertFails(setDoc(doc(a, 'products', 'x1'), draft(A)));                          // no count
  await assertFails(addProduct(a, 'x1', draft(A), { n: 2 }));                             // count not raised
  await assertFails(addProduct(a, 'x1', draft(A), { n: 0 }));
  await assertFails(addProduct(a, 'x1', draft(A), { n: increment(2) }));
  await assertFails(addProduct(a, 'x1', draft(A), { last: 'other' }));
  // deleted with its count, then put back without one
  await assertSucceeds(addProduct(a, 'x0', draft(A)));
  await assertSucceeds(remove(a, A, 'x0'));
  await assertFails(setDoc(doc(a, 'products', 'x0'), draft(A)));
  // naming it in a write that lowers the number, or as the first count
  var d = writeBatch(a);
  d.delete(doc(a, 'products', 'pA2'));
  d.set(doc(a, 'products', 'x1'), draft(A));
  d.set(doc(a, 'shopCounts', A), step('x1', -1), { merge: true });
  await assertFails(d.commit());
  // two writes to the number in one batch
  var e = writeBatch(a);
  e.delete(doc(a, 'products', 'pA2'));
  e.set(doc(a, 'products', 'x1'), draft(A));
  e.set(doc(a, 'shopCounts', A), step('pA2', -1), { merge: true });
  e.set(doc(a, 'shopCounts', A), step('x1', 1), { merge: true });
  await assertFails(e.commit());
  // two frames, one count
  var b = writeBatch(a);
  b.set(doc(a, 'products', 'x1'), draft(A));
  b.set(doc(a, 'products', 'x2'), draft(A));
  b.set(doc(a, 'shopCounts', A), step('x2', 1), { merge: true });
  await assertFails(b.commit());
  assert.equal(await getCount(A), 2);
});

test('the number can\'t be lowered, reset or removed without deleting a frame', async function () {
  var a = as(A, VERIFIED), ref = doc(a, 'shopCounts', A);
  await assertFails(setDoc(ref, { n: 0, last: '', updatedAt: serverTimestamp() }));
  await assertFails(setDoc(ref, step('pA2', -1), { merge: true }));                       // frame still there
  await assertFails(setDoc(ref, step('nope', -1), { merge: true }));                      // never existed
  await assertFails(setDoc(ref, step('pB2', -1), { merge: true }));                       // another shop's
  await assertFails(deleteDoc(ref));
  // one deletion can't lower it twice
  var b = writeBatch(a);
  b.delete(doc(a, 'products', 'pA2'));
  b.set(ref, step('pA2', -1), { merge: true });
  b.set(ref, step('pA2', -1), { merge: true });
  await assertFails(b.commit());
  await assertSucceeds(remove(a, A, 'pA2'));
  await assertFails(setDoc(ref, step('pA2', -1), { merge: true }));                       // already gone
  // strangers
  await assertFails(getDoc(doc(as(B, VERIFIED), 'shopCounts', A)));
  await assertFails(setDoc(doc(as(B, VERIFIED), 'shopCounts', A), step('x', 1), { merge: true }));
  await assertFails(setDoc(doc(as(CUSTOMER, VERIFIED), 'shopCounts', CUSTOMER), { n: 0, last: '', updatedAt: serverTimestamp() }));
});

test('a shop older than the limit gets its number once, then adds frames; the admin can correct it', async function () {
  await env.withSecurityRulesDisabled(function (ctx) { return deleteDoc(doc(ctx.firestore(), 'shopCounts', A)); });
  var a = as(A, VERIFIED), ref = doc(a, 'shopCounts', A);
  await assertSucceeds(getDoc(ref));
  await assertFails(addProduct(a, 'x1', draft(A)));                                       // not before it is counted
  await assertSucceeds(setDoc(ref, { n: 2, last: '', updatedAt: serverTimestamp() }));
  await assertFails(setDoc(ref, { n: 0, last: '', updatedAt: serverTimestamp() }));       // only once
  await assertSucceeds(addProduct(a, 'x1', draft(A)));
  await assertSucceeds(setDoc(doc(as(ADMIN, VERIFIED), 'shopCounts', A), { n: 7, last: '', updatedAt: serverTimestamp() }));
});

test('nobody can add to the old library; its owner can still read and delete it', async function () {
  var a = as(A, VERIFIED);
  await assertFails(setDoc(doc(a, 'users', A, 'frames', 'new1'), { x: 1 }));
  await assertFails(updateDoc(doc(a, 'users', A, 'frames', 'old1'), { x: 1 }));
  await assertFails(setDoc(doc(as('anonDevice', ANON), 'users', 'anonDevice', 'junk', 'j1'), { x: 1 }));
  await assertSucceeds(getDocs(collection(a, 'users', A, 'frames')));
  await assertFails(deleteDoc(doc(as(B, VERIFIED), 'users', A, 'frames', 'old1')));
  await assertSucceeds(deleteDoc(doc(a, 'users', A, 'frames', 'old1')));
});
