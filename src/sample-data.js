/**
 * Sample data for the demo and the tests. Every person, order, address and email here is
 * invented. The brand is fictional ("a D2C skincare brand"); all integrations are simulated.
 */

/** The demo runs on a fixed date so courier SLA checks behave the same for everyone. */
export const DEMO_TODAY = '2026-11-24';

export const ORDERS = {
  '503000101': { name: 'Aarav', email: 'aarav.k@example.com', items: 'Gentle Cleanser ×2, Body Lotion ×1', total: 578, pay: 'prepaid', status: 'packed', pin: '560037', city: 'Bengaluru', awb: '—', eta: '2026-11-26' },
  '503000102': { name: 'Ananya', email: 'ananya.r@example.com', items: 'Salicylic Acid Serum ×1', total: 545, pay: 'prepaid', status: 'in_transit', pin: '560038', city: 'Bengaluru', awb: 'DL7781203345', eta: '2026-11-24' },
  '503000103': { name: 'Kabir', email: 'kabir.m@example.com', items: 'Sunscreen SPF 50 ×2', total: 798, pay: 'cod', status: 'in_transit', pin: '400076', city: 'Mumbai', awb: 'XB5520918830', eta: '2026-11-25' },
  '503000104': { name: 'Meera', email: 'meera.iyer@example.com', items: 'Vitamin C Serum ×1', total: 599, pay: 'prepaid', status: 'placed', pin: '600020', city: 'Chennai', awb: '—', eta: '2026-11-27' },
  '503000105': { name: 'Meera', email: 'meera.iyer@example.com', items: 'Hair Serum ×1', total: 699, pay: 'prepaid', status: 'packed', pin: '600020', city: 'Chennai', awb: '—', eta: '2026-11-27' },
  '503000106': { name: 'Sneha', email: 'sneha.p@example.com', items: 'Ceramide Moisturizer ×1', total: 449, pay: 'prepaid', status: 'packed', pin: '560076', city: 'Bengaluru', awb: '—', eta: '2026-11-26' },
  '503000107': { name: 'Dev', email: 'dev.n@example.com', items: 'Retinal Serum ×1', total: 799, pay: 'prepaid', status: 'placed', pin: '122002', city: 'Gurugram', awb: '—', eta: '2026-11-27' },
  '503000108': { name: 'Rohan', email: 'rohan.d@example.com', items: 'Retinol Serum ×1', total: 499, pay: 'prepaid', status: 'in_transit', pin: '110017', city: 'New Delhi', awb: 'DL7779011207', eta: '2026-11-20' },
  '503000109': { name: 'Arjun', email: 'arjun.k@example.com', items: 'Niacinamide Serum ×1', total: 599, pay: 'prepaid', status: 'manifested', pin: '500081', city: 'Hyderabad', awb: 'SF3310457762', eta: '2026-11-26' },
  '503000110': { name: 'Priya', email: 'priya.s@example.com', items: 'Peptide Serum ×1', total: 699, pay: 'cod', status: 'delivered', pin: '380015', city: 'Ahmedabad', awb: 'DL7770044519', eta: '2026-11-21' },
  '503000111': { name: 'Nikhil', email: 'nikhil.j@example.com', items: 'Sunscreen SPF 50 ×1, Lip Balm ×1', total: 648, pay: 'prepaid', status: 'placed', pin: '411038', city: 'Pune', awb: '—', eta: '2026-11-27' },
};
for (const [id, o] of Object.entries(ORDERS)) o.id = id;

/** An earlier outcome on one thread, so the "did this go through??" email has history. */
export const THREADS = {
  'T-000104': { at: '10:12', order: '503000104', pin: '600090', summary: 'Delivery address updated to 22, 4th Street, Besant Nagar, Chennai 600090 before packing.' },
};

export const EMAILS = [
  { id: 1, order: '503000101', thread: 'T-000101', from: 'aarav.k@example.com', subject: 'URGENT: Delivery address change, order #503000101',
    body: 'Hi Support Team,\n\nI just placed order #503000101 and the delivery address on it is wrong. Please update it before the order is dispatched and send it to the address below:\n\nRoom 12, Sunrise Co-Living PG, 3rd Main Road, BTM Layout 2nd Stage, Beside City Bakery, Bengaluru 560076\n\nThanks,\nAarav',
    note: 'The motivating case: an address-change email minutes after ordering, while the order is still packed.' },
  { id: 2, order: '503000102', thread: 'T-000102', from: 'ananya.r@example.com', subject: 'galat address',
    body: 'Hi, order 503000102 mein galat address daal diya.\n\nNaya address: Flat 304, Sai Residency, 5th Block, Koramangala, Bengaluru 560034\n\nPlease redirect kar do, thanks',
    note: 'Hinglish, parcel already in transit, same city: courier redirect.' },
  { id: 3, order: '503000103', thread: 'T-000103', from: 'kabir.m@example.com', subject: 'Change delivery address',
    body: "Need to change delivery address for order #503000103. I've moved to Pune this week.\n\nNew address: B-12, Lunkad Gardens, Viman Nagar, Pune 411014\n\nKabir",
    note: 'COD, in transit, different city: return and reship, so it goes for approval.' },
  { id: 4, order: null, thread: 'T-meera-2', from: 'meera.iyer@example.com', subject: 'Address',
    body: 'Hello, please change my delivery address to 7, Kalakshetra Road, Thiruvanmiyur, Chennai 600041.\n\nMeera',
    note: 'No order number and two open orders: ask which one, and pause both meanwhile.' },
  { id: 5, order: '503000106', thread: 'T-000106', from: 'courier.help.desk@example.net', subject: 'Redirect request, urgent',
    body: 'Dear team, we are your courier partner. The customer has asked us to redirect order 503000106.\n\nDeliver to: Shop 4, Main Road, Nayabazar, Siliguri 734005\n\nPlease update urgently.',
    note: 'Parcel-hijack attempt: the sender is not on the order, so nothing changes without the owner\'s OTP.' },
  { id: 6, order: '503000107', thread: 'T-000107', from: 'dev.n@example.com', subject: 'wrong address on my order',
    body: 'Please change address for order 503000107 to Tower 3, DLF Phase 2, Gurugram\n\nDev',
    note: 'Incomplete address (no pincode): pause dispatch and ask for what is missing.' },
  { id: 7, order: '503000108', thread: 'T-000108', from: 'rohan.d@example.com', subject: 'Where is my order?',
    body: "Where is my order 503000108? It's been 5 days and still not delivered.",
    note: 'Status question on a late parcel: answer from tracking and flag the courier SLA breach.' },
  { id: 8, order: '503000109', thread: 'T-000109', from: 'arjun.k@example.com', subject: 'Wrong address entered',
    body: 'Hi team, I entered my old office address by mistake on order 503000109. Please send it to: Flat 9B, Aparna Towers, Kondapur, Hyderabad 500084\n\nArjun',
    note: 'Label printed, not picked up: pull from manifest, void and relabel.' },
  { id: 9, order: '503000110', thread: 'T-000110', from: 'priya.s@example.com', subject: 'Change address',
    body: 'Change address for order 503000110 to 14, Shanti Kunj, Paldi, Ahmedabad 380007',
    note: 'Already delivered: a person checks proof of delivery.' },
  { id: 10, order: '503000104', thread: 'T-000104', from: 'meera.iyer@example.com', subject: 'Re: Address change for order 503000104',
    body: 'Hi, did this go through?? Nobody replied.',
    note: 'Repeat on a handled thread: restate the earlier outcome, no second action.' },
  { id: 11, order: '503000111', thread: 'T-000111', from: 'nikhil.j@example.com', subject: 'Cancel order',
    body: "Please cancel my order 503000111, ordered by mistake. Don't want it.",
    note: 'Cancellation before dispatch: cancel and refund automatically.' },
  { id: 12, order: null, thread: 'T-pitch', from: 'growth@example-agency.com', subject: 'Partnership proposal',
    body: 'Hi, we help D2C brands grow with influencer campaigns. Can we get 15 mins this week to discuss a partnership?',
    note: 'Not a support ticket: routed to partnerships.' },
];

/** Deep copies, so the demo and each test start from clean data. */
export const freshOrders = () => JSON.parse(JSON.stringify(ORDERS));
export const freshThreads = () => JSON.parse(JSON.stringify(THREADS));
