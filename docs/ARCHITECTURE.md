# Architecture

## Three parts, one direction

```
 email ──► READER ──► structured request ──► POLICY ──► decision ──► ADAPTERS ──► help desk, OMS, WMS,
          (rules or LLM)  {intents, orderId,      (decide)    {steps, lane,     (per brand)    courier, payments, OTP
                           addr, pin, lang}                    actions, reply}
```

1. **Reader** (`extract()`, or an LLM wrapped by `sanitizeExtraction()`): turns free text into a
   small structure. It never sees order data and never chooses an action.
2. **Policy** (`decide()`): a pure function of the structured request, an order-system snapshot
   and the thread history. Same inputs, same output, every time.
3. **Adapters** (not in this repo; see [INTEGRATION.md](INTEGRATION.md)): execute the `actions`
   list against the brand's real systems, and only after approval when the lane is `approval`.

## Why the reader and the policy are separate

A language model is good at reading messy, multilingual customer email and bad at being
predictable. Money, addresses and other people's parcels need predictable. So the model's job ends
at "this email asks to change the address of order 503000101 to <address>, pincode 560102". From
there a fixed rulebook decides, which gives three properties a model-only agent cannot:

- **Testable.** `test/engine.test.js` runs every order state against address changes and
  cancellations, and checks two invariants across all combinations: costly actions only happen
  with approval, and a stranger can never change an order.
- **Auditable.** Every decision is a list of named steps with a reason each, plus the exact system
  calls. Support leads can see why something happened without reading model logs.
- **Safe under a misread.** If the reader gets an email wrong, the worst case is a wrong question
  to the customer or a ticket handed to a person, not a wrong refund or a hijacked parcel, because
  ownership and cost checks happen in the policy, after reading.

## The decision record

`decide()` returns:

| Field | What it is |
|---|---|
| `steps` | Ordered `{k, st, d}`: step name, status (`ok`, `warn`, `stop`, `skip`) and the reason |
| `lane` | `auto`, `approval`, `customer`, `human` or `route` |
| `actions` | The system calls to make, in order. Lines starting `//` are notes for the adapter |
| `reply` | The drafted reply to the customer |
| `summary` | One line for the audit log |
| `orderId` | The order it matched, if any |
| `pin` | Context for the v1.1 map-pin step, when it applies |
| `threadRecord` | What to remember about this thread, so a follow-up is not acted on twice |

## State the caller owns

The engine keeps no state. The caller passes in:

- **orders**: a snapshot of the relevant orders from the order system (status, payment type,
  pincode, AWB, ETA, owner email).
- **threads**: earlier outcomes keyed by help-desk thread id, saved from `threadRecord`.

This keeps the engine easy to test and lets it run anywhere: a serverless function triggered by a
help-desk webhook, a queue worker, or a browser for the demo.
