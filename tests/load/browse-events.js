import { check, sleep } from 'k6';
import http from 'k6/http';
import { Counter, Rate } from 'k6/metrics';

const BASE_URL = __ENV.BASE_URL || 'http://nginx';
const EVENT_ID = __ENV.EVENT_ID;
const EVENT_SLUG = __ENV.EVENT_SLUG;

const cacheHits = new Rate('cache_hit_ratio');
const instanceApi1 = new Counter('instance_api_1');
const instanceApi2 = new Counter('instance_api_2');

export const options = {
  vus: 50,
  duration: '20s',
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
  },
};

function trackInstance(res) {
  const id = res.headers['X-Instance-Id'] || res.headers['x-instance-id'];
  if (id === 'api-1') instanceApi1.add(1);
  if (id === 'api-2') instanceApi2.add(1);
}

export default function () {
  const listRes = http.get(`${BASE_URL}/api/v1/events?limit=10`);
  trackInstance(listRes);
  cacheHits.add((listRes.headers['X-Cache'] || listRes.headers['x-cache']) === 'HIT');
  check(listRes, { 'list status is 200': (r) => r.status === 200 });

  const popularRes = http.get(`${BASE_URL}/api/v1/events/popular?limit=5`);
  trackInstance(popularRes);
  cacheHits.add((popularRes.headers['X-Cache'] || popularRes.headers['x-cache']) === 'HIT');
  check(popularRes, { 'popular status is 200': (r) => r.status === 200 });

  if (EVENT_SLUG) {
    const detailRes = http.get(`${BASE_URL}/api/v1/events/${EVENT_SLUG}`);
    trackInstance(detailRes);
    cacheHits.add((detailRes.headers['X-Cache'] || detailRes.headers['x-cache']) === 'HIT');
    check(detailRes, { 'detail status is 200': (r) => r.status === 200 });
  }

  if (EVENT_ID) {
    const seatsRes = http.get(`${BASE_URL}/api/v1/events/${EVENT_ID}/seats`);
    trackInstance(seatsRes);
    check(seatsRes, { 'seats status is 200': (r) => r.status === 200 });
  }

  sleep(0.05);
}
