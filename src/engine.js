/**
 * D2C Order Rescue Agent: decision engine.
 *
 * Pure functions, no DOM and no network. The language model (or the built-in rule reader)
 * only READS the email. A fixed policy in decide() chooses what to do, so every outcome is
 * predictable, testable and auditable.
 *
 * Lanes (what happened to the ticket):
 *   auto      resolved automatically
 *   approval  costs money, queued for one-click human approval
 *   customer  waiting on the customer (missing detail, OTP, clarification)
 *   human     handed to a person, with context and a draft reply
 *   route     not a support ticket, routed elsewhere
 */

export const STATES = {
  placed: 'Placed',
  packed: 'Packed, not yet manifested',
  manifested: 'Manifested: label printed, awaiting pickup',
  in_transit: 'In transit',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  rto: 'Returning to origin',
  cancelled: 'Cancelled',
};

export const LANES = {
  auto: 'Resolved automatically',
  approval: 'Needs one-click approval',
  customer: 'Waiting on customer',
  human: 'Handed to a person, with context',
  route: 'Routed out of support',
};

/** Pincode prefixes the (simulated) courier network does not serve. */
export const NON_SERVICEABLE_PREFIXES = ['194', '737', '744', '790', '791', '792'];

const INTENTS = ['address', 'cancel', 'damaged', 'refund', 'status', 'pitch'];
const PIN_STEP = 'Confirm the exact spot';

export const inr = (n) => '₹' + Math.round(n).toLocaleString('en-IN');

/* ------------------------------------------------------------------------------------------ */
/* 1. Reading the email (rule-based). An LLM reader can replace this; see docs/INTEGRATION.md */
/* ------------------------------------------------------------------------------------------ */

export function extract(subject, body) {
  const raw = subject + '\n' + body;
  const t = raw.toLowerCase();
  const ids = [...raw.matchAll(/(?<!\d)(\d{9})(?!\d)/g)].map((m) => m[1]);

  let addr = null;
  const patterns = [
    /(?:new address|naya address|correct address|address below|address|send it to|deliver(?: it)? to|ship(?: it)? to|redirect(?: it)? to)\s*(?:is\s*)?[:\-]\s*([\s\S]+?)(?:\n\s*\n|$)/i,
    /address[^\n:]{0,40}?\bto\s+([^\n]+)/i,
  ];
  for (const p of patterns) {
    const m = body.match(p);
    if (m && m[1].trim().length > 8) {
      addr = m[1].trim().replace(/\s*\n\s*/g, ', ');
      break;
    }
  }
  const pinsIn = (s) => [...(s || '').matchAll(/(?<!\d)([1-9]\d{5})(?!\d)/g)].map((m) => m[1]);
  let pin = addr ? pinsIn(addr).pop() || null : null;
  if (!addr) {
    const p = pinsIn(body).pop();
    if (p) {
      pin = p;
      addr = body.split('\n').find((l) => l.includes(p)).trim();
    }
  }

  const intents = [];
  if (/address|pata|redirect|deliver(?:y)? to|ship to|send it to/.test(t) &&
      /wrong|incorrect|change|update|new|galat|badal|redirect|correct|mistake|instead|moved|send it to|naya/.test(t)) intents.push('address');
  if (/\bcancel|don'?t want|nahi chahiye/.test(t)) intents.push('cancel');
  if (/damaged|broken|leak|wrong (item|product)|missing item|expired/.test(t)) intents.push('damaged');
  if (/refund|money back|paisa wapas/.test(t) && !intents.includes('cancel')) intents.push('refund');
  if (/where is my|order status|not received|not delivered|kab aayega|tracking|track my|any update|it'?s been|did this go through|nobody replied/.test(t)) intents.push('status');
  if (/partnership|collaborat|our services|we help (d2c )?brands|agency|proposal/.test(t) && !ids.length) intents.push('pitch');

  const lang = /\b(hai|kar do|mein|daal|naya|kab|bhai|nahi|diya)\b/.test(t) ? 'Hinglish' : 'English';
  return { intents, orderId: ids[0] || null, addr, pin, lang, via: 'Read by rules' };
}

/** Normalise a reader's output (rules or LLM) into the shape decide() expects. Rejects junk. */
export function sanitizeExtraction(v) {
  const intents = Array.isArray(v?.intents) ? v.intents.filter((i) => INTENTS.includes(i)) : [];
  const orderId = /^\d{9}$/.test(String(v?.orderId ?? v?.order_id ?? '')) ? String(v.orderId ?? v.order_id) : null;
  const rawPin = String(v?.pin ?? v?.pincode ?? '');
  const pin = /^[1-9]\d{5}$/.test(rawPin) ? rawPin : null;
  const addrRaw = v?.addr ?? v?.new_address;
  return {
    intents,
    orderId,
    addr: addrRaw ? String(addrRaw).slice(0, 300) : null,
    pin,
    lang: String(v?.lang ?? v?.language ?? '').slice(0, 20) || '—',
    via: v?.via || 'Read by LLM',
  };
}

/* ------------------------------------------------------------------------------------------ */
/* 2. Checks                                                                                   */
/* ------------------------------------------------------------------------------------------ */

export function validateAddress(addr, pin) {
  const missing = [];
  if (!pin) missing.push('6-digit pincode');
  const a = (addr || '').replace(pin || '', '');
  if (!/\d|flat|house|pg|tower|block|shop|apartment|villa|floor/i.test(a)) missing.push('house, flat or building');
  if (a.replace(/[^a-z]/gi, '').length < 12) missing.push('street or locality');
  return missing;
}

/** Why an exact map pin would help this delivery (used by the optional pin step). */
export function pinReasons(addr, order) {
  const r = [];
  addr = addr || '';
  if (/\b(near|beside|opp|opposite|behind|next to|landmark)\b/i.test(addr)) r.push('address relies on landmarks');
  if (/\bpg\b|co ?-?live|hostel/i.test(addr)) r.push('shared housing (PG)');
  if (!/(flat|house|h\.?no|no\.|#|shop|tower|villa|room)\s*[\w-]*\d|^\s*[a-z]?-?\d+[a-z]?\b/i.test(addr)) r.push('no house or flat number');
  if (order.pay === 'cod') r.push('cash on delivery');
  if (['in_transit', 'out_for_delivery'].includes(order.status)) r.push('rider already en route');
  return r;
}

/* ------------------------------------------------------------------------------------------ */
/* 3. The policy                                                                               */
/* ------------------------------------------------------------------------------------------ */

/**
 * @param {object} input
 * @param {{from:string, subject:string, body:string, thread?:string}} input.email
 * @param {object} input.extracted   output of extract() or sanitizeExtraction()
 * @param {Record<string, object>} input.orders   order system snapshot, keyed by 9-digit id
 * @param {Record<string, object>} [input.threads] earlier outcomes keyed by thread id
 * @param {object} [input.options]
 * @param {boolean} [input.options.pinStep]  v1.1: ask the customer to drop a map pin
 * @param {string}  [input.options.today]    ISO date used for courier SLA checks
 * @param {() => string} [input.options.now] clock label for audit records
 * @param {(orderId:string) => string} [input.options.pinLink]
 * @returns {{steps:{k:string,st:string,d:string}[], actions:string[], lane:string, reply:string,
 *            summary:string, orderId:string|null, pin:object|null, threadRecord:object|null}}
 */
export function decide({ email, extracted: x, orders, threads = {}, options = {} }) {
  const from = String(email.from || '').trim().toLowerCase();
  const opt = {
    pinStep: false,
    today: new Date().toISOString().slice(0, 10),
    now: () => new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
    pinLink: (id) => `https://track.example.com/pin/${id}`,
    ...options,
  };
  const S = [];
  const A = [];
  let pinCtx = null;
  let pinActions = [];
  let pinNote = '';
  let threadRecord = null;
  let matchedOrderId = null;

  const step = (k, st, d) => S.push({ k, st, d });
  const skip = (...ks) => ks.forEach((k) => step(k, 'skip', 'Not reached.'));
  const done = (lane, reply, summary) => {
    if (opt.pinStep) {
      if (pinCtx && ['auto', 'approval', 'customer'].includes(lane)) {
        A.push(...pinActions);
        reply = reply.replace(/\n\n— Support team$/, pinNote + '\n\n— Support team');
      } else {
        pinCtx = null;
      }
      if (!S.some((z) => z.k === PIN_STEP)) {
        const i = S.findIndex((z) => z.k === 'Check the new address');
        S.splice(i < 0 ? S.length - 1 : i + 1, 0, { k: PIN_STEP, st: 'skip', d: 'Only runs once a new delivery address is accepted.' });
      }
    }
    return { steps: S, actions: A, lane, reply, summary, orderId: matchedOrderId, pin: pinCtx, threadRecord };
  };

  step('Read the email', x.intents.length ? 'ok' : 'warn',
    `${x.via} · ${x.lang} · intent: ${x.intents.join(', ') || 'unclear'}${x.orderId ? ' · order #' + x.orderId : ''}${x.pin ? ' · new pincode ' + x.pin : ''}`);

  // Idempotency: the same thread asking again gets the earlier outcome, not a second change.
  const prev = email.thread && threads[email.thread];
  const replay = prev && prev.body === email.body;
  if (prev && !replay && (!x.pin || x.pin === prev.pin)) {
    step('Check thread history', 'ok', `Same thread was handled at ${prev.at}. No duplicate action.`);
    skip('Find the order', 'Verify the sender', 'Check the new address', 'Check where the parcel is', 'Decide');
    A.push(`Helpdesk.reply(thread:"${email.thread}", template:"already_done")`);
    matchedOrderId = prev.order || null;
    return done('auto', `Hi,\n\nYes, this went through at ${prev.at}. ${prev.summary}\n\nNo further action is needed from you. Sorry we didn't confirm sooner.\n\n— Support team`, 'Restated earlier outcome');
  }
  step('Check thread history', prev && !replay ? 'warn' : 'ok',
    replay ? 'Same email seen again, so evaluated fresh.'
      : prev ? 'An earlier request on this thread was handled. This one has a new address, so it replaces it.'
        : 'No earlier action on this thread.');

  if (x.intents.includes('pitch') && x.intents.length === 1) {
    skip('Find the order', 'Verify the sender', 'Check the new address', 'Check where the parcel is');
    step('Decide', 'ok', 'Vendor or sales email. Not a customer ticket.');
    A.push('Helpdesk.forward(to:"partnerships inbox")', 'Helpdesk.close(reason:"not_support")');
    return done('route', '(No reply sent to sender. Forwarded to the partnerships inbox.)', 'Forwarded to partnerships');
  }
  if (!x.intents.length) {
    skip('Find the order', 'Verify the sender', 'Check the new address', 'Check where the parcel is');
    step('Decide', 'warn', 'Intent unclear. A person reads it, with a suggested reply.');
    A.push('Helpdesk.assign(queue:"general", priority:"normal")');
    return done('human', 'Hi,\n\nThanks for writing in. A teammate is looking at your message and will reply shortly.\n\n— Support team', 'Unclear intent');
  }

  // Find the order: by number, or by sender when no number is given.
  let o = null;
  if (x.orderId) {
    o = orders[x.orderId];
    if (!o) {
      step('Find the order', 'stop', `#${x.orderId} is not in the order system.`);
      skip('Verify the sender', 'Check the new address', 'Check where the parcel is', 'Decide');
      A.push('Helpdesk.reply(template:"order_not_found")');
      return done('customer', `Hi,\n\nWe couldn't find order #${x.orderId}. Could you check the number in your confirmation email or SMS? If you have any other open order, just reply with its number.\n\n— Support team`, 'Asked for correct order number');
    }
  } else {
    const open = Object.values(orders).filter((v) => v.email.toLowerCase() === from && !['delivered', 'cancelled'].includes(v.status));
    if (open.length === 1) o = open[0];
    else {
      step('Find the order', 'warn', open.length ? `No order number given. ${open.length} open orders under this email.` : 'No order number and no open order under this email.');
      skip('Verify the sender', 'Check the new address', 'Check where the parcel is', 'Decide');
      A.push(`Helpdesk.reply(template:"${open.length ? 'which_order' : 'need_order_id'}")`);
      if (open.length) {
        A.push(...open.filter((v) => ['placed', 'packed', 'manifested'].includes(v.status))
          .map((v) => `OMS.softHold("${v.id}", minutes:120)  // keep both from shipping while we ask`));
      }
      return done('customer', open.length
        ? `Hi ${open[0].name},\n\nYou have ${open.length} open orders. Which one should go to the new address?\n${open.map((v) => `• #${v.id}: ${v.items} (${STATES[v.status].split(':')[0]})`).join('\n')}\n\nWe've paused dispatch on these for 2 hours so nothing leaves before you reply.\n\n— Support team`
        : 'Hi,\n\nCould you share your order number? It is in your confirmation email or SMS.\n\n— Support team', 'Asked which order');
    }
  }
  matchedOrderId = o.id;
  step('Find the order', 'ok', `#${o.id} · ${o.items} · ${inr(o.total)} ${o.pay === 'cod' ? 'COD' : 'prepaid'} · ${STATES[o.status]}`);

  // Only the owner of the order can change it.
  const verified = from === o.email.toLowerCase();
  const wantsChange = x.intents.includes('address') || x.intents.includes('cancel');
  if (!verified) {
    step('Verify the sender', 'stop', `${from} is not the email on this order. Nothing can change without the owner's OTP.`);
    skip('Check the new address', 'Check where the parcel is', 'Decide');
    A.push(`Notify.owner(order:"${o.id}", channels:["sms","email"], otp:true, expires:"2h")`,
      `Security.flag("third_party_${wantsChange ? 'change' : 'info'}_request", sender:"${from}")`);
    return done('customer', 'Hi,\n\nFor security, we can only act on order requests confirmed by the account holder. We\'ve sent them a one-time code. Once they confirm, the request will be processed.\n\n— Support team', 'Blocked: sender not on order, OTP sent to owner');
  }
  step('Verify the sender', 'ok', 'Sender matches the email on the order.');

  const n = o.name;
  const id = o.id;
  const preDispatch = ['placed', 'packed'].includes(o.status);
  const manifested = o.status === 'manifested';

  if (x.intents.includes('address') && x.intents.includes('cancel')) {
    skip('Check the new address', 'Check where the parcel is');
    step('Decide', 'warn', 'Asks to cancel and to change the address. Conflicting, so we confirm first.');
    if (preDispatch || manifested) A.push(`OMS.softHold("${id}", minutes:120)`);
    A.push('Helpdesk.reply(template:"clarify_cancel_or_redirect")');
    return done('customer', `Hi ${n},\n\nJust to be sure: should we cancel order #${id}, or keep it and deliver to the new address? We've paused dispatch for 2 hours while you reply.\n\n— Support team`, 'Asked to clarify cancel vs redirect');
  }

  if (x.intents.includes('address')) {
    const missing = validateAddress(x.addr, x.pin);
    const notServiceable = x.pin && NON_SERVICEABLE_PREFIXES.includes(x.pin.slice(0, 3));
    const crossCity = x.pin && x.pin.slice(0, 3) !== o.pin.slice(0, 3);

    if (missing.length || notServiceable) {
      step('Check the new address', 'warn', missing.length ? `Missing: ${missing.join(', ')}.` : `Pincode ${x.pin} is not serviceable by current couriers.`);
      step('Check where the parcel is', 'ok', STATES[o.status]);
      if (preDispatch || manifested) A.push(`OMS.softHold("${id}", minutes:120, reason:"awaiting_address")`);
      A.push(`Helpdesk.reply(template:"${notServiceable ? 'not_serviceable' : 'address_incomplete'}")`);
      step('Decide', 'warn', preDispatch || manifested ? 'Pause dispatch, ask for what is missing.' : 'Parcel already moving. Ask now, then redirect.');
      return done('customer', `Hi ${n},\n\nWe'd like to update order #${id}, but ${notServiceable ? `our courier partners don't deliver to ${x.pin} yet. Could you share another address?` : `we still need the ${missing.join(' and ')}.`}${preDispatch || manifested ? " We've paused dispatch for 2 hours so it doesn't leave before you reply." : ''}\n\n— Support team`, 'Asked for missing address details');
    }
    step('Check the new address', 'ok', `${x.addr} · serviceable · ${crossCity ? 'different city from the original' : 'same city as the original'}`);

    if (opt.pinStep) {
      if (['delivered', 'cancelled'].includes(o.status)) step(PIN_STEP, 'skip', 'Not needed: nothing left to deliver.');
      else {
        const why = pinReasons(x.addr, o);
        const link = opt.pinLink(id);
        step(PIN_STEP, 'warn', `One-time map link sent with the address pre-filled. ${why.length ? 'Pin required: ' + why.join(', ') + '.' : 'Pin optional: the address already looks precise.'} The order is not held waiting for it.`);
        pinActions = [`Maps.sendPinLink(order:"${id}", prefill:true, oneTime:true, expires:"24h")`,
          `// on pin → Geo.check(within 2 km of pincode ${x.pin}) → Courier.attachCoordinates("${o.awb}", lat, lng)`];
        pinNote = `\n\nOne more step so the rider finds you first time: drop a pin on the map here. Your address is already filled in, so it takes about 10 seconds.\n${link}`;
        pinCtx = { id, pin: x.pin, addr: x.addr, awb: o.awb, reasons: why };
      }
    }
    step('Check where the parcel is', 'ok', `${STATES[o.status]}${o.awb !== '—' ? ' · AWB ' + o.awb : ''}`);
    const record = (summary) => { threadRecord = { thread: email.thread, at: opt.now(), order: id, pin: x.pin, body: email.body, summary }; };

    if (o.pay === 'cod' && crossCity && ['placed', 'packed', 'manifested'].includes(o.status)) {
      step('Decide', 'warn', 'COD order moving to a new city: a common RTO pattern. Confirm by OTP, then apply automatically.');
      A.push(`OMS.softHold("${id}", minutes:120)`, `Notify.owner(order:"${id}", channels:["sms"], otp:true)`, `// on OTP success → OMS.updateAddress("${id}", …)`);
      return done('customer', `Hi ${n},\n\nTo protect your order, please confirm this change with the code we've just sent by SMS. As soon as you confirm, order #${id} will go to:\n${x.addr}\n\n— Support team`, 'OTP confirmation for COD city change');
    }
    if (preDispatch) {
      step('Decide', 'ok', 'Not yet with the courier. Update directly.');
      A.push(`OMS.holdOrder("${id}")`, `OMS.updateAddress("${id}", pincode:"${x.pin}")`, `OMS.releaseHold("${id}")`, `Notify.owner(order:"${id}", event:"address_updated")`);
      record(`Delivery address updated to ${x.addr} before dispatch.`);
      return done('auto', `Hi ${n},\n\nDone. Order #${id} will now be delivered to:\n${x.addr}\n\nIt hadn't left our warehouse, so nothing else changes. You'll get a tracking link once it ships. If you didn't request this, reply STOP within 30 minutes.\n\n— Support team`, 'Address updated before dispatch');
    }
    if (manifested) {
      step('Decide', 'ok', 'Label printed but not picked up. Pull back and relabel.');
      A.push(`WMS.pullFromManifest("${id}")`, `Courier.cancelAWB("${o.awb}")`, `OMS.updateAddress("${id}", pincode:"${x.pin}")`, `Courier.createAWB("${id}")  // new label`, `Notify.owner(order:"${id}", event:"address_updated")`);
      record(`Pulled back before pickup and relabelled to ${x.addr}.`);
      return done('auto', `Hi ${n},\n\nDone. We caught order #${id} before courier pickup and relabelled it to:\n${x.addr}\n\nDelivery may take up to 1 extra day. A new tracking link is on its way.\n\n— Support team`, 'Pulled from manifest and relabelled');
    }
    if (['in_transit', 'out_for_delivery'].includes(o.status) && !crossCity) {
      const ofd = o.status === 'out_for_delivery';
      step('Decide', 'ok', ofd ? 'Out for delivery, same city: ask the courier to reattempt at the new address.' : 'In transit, same city: courier address-change request.');
      A.push(ofd ? `Courier.ndrAction("${o.awb}", action:"reattempt", newAddress:true)` : `Courier.requestAddressChange("${o.awb}", pincode:"${x.pin}")`,
        `// if courier rejects → Courier.holdAtHub("${o.awb}") and escalate`, `Notify.owner(order:"${id}", event:"redirect_requested")`);
      record(`Courier asked to deliver to ${x.addr}.`);
      return done('auto', `Hi ${n},\n\nYour parcel is already with the courier, so we've asked them to deliver to:\n${x.addr}\n\nWe'll confirm once they accept, usually within a few hours. If they can't, we'll hold it at their hub so it isn't left at the old address.\n\n— Support team`, 'Courier redirect requested');
    }
    if (['in_transit', 'out_for_delivery'].includes(o.status) && crossCity) {
      step('Decide', 'warn', `Moving to another city. Couriers can't redirect across cities. Return and reship costs money, so it needs approval.${o.pay === 'cod' ? ' COD: recommend a prepaid link before reshipping.' : ''}`);
      A.push('// awaiting approval', `Courier.requestRTO("${o.awb}")`, `OMS.createReplacement("${id}", address:new, cost:"reship shipping")`,
        ...(o.pay === 'cod' ? [`Payments.sendLink(order:"${id}", amount:${o.total})  // recommended`] : []));
      return done('approval', `Hi ${n},\n\nYour parcel is on its way to ${o.city}, and couriers can't move a parcel between cities. We'll have it returned and send a fresh shipment to:\n${x.addr}\n\n${o.pay === 'cod' ? "To send the new shipment faster, you can pay with the link we'll share. " : ''}We'll confirm the new tracking link shortly.\n\n— Support team`, 'Return + reship queued for approval');
    }
    if (o.status === 'delivered') {
      step('Decide', 'stop', 'Already delivered. Nothing to redirect. A person checks proof of delivery.');
      A.push(`Courier.getPOD("${o.awb}")`, 'Helpdesk.assign(queue:"delivery_disputes", priority:"high")');
      return done('human', `Hi ${n},\n\nOur records show order #${id} was delivered. A teammate is checking the proof of delivery with the courier and will get back to you today.\n\n— Support team`, 'Delivered: escalated with proof of delivery');
    }
    if (o.status === 'rto') {
      step('Decide', 'warn', 'Already returning. Reship to the new address when received. Costs money, so needs approval.');
      A.push('// awaiting approval', `OMS.createReplacement("${id}", address:new, trigger:"on_rto_received")`);
      return done('approval', `Hi ${n},\n\nYour parcel is on its way back to us. As soon as it arrives, we'll ship it to:\n${x.addr}\n\n— Support team`, 'Reship on return, queued for approval');
    }
    step('Decide', 'ok', 'Order is cancelled. Offer to reorder.');
    A.push('Helpdesk.reply(template:"cancelled_reorder")');
    return done('customer', `Hi ${n},\n\nOrder #${id} was cancelled, so there's nothing to redirect. You can reorder anytime and the new address will be used.\n\n— Support team`, 'Cancelled: reorder offered');
  }

  skip('Check the new address');
  step('Check where the parcel is', 'ok', `${STATES[o.status]}${o.awb !== '—' ? ' · AWB ' + o.awb : ''}`);

  if (x.intents.includes('cancel')) {
    const refund = o.pay === 'prepaid' ? ` A refund of ${inr(o.total)} has been started to your original payment method.` : ' Since it was cash on delivery, no payment was taken.';
    if (preDispatch || manifested) {
      step('Decide', 'ok', 'Not yet with the courier. Cancel directly.');
      if (manifested) A.push(`WMS.pullFromManifest("${id}")`, `Courier.cancelAWB("${o.awb}")`);
      A.push(`OMS.cancel("${id}", reason:"customer_request")`, ...(o.pay === 'prepaid' ? [`Payments.refund("${id}", amount:${o.total})`] : []));
      return done('auto', `Hi ${n},\n\nDone. Order #${id} is cancelled.${refund}\n\n— Support team`, 'Cancelled' + (o.pay === 'prepaid' ? ' and refunded' : ''));
    }
    if (['in_transit', 'out_for_delivery'].includes(o.status)) {
      step('Decide', 'warn', 'Already shipped. Return to origin, refund on receipt. Needs approval.');
      A.push('// awaiting approval', `Courier.requestRTO("${o.awb}")`, `Payments.refund("${id}", trigger:"on_rto_received")`);
      return done('approval', `Hi ${n},\n\nYour order has already shipped, so we've asked the courier to return it.${o.pay === 'prepaid' ? ' Your refund will start as soon as it reaches us.' : ' No payment is due.'}\n\n— Support team`, 'Return to origin queued for approval');
    }
    step('Decide', 'warn', o.status === 'delivered' ? 'Delivered: follows the return policy, handled by a person.' : 'Already returning or cancelled. Reply with status.');
    A.push(o.status === 'delivered' ? 'Helpdesk.assign(queue:"returns")' : 'Helpdesk.reply(template:"status")');
    return done(o.status === 'delivered' ? 'human' : 'auto', `Hi ${n},\n\nOrder #${id} is ${STATES[o.status].toLowerCase()}. ${o.status === 'delivered' ? 'A teammate will help you with a return shortly.' : 'There is nothing more you need to do.'}\n\n— Support team`, o.status === 'delivered' ? 'Return request to a person' : 'Status shared');
  }

  if (x.intents.includes('damaged') || x.intents.includes('refund')) {
    step('Decide', 'warn', 'Complaint or refund query. A person handles it, with a draft ready.');
    A.push('Helpdesk.assign(queue:"quality", priority:"high")', `Helpdesk.requestPhotos("${id}")`);
    return done('human', `Hi ${n},\n\nSorry about this. Could you reply with a photo of the product and the outer box? A teammate will sort it out today.\n\n— Support team`, 'Complaint: photos requested, assigned');
  }

  const late = ['in_transit', 'out_for_delivery'].includes(o.status) && o.eta < opt.today;
  step('Decide', late ? 'warn' : 'ok', late ? `Promised by ${o.eta}, still ${STATES[o.status].toLowerCase()}: courier SLA breach, flagged.` : 'Status question. Answer from live tracking.');
  A.push(`Courier.track("${o.awb}")`, 'Helpdesk.reply(template:"status")', ...(late ? [`SLA.flagBreach(courier, awb:"${o.awb}")`, `Courier.escalate("${o.awb}")`] : []));
  return done('auto', `Hi ${n},\n\nOrder #${id} is ${STATES[o.status].split(':')[0].toLowerCase()}${o.awb !== '—' ? ` (tracking ${o.awb})` : ''}. ${late ? "It's running late. We've escalated it with the courier and will update you within 24 hours." : `Expected by ${o.eta}.`}\n\n— Support team`, late ? 'Status shared, courier delay escalated' : 'Status shared');
}

/* ------------------------------------------------------------------------------------------ */
/* 4. Value model (every input is an assumption the brand replaces with its own numbers)       */
/* ------------------------------------------------------------------------------------------ */

export function estimateMonthlyValue({ orders, ratePct, missPct, catchPct, failCost, minutes, autoPct, hourCost }) {
  const requests = orders * ratePct / 100;
  const avoided = requests * missPct / 100 * catchPct / 100;
  const shipping = avoided * failCost;
  const hours = requests * autoPct / 100 * minutes / 60;
  const staff = hours * hourCost;
  return { requests, avoided, shipping, hours, staff, total: shipping + staff };
}
