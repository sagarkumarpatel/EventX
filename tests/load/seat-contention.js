import { check } from 'k6';
import http from 'k6/http';
import exec from 'k6/execution';
import { Counter, Rate } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://nginx';
const EVENT_ID = __ENV.EVENT_ID;
const TARGET_SEAT_ID = __ENV.TARGET_SEAT_ID;
const TOKENS = JSON.parse(__ENV.TOKENS_JSON || '[]');

http.setResponseCallback(http.expectedStatuses(201, 409));

const createdCount = new Counter('booking_created_201');
const conflictCount = new Counter('booking_conflict_409');
const unexpectedErrorRate = new Rate('unexpected_errors');

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  scenarios: {
    single_seat_storm: {
      executor: 'shared-iterations',
      vus: 100,
      iterations: 1000,
      maxDuration: '60s',
    },
  },
  thresholds: {
    unexpected_errors: ['rate==0'],
    booking_created_201: ['count==1'],
  },
};

export default function () {
  const iter = exec.scenario.iterationInTest;
  const token = TOKENS[iter % TOKENS.length];

  const payload = JSON.stringify({
    eventId: EVENT_ID,
    seatIds: [TARGET_SEAT_ID],
  });

  const res = http.post(`${BASE_URL}/api/v1/bookings`, payload, {
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'Idempotency-Key': `k6-race-${iter}-${Date.now()}`,
    },
  });

  if (res.status === 201) {
    createdCount.add(1);
  } else if (res.status === 409) {
    conflictCount.add(1);
  }
  unexpectedErrorRate.add(res.status !== 201 && res.status !== 409);

  check(res, {
    'status is 201 or 409': (r) => r.status === 201 || r.status === 409,
  });
}
