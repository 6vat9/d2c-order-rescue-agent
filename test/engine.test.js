import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extract, decide, sanitizeExtraction, validateAddress, estimateMonthlyValue, STATES } from '../src/engine.js';
import { EMAILS, DEMO_TODAY, freshOrders, freshThreads } from '../src/sample-data.js';

const run = (email, { orders = freshOrders(), threads = freshThreads(), options = {} } = {}) =>
  decide({ email, extracted: extract(email.subject, email.body), orders, threads, options: { today: DEMO_TODAY, now: () => '09:00', ...options } });

/* ---------------------------------------------------------------------------- sample inbox */

const expected = {
  1: ['auto', 'Address updated before dispatch'],
  2: ['auto', 'Courier redirect requested'],
  3: ['approval', 'Return + reship queued for approval'],
  4: ['customer', 'Asked which order'],
  5: ['customer', 'Blocked: sender not on order, OTP sent to owner'],
  6: ['customer', 'Asked for missing address details'],
  7: ['auto', 'Status shared, courier delay escalated'],
  8: ['auto', 'Pulled from manifest and relabelled'],
  9: ['human', 'Delivered: escalated with proof of delivery'],
  10: ['auto', 'Restated earlier outcome'],
  11: ['auto', 'Cancelled and refunded'],
  12: ['route', 'Forwarded to partnerships'],
};

for (const email of EMAILS) {
  test(`sample email ${email.id}: ${email.note}`, () => {
    const r = run(email);
    assert.deepEqual([r.lane, r.summary], expected[email.id]);
    assert.ok(r.reply.length > 0, 'always drafts a reply or a routing note');
  });
}

/* ------------------------------------------------------------------- reading the email */

test('extract reads Hinglish, the order number, the new address and its pincode', () => {
  const x = extract('galat address', 'order 503000102 mein galat address daal diya.\n\nNaya address: Flat 304, Sai Residency, Koramangala, Bengaluru 560034');
  assert.deepEqual(x.intents, ['address']);
  assert.equal(x.orderId, '503000102');
  assert.equal(x.pin, '560034');
  assert.equal(x.lang, 'Hinglish');
});

test('sanitizeExtraction drops anything an LLM reader invents outside the schema', () => {
  const x = sanitizeExtraction({ intents: ['address', 'delete_database'], order_id: '12345', pincode: '012345', new_address: 'x'.repeat(500), language: 'English' });
  assert.deepEqual(x.intents, ['address']);
  assert.equal(x.orderId, null);
  assert.equal(x.pin, null);
  assert.equal(x.addr.length, 300);
});

test('validateAddress names what is missing', () => {
  assert.deepEqual(validateAddress('Tower 3, DLF Phase 2, Gurugram', null), ['6-digit pincode']);
  assert.deepEqual(validateAddress('Flat 9B, Aparna Towers, Kondapur, Hyderabad 500084', '500084'), []);
});

/* ------------------------------------------------------------- the rulebook, state by state */

const owner = 'aarav.k@example.com';
const orderIn = (status, pay = 'prepaid') => {
  const orders = freshOrders();
  Object.assign(orders['503000101'], { status, pay, awb: ['placed', 'packed'].includes(status) ? '—' : 'AWB0000001' });
  return orders;
};
const addressEmail = (pin) => ({ from: owner, subject: 'Address change', thread: 'T-x',
  body: `Please change the delivery address for order 503000101.\n\nNew address: Flat 2A, Lake View Apartments, HSR Layout, Bengaluru ${pin}` });
const cancelEmail = { from: owner, subject: 'Cancel order', thread: 'T-y', body: 'Please cancel my order 503000101, ordered by mistake.' };

const SAME_CITY = '560102';
const OTHER_CITY = '411014';

const addressMatrix = {
  placed: ['auto', 'approval'], packed: ['auto', 'approval'], manifested: ['auto', 'approval'],
  in_transit: ['auto', 'approval'], out_for_delivery: ['auto', 'approval'],
  delivered: ['human', 'human'], rto: ['approval', 'approval'], cancelled: ['customer', 'customer'],
};
for (const [status, [same, other]] of Object.entries(addressMatrix)) {
  test(`address change while ${status}: same city → ${same}`, () => {
    assert.equal(run(addressEmail(SAME_CITY), { orders: orderIn(status) }).lane, same);
  });
  // Pre-dispatch cross-city changes are free to apply, so only moving parcels need approval.
  const otherLane = ['placed', 'packed', 'manifested'].includes(status) ? 'auto' : other;
  test(`address change while ${status}: different city → ${otherLane}`, () => {
    assert.equal(run(addressEmail(OTHER_CITY), { orders: orderIn(status) }).lane, otherLane);
  });
}

const cancelMatrix = { placed: 'auto', packed: 'auto', manifested: 'auto', in_transit: 'approval', out_for_delivery: 'approval', delivered: 'human', rto: 'auto', cancelled: 'auto' };
for (const [status, lane] of Object.entries(cancelMatrix)) {
  test(`cancellation while ${status} → ${lane}`, () => {
    assert.equal(run(cancelEmail, { orders: orderIn(status) }).lane, lane);
  });
}

test('manifested cancellation pulls the parcel and voids the label before cancelling', () => {
  const r = run(cancelEmail, { orders: orderIn('manifested') });
  assert.ok(r.actions.some((a) => a.startsWith('WMS.pullFromManifest')));
  assert.ok(r.actions.some((a) => a.startsWith('Courier.cancelAWB')));
});

test('COD cancellation before dispatch never issues a refund', () => {
  const r = run(cancelEmail, { orders: orderIn('placed', 'cod') });
  assert.equal(r.summary, 'Cancelled');
  assert.ok(!r.actions.some((a) => a.startsWith('Payments.refund')));
});

/* ------------------------------------------------------------------------------ guardrails */

test('a COD order moving to another city before dispatch needs the owner\'s OTP', () => {
  const r = run(addressEmail(OTHER_CITY), { orders: orderIn('packed', 'cod') });
  assert.equal(r.summary, 'OTP confirmation for COD city change');
  assert.ok(!r.actions.some((a) => a.startsWith('OMS.updateAddress')), 'address waits for the OTP');
});

test('an unserviceable pincode pauses dispatch and asks for another address', () => {
  const r = run(addressEmail('744101'), { orders: orderIn('packed') });
  assert.equal(r.lane, 'customer');
  assert.ok(r.actions.some((a) => a.includes('softHold')));
});

test('asking to cancel AND change the address is clarified, not guessed', () => {
  const email = { from: owner, subject: 'help', thread: 'T-z', body: 'Cancel order 503000101 or change the address to Flat 2A, Lake View, HSR Layout, Bengaluru 560102' };
  assert.equal(run(email, { orders: orderIn('packed') }).summary, 'Asked to clarify cancel vs redirect');
});

test('an unknown order number asks the customer to check it', () => {
  const email = { from: owner, subject: 'cancel', thread: 'T-q', body: 'Cancel order 999999999 please' };
  assert.equal(run(email).summary, 'Asked for correct order number');
});

test('a repeat email on a handled thread restates the outcome and changes nothing', () => {
  const r = run(EMAILS.find((e) => e.id === 10));
  assert.ok(!r.actions.some((a) => /^(OMS|WMS|Courier|Payments)\./.test(a)));
});

test('the same address request handled once is remembered for the next email', () => {
  const orders = freshOrders();
  const threads = freshThreads();
  const first = run(EMAILS[0], { orders, threads });
  assert.ok(first.threadRecord);
  threads[first.threadRecord.thread] = first.threadRecord;
  const followUp = { ...EMAILS[0], body: 'Hi, did this go through?? Nobody replied.' };
  assert.equal(run(followUp, { orders, threads }).summary, 'Restated earlier outcome');
});

test('v1.1 pin step adds a one-time map link without holding the order', () => {
  const r = run(EMAILS[0], { options: { pinStep: true } });
  assert.ok(r.steps.some((s) => s.k === 'Confirm the exact spot' && s.st === 'warn'));
  assert.ok(r.actions.some((a) => a.startsWith('Maps.sendPinLink')));
  assert.ok(r.pin.reasons.includes('shared housing (PG)'));
  assert.equal(r.lane, 'auto');
});

/* ------------------------------------------------------------------- safety invariants */

const intents = { address: addressEmail(OTHER_CITY), addressSame: addressEmail(SAME_CITY), cancel: cancelEmail };

test('invariant: actions that cost money (RTO, reshipment) are never taken automatically', () => {
  for (const status of Object.keys(STATES)) for (const pay of ['prepaid', 'cod']) for (const email of Object.values(intents)) {
    const r = run(email, { orders: orderIn(status, pay) });
    const costly = r.actions.some((a) => /Courier\.requestRTO|OMS\.createReplacement/.test(a));
    if (costly) assert.equal(r.lane, 'approval', `${status}/${pay}: costly action outside the approval lane`);
  }
});

test('invariant: a sender who is not on the order can never change it', () => {
  for (const status of Object.keys(STATES)) for (const email of Object.values(intents)) {
    const r = run({ ...email, from: 'someone.else@example.net' }, { orders: orderIn(status) });
    assert.ok(!r.actions.some((a) => /OMS\.(updateAddress|cancel)|WMS\.|Courier\.(cancelAWB|requestAddressChange|requestRTO)|Payments\./.test(a)), `${status}: changed by a stranger`);
  }
});

/* --------------------------------------------------------------------------- value model */

test('estimateMonthlyValue follows its stated assumptions', () => {
  const v = estimateMonthlyValue({ orders: 100000, ratePct: 1, missPct: 50, catchPct: 50, failCost: 100, minutes: 6, autoPct: 50, hourCost: 300 });
  assert.equal(v.requests, 1000);
  assert.equal(v.avoided, 250);
  assert.equal(v.shipping, 25000);
  assert.equal(v.hours, 50);
  assert.equal(v.total, 25000 + 15000);
});
