# Integration guide

This repo ships the decision engine and a simulated demo. Running it against real orders needs
three things from the brand's own stack: a trigger, an order snapshot, and adapters for the
actions. Product names below are examples of each category, not requirements.

## 1. Trigger: the help desk

Subscribe to "new ticket" and "new reply" events from the help desk (for example Freshdesk,
Zendesk, Gorgias, or a shared Gmail inbox through its API). For each event, build:

```js
const email = { from: ticket.requester_email, subject: ticket.subject, body: latestMessageText, thread: String(ticket.id) };
```

## 2. Reading the email

The built-in `extract()` is rule-based and handles English and Hinglish well enough for the demo.
To use a language model instead, ask it for JSON only and pass the result through
`sanitizeExtraction()`, which drops unknown intents and malformed order numbers or pincodes:

```js
import { decide, sanitizeExtraction } from './src/engine.js';

const prompt = `You read customer-support emails for an Indian D2C brand. Return ONLY JSON:
{"intents":[...],"order_id":string|null,"new_address":string|null,"pincode":string|null,"language":string}
intents is a subset of ["address","cancel","damaged","refund","status","pitch"].
Email subject: ${JSON.stringify(email.subject)}
Email body: ${JSON.stringify(email.body)}`;

const extracted = sanitizeExtraction({ ...JSON.parse(await callYourModel(prompt)), via: 'Read by LLM' });
```

The model only reads. Ownership, address checks and every action stay in `decide()`.

## 3. The order snapshot

Fetch the order(s) the email could refer to from the order or warehouse system (for example
Shopify, Unicommerce, EasyEcom) and the live shipment state from the courier aggregator (for
example Shiprocket, ClickPost, or the courier's own API). Map each to:

```js
{ id, name, email, items, total, pay: 'prepaid' | 'cod',
  status: 'placed' | 'packed' | 'manifested' | 'in_transit' | 'out_for_delivery' | 'delivered' | 'rto' | 'cancelled',
  pin, city, awb, eta /* YYYY-MM-DD */ }
```

## 4. Adapters for the actions

`decide()` returns `actions` as readable calls. Each prefix maps to one adapter:

| Prefix | Adapter | Typical backing system |
|---|---|---|
| `OMS.` | Order holds, address updates, cancellations, replacements | Order management system |
| `WMS.` | Pull a parcel from the pickup manifest | Warehouse system |
| `Courier.` | Cancel or create an AWB, address change, NDR reattempt, return to origin, tracking, proof of delivery | Courier aggregator |
| `Payments.` | Refunds, payment links | Payment gateway |
| `Notify.` | OTPs and customer notifications | SMS / WhatsApp / email provider |
| `Maps.` | One-time pin link (v1.1) | Maps or address-verification provider |
| `Helpdesk.` | Replies, assignment, tags | Help desk |
| `Security.` / `SLA.` | Flags for review dashboards | Internal logging |

**Lane rules the adapter layer must respect:**

- `auto`: execute the actions, then send `reply`.
- `approval`: put the actions and the drafted reply in an approval queue; execute only on approval.
- `customer` / `human` / `route`: execute only the non-destructive actions (holds, assignment,
  notifications) and send or queue the reply.

## 5. Rolling out safely

1. **Shadow mode first.** Run on live tickets but execute nothing; log the decision next to what
   the support agent actually did.
2. **Measure per intent.** Turn on the automatic lane for one intent (for example pre-dispatch
   address changes) only once its agreement rate clears the bar the brand sets.
3. **Keep the guardrails on.** Ownership checks, approval for costly actions and the duplicate-thread
   check are covered by tests; keep those tests green when the rulebook is tuned.
4. **Review weekly.** Tag misreads and edge cases, add them as tests, then adjust the rulebook.
