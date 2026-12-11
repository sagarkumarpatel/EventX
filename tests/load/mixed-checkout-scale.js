import { check, sleep } from 'k6';
import http from 'k6/http';
import exec from 'k6/execution';
import { Counter, Rate } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://nginx';
const EVENT_ID = __ENV.EVENT_ID;
const EVENT_SLUG = __ENV.EVENT_SLUG;
const POOL_SEAT_IDS = JSON.parse(__ENV.POOL_SEAT_IDS || '[]');
const TOKENS = JSON.parse(__ENV.TOKENS_JSON || '[]');

const checkoutConfirmed = new Counter('checkout_confirmed');
const checkoutErrors = new Rate('checkout_unexpected_errors');
const instanceApi1 = new Counter('instance_api_1');
const instanceApi2 = new Counter('instance_api_2');

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  scenarios: {
    mixed_traffic: {
      executor: 'shared-iterations',
      vus: 30,
      iterations: 240,
      maxDuration: '60s',
    },
  },
  thresholds: {
    checkout_unexpected_errors: ['rate<0.01'],
  },
};

function trackInstance(res) {
  const id = res.headers['X-Instance-Id'] || res.headers['x-instance-id'];
  if (id === 'api-1') instanceApi1.add(1);
  if (id === 'api-2') instanceApi2.add(1);
}

export default function () {
  const iter = exec.scenario.iterationInTest;
  const token = TOKENS[iter % TOKENS.length];

  const browseRes = http.get(`${BASE_URL}/api/v1/events/${EVENT_SLUG}`);
  trackInstance(browseRes);
  check(browseRes, { 'browse detail 200': (r) => r.status === 200 });

  if (iter < POOL_SEAT_IDS.length) {
    const seatId = POOL_SEAT_IDS[iter];

    const bookingRes = http.post(
      `${BASE_URL}/api/v1/bookings`,
      JSON.stringify({ eventId: EVENT_ID, seatIds: [seatId] }),
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': `k6-mix-book-${iter}`,
        },
      },
    );
    trackInstance(bookingRes);
    const bookedOk = check(bookingRes, { 'booking created 201': (r) => r.status === 201 });
    if (!bookedOk) {
      checkoutErrors.add(1);
      return;
    }

    const bookingId = bookingRes.json('data.id');
    const orderRes = http.post(
      `${BASE_URL}/api/v1/payments/orders`,
      JSON.stringify({ bookingId }),
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'Idempotency-Key': `k6-mix-ord-${iter}`,
        },
      },
    );
    trackInstance(orderRes);
    const orderOk = check(orderRes, { 'order created 201': (r) => r.status === 201 });
    if (!orderOk) {
      checkoutErrors.add(1);
      return;
    }

    const paymentId = orderRes.json('data.id');
    const completeRes = http.post(
      `${BASE_URL}/api/v1/payments/${paymentId}/sandbox-complete`,
      JSON.stringify({ outcome: 'SUCCEEDED' }),
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      },
    );
    trackInstance(completeRes);
    const settledOk = check(completeRes, {
      'webhook settled 200': (r) => r.status === 200 && r.json('data.outcome') === 'CONFIRMED',
    });
    checkoutErrors.add(!settledOk);
    if (settledOk) {
      checkoutConfirmed.add(1);
    }
  } else {
    const seatsRes = http.get(`${BASE_URL}/api/v1/events/${EVENT_ID}/seats`);
    trackInstance(seatsRes);
    const ok = check(seatsRes, { 'seats read 200': (r) => r.status === 200 });
    checkoutErrors.add(!ok);
  }

  sleep(0.02);
}
