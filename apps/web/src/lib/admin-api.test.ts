import { BookingStatus, EventStatus, UserRole } from '@eventx/shared-types';
import { describe, expect, it, vi } from 'vitest';
import {
  buildAdminAuditLogsQueryString,
  buildAdminBookingsQueryString,
  buildAdminEventsQueryString,
  buildAdminUsersQueryString,
  moderateAdminEvent,
  updateAdminUser,
} from './admin-api';
import * as apiClient from './api-client';

describe('admin API client', () => {
  it('builds admin query strings cleanly for users, events, bookings, and audit logs', () => {
    expect(buildAdminUsersQueryString()).toBe('');
    expect(
      buildAdminUsersQueryString({
        role: UserRole.ORGANIZER,
        isActive: false,
        search: ' alice ',
        page: 1,
        limit: 20,
      }),
    ).toBe('?role=ORGANIZER&isActive=false&search=alice&page=1&limit=20');

    expect(
      buildAdminEventsQueryString({
        status: EventStatus.PUBLISHED,
        search: 'summit',
        page: 2,
      }),
    ).toBe('?status=PUBLISHED&search=summit&page=2');

    expect(
      buildAdminBookingsQueryString({
        status: BookingStatus.CONFIRMED,
        eventId: 'evt-9',
        from: '2026-12-01',
      }),
    ).toBe('?status=CONFIRMED&eventId=evt-9&from=2026-12-01');

    expect(
      buildAdminAuditLogsQueryString({
        action: 'ADMIN_USER_UPDATED',
        targetType: 'USER',
        limit: 25,
      }),
    ).toBe('?action=ADMIN_USER_UPDATED&targetType=USER&limit=25');
  });

  it('sends PATCH requests for user moderation and event cancellation', async () => {
    const spy = vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      success: true,
      data: {} as never,
    });

    await updateAdminUser('user-1', {
      role: UserRole.ORGANIZER,
      isActive: false,
      reason: 'Policy check',
    });
    expect(spy).toHaveBeenCalledWith('/admin/users/user-1', {
      method: 'PATCH',
      body: JSON.stringify({
        role: UserRole.ORGANIZER,
        isActive: false,
        reason: 'Policy check',
      }),
    });

    await moderateAdminEvent('evt-1', {
      status: EventStatus.CANCELLED,
      reason: 'Venue maintenance',
    });
    expect(spy).toHaveBeenCalledWith('/admin/events/evt-1/status', {
      method: 'PATCH',
      body: JSON.stringify({
        status: EventStatus.CANCELLED,
        reason: 'Venue maintenance',
      }),
    });

    spy.mockRestore();
  });
});
