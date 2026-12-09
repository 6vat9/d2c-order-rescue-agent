# D2C Order Rescue Agent

**Catch the address change before the courier does.**

An agent for D2C support teams that reads address-change, cancellation and "where is my order"
emails, and acts on the order (hold, update, relabel, redirect, cancel) in seconds instead of
hours. Every decision is shown step by step. Anything that costs money goes to one-click human
approval. Nothing changes unless the sender owns the order.

**[Try the live demo →](https://6vat9.github.io/d2c-order-rescue-agent/)** · 12 sample emails, every
order state, every guardrail. No sign-up, no backend; all data is invented and all integrations
are simulated.

![Tests](https://github.com/6vat9/d2c-order-rescue-agent/actions/workflows/test.yml/badge.svg)

---

## The gap

I placed an order with a D2C skincare brand, noticed the delivery address was wrong, and emailed
support within minutes. It shipped to the old address anyway.

Nobody dropped the ball. The order reached the warehouse faster than a person could read the
email. Support works as a queue measured in hours; fulfilment moves in minutes. By the time the
request is read, the order is packed, manifested or already with the courier, and the cheap fix
(edit the address) has turned into an expensive one (failed delivery, return to origin, reship,
refund, an annoyed customer).

That timing gap exists in most D2C stacks because the help desk, the order system and the courier
are separate tools, and no one owns the seconds between "email arrived" and "parcel left". This
project closes it:

- **Time-critical requests are recognised the moment they arrive**, not when someone reaches them
  in the queue.
- **The cheapest available fix is applied automatically** while it is still cheap: update the
  address before packing, pull the parcel from the pickup manifest and relabel it, or ask the
  courier to redirect within the city.
- **Fixes that cost money wait for a person**, with the reply already drafted.

The same pattern covers cancellations (cancel and refund before dispatch, return-to-origin after)
and "where is my order" follow-ups (answer from tracking, flag courier SLA breaches).

## What it does

Each email ends in exactly one lane:

| Lane | Meaning | Example |
|---|---|---|
| **Resolved automatically** | Safe, free, reversible action taken | Address updated before dispatch; parcel pulled from manifest and relabelled; same-city courier redirect |
| **Needs one-click approval** | The fix costs money | Cross-city return and reship; return-to-origin of a shipped order |
| **Waiting on customer** | A detail or confirmation is missing | No pincode; unserviceable area; which of two orders; OTP for a third-party or COD request |
| **Handed to a person** | Judgement needed | Already delivered; damaged item; unclear intent |
| **Routed out of support** | Not a support ticket | Vendor and agency pitches |

## How it decides

```mermaid
flowchart LR
  A[Email arrives] --> B[Read the email<br/>intent · order · new address]
  B --> C{Same thread<br/>handled before?}
  C -- yes --> R1[Restate outcome<br/>no second action]
  C -- no --> D[Find the order<br/>by number or sender]
  D --> E{Sender owns<br/>the order?}
  E -- no --> R2[OTP to real owner<br/>nothing changes]
  E -- yes --> F[Check the new address<br/>complete? serviceable? same city?]
  F --> G[Check where the parcel is]
  G --> H[Decide from the rulebook]
  H --> L1[Automatic]
  H --> L2[Approval]
  H --> L3[Ask customer]
  H --> L4[Person]
```

**The reader and the decider are separate on purpose.** The reader (a set of rules here, or a
language model in production) only turns an email into a small, validated structure: intents,
order number, new address, pincode. A fixed policy decides the action. A model can misread an
email, but it can never decide to refund, cancel or redirect on its own, and every outcome can be
reproduced and tested.

### The rulebook

| Order state | Address change | Cancellation |
|---|---|---|
| **Placed / packed** | Update the address automatically. A COD order moving to another city needs an OTP first. | Cancel automatically; refund if prepaid. |
| **Manifested** (label printed, not picked up) | Pull from manifest, void label, update, relabel. Automatic. | Pull from manifest, void label, cancel, refund. Automatic. |
| **In transit** | Same city: courier address-change request, hold at hub if refused. Different city: return and reship, **approval**. | Return to origin, **approval**; refund on receipt. |
| **Out for delivery** | Same city: reattempt at the new address. Different city: return and reship, **approval**. | Return to origin, **approval**. |
| **Delivered** | A person checks proof of delivery. | Return policy, handled by a person. |
| **Returning / cancelled** | Reship on receipt, **approval**. If cancelled, offer to reorder. | Reply with status. |

### Guardrails

- **Only the owner can change an order.** A sender who is not on the order changes nothing; the
  real customer gets an OTP. This blocks parcel-hijack emails ("we are your courier partner,
  redirect this order").
- **Hold first, ask later.** If the new address is incomplete or not serviceable, dispatch pauses
  for two hours while the customer fills the gap, so the order never ships to the wrong place
  while waiting.
- **Money needs a person.** Returns and reshipments always go to approval. This is enforced by a
  test across every state, payment type and request.
- **No double actions.** A repeat email on a handled thread gets the earlier outcome restated.
- **COD risk check.** A cash-on-delivery order moving to a new city is a classic return-to-origin
  pattern, so it needs OTP confirmation.
- **Unsure means human.** Unclear or conflicting requests (cancel *and* change address) are
  clarified or handed to a person, never guessed.

### v1.1: confirm the exact spot

Many failed deliveries are not wrong addresses but imprecise ones: landmarks, shared housing, no
house number. With v1.1 on, the agent also sends a one-time map link with the address pre-filled;
the customer drops a pin, the pin is checked against the pincode area, and the coordinates are
attached to the shipment for the rider. It never holds the order waiting for the pin.

## Run it

The engine has no dependencies. It needs Node 20 or newer for the tests.

```bash
git clone https://github.com/6vat9/d2c-order-rescue-agent.git
cd d2c-order-rescue-agent
npm test                     # 51 tests: every sample email, every state, the guardrails
npx serve .                  # then open the printed URL to use the demo locally
```

The demo is a single static page. It imports the same `src/engine.js` the tests run, so what you
click in the browser is exactly what is tested.

## Project layout

```
src/engine.js         reader (extract), policy (decide), checks, value model. Pure functions.
src/sample-data.js    invented orders, threads and the 12 sample emails
test/engine.test.js   node:test suite, including the two safety invariants
index.html            the live demo (GitHub Pages)
docs/ARCHITECTURE.md  how the pieces fit, and why the reader and decider are separate
docs/INTEGRATION.md   connecting a real help desk, order system and courier aggregator
```

## Taking it to production

The demo prints every system call it would make (`OMS.updateAddress`, `WMS.pullFromManifest`,
`Courier.requestAddressChange`, `Payments.refund`, ...). In production each of those maps to an
adapter for the brand's own stack: a help desk, an order or warehouse system, a courier aggregator,
an SMS/OTP provider. [docs/INTEGRATION.md](docs/INTEGRATION.md) walks through the adapters, a
language-model reader, and a safe rollout.

### Roadmap

1. **Connect** read-only to the help desk, order system and courier tracking; tag two weeks of real
   tickets by intent to find the top automatable requests.
2. **Shadow mode**: the agent drafts, the team approves. Switch on the automatic lane per intent
   only once its accuracy clears the bar the brand sets.
3. **Courier SLA scorecard**: delivery time, failed-delivery and RTO rates by courier and pincode.
4. **Courier invoice audit**: billed weight and zone checked against the manifest to recover
   overcharges, plus COD RTO-risk scoring at checkout.

## What it could be worth

The demo includes a calculator. Every input (orders per month, share of orders with an
address-change request, share missed today, cost of a failed delivery and return, support cost
per hour) is an assumption the brand replaces with its own numbers. The formula is in
`estimateMonthlyValue()` in `src/engine.js` and covered by a test.

## Limitations

- All integrations are simulated; there is no live order, courier or payment connection.
- The built-in reader is rule-based and tuned for English and Hinglish; a language-model reader
  (see the integration guide) handles more phrasing.
- Pincode logic assumes Indian 6-digit pincodes and a sample list of unserviceable prefixes.

## License

[MIT](LICENSE) © 2026 [@6vat9](https://github.com/6vat9)
