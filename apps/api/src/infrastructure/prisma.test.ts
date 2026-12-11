import { describe, expect, it } from 'vitest';
import { buildPooledDatabaseUrl } from './prisma';

describe('buildPooledDatabaseUrl', () => {
  it('appends default connection_limit and pool_timeout parameters when missing', () => {
    const result = buildPooledDatabaseUrl(
      'postgresql://eventx:pw@localhost:5433/eventx?schema=public',
    );
    const url = new URL(result);

    expect(url.searchParams.get('schema')).toBe('public');
    expect(url.searchParams.get('connection_limit')).toBe('15');
    expect(url.searchParams.get('pool_timeout')).toBe('10');
  });

  it('respects explicit options and preserves pre-existing query parameters in DATABASE_URL', () => {
    const custom = buildPooledDatabaseUrl(
      'postgresql://eventx:pw@localhost:5433/eventx?connection_limit=25',
      { connectionLimit: 10, poolTimeoutSeconds: 5 },
    );
    const url = new URL(custom);
    expect(url.searchParams.get('connection_limit')).toBe('25');
    expect(url.searchParams.get('pool_timeout')).toBe('5');

    const withOptions = buildPooledDatabaseUrl('postgresql://eventx:pw@localhost:5433/eventx', {
      connectionLimit: 12,
      poolTimeoutSeconds: 7,
    });
    const url2 = new URL(withOptions);
    expect(url2.searchParams.get('connection_limit')).toBe('12');
    expect(url2.searchParams.get('pool_timeout')).toBe('7');
  });
});
