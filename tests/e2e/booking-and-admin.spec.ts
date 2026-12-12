import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import dotenv from 'dotenv';
import { PrismaClient, UserRole as PrismaUserRole } from '../../apps/api/src/generated/prisma';

const rootEnv = path.resolve(__dirname, '../../.env');
if (fs.existsSync(rootEnv)) {
  dotenv.config({ path: rootEnv });
}

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

async function apiJson<T>(
  route: string,
  options: RequestInit & { token?: string } = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Content-Type', 'application/json');
  if (options.token) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }

  const res = await fetch(`${API_BASE_URL}${route}`, {
    ...options,
    headers,
  });
  const body = (await res.json()) as { success: boolean; data: T; error?: { message: string } };
  if (!res.ok || !body.success) {
    throw new Error(`API ${route} failed (${res.status}): ${body.error?.message ?? 'Unknown'}`);
  }
  return body.data;
}

test.describe.serial('EventX End-to-End Customer & Admin Flows', () => {
  const prisma = new PrismaClient({
    datasources: {
      db: {
        url:
          process.env.DATABASE_URL ??
          'postgresql://eventx:eventx_local_dev_pw@localhost:5433/eventx?schema=public',
      },
    },
  });

  const runTag = crypto.randomUUID().slice(0, 8);
  const organizerEmail = `e2e-org-${runTag}@eventx.test`;
  const adminEmail = `e2e-admin-${runTag}@eventx.test`;
  const customerEmail = `e2e-cust-${runTag}@eventx.test`;
  const password = 'Password123!';

  const eventTitle = `E2E Cloud Concert ${runTag}`;
  let eventSlug = '';
  let eventId = '';
  let venueId = '';
  const trackedUserIds: string[] = [];

  test.beforeAll(async () => {
    const orgReg = await apiJson<{ user: { id: string } }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: organizerEmail,
        password,
        fullName: 'E2E Organizer',
      }),
    });
    trackedUserIds.push(orgReg.user.id);
    await prisma.user.update({
      where: { id: orgReg.user.id },
      data: { role: PrismaUserRole.ORGANIZER },
    });
    const orgLogin = await apiJson<{ accessToken: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: organizerEmail, password }),
    });
    const orgToken = orgLogin.accessToken;

    const adminReg = await apiJson<{ user: { id: string } }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: adminEmail,
        password,
        fullName: 'E2E Admin',
      }),
    });
    trackedUserIds.push(adminReg.user.id);
    await prisma.user.update({
      where: { id: adminReg.user.id },
      data: { role: PrismaUserRole.ADMIN },
    });

    const venue = await apiJson<{ id: string }>('/venues', {
      method: 'POST',
      token: orgToken,
      body: JSON.stringify({
        name: `E2E Arena ${runTag}`,
        city: 'Bengaluru',
        address: '100 Indiranagar',
        totalCapacity: 50,
      }),
    });
    venueId = venue.id;

    await apiJson(`/venues/${venueId}/seats`, {
      method: 'POST',
      token: orgToken,
      body: JSON.stringify({
        seats: [
          { section: 'Main', rowLabel: 'A', seatNumber: '1', seatCategory: 'STANDARD' },
          { section: 'Main', rowLabel: 'A', seatNumber: '2', seatCategory: 'STANDARD' },
          { section: 'Main', rowLabel: 'A', seatNumber: '3', seatCategory: 'STANDARD' },
        ],
      }),
    });

    const startsAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
    const endsAt = new Date(Date.now() + 75 * 60 * 60 * 1000).toISOString();
    const createdEvent = await apiJson<{ id: string; slug: string }>('/events', {
      method: 'POST',
      token: orgToken,
      body: JSON.stringify({
        venueId,
        title: eventTitle,
        category: 'Concert',
        description: 'Automated Playwright end-to-end verification concert.',
        startsAt,
        endsAt,
      }),
    });
    eventId = createdEvent.id;
    eventSlug = createdEvent.slug;

    await apiJson(`/events/${eventId}/publish`, {
      method: 'POST',
      token: orgToken,
      body: JSON.stringify({ defaultPriceMinor: 3000, currency: 'USD' }),
    });
  });

  test.afterAll(async () => {
    const customer = await prisma.user.findUnique({ where: { email: customerEmail } });
    if (customer) {
      trackedUserIds.push(customer.id);
    }

    const bookings = eventId
      ? await prisma.booking.findMany({ where: { eventId }, select: { id: true } })
      : [];
    const bookingIds = bookings.map((b) => b.id);

    const payments =
      bookingIds.length > 0
        ? await prisma.payment.findMany({
            where: { bookingId: { in: bookingIds } },
            select: { id: true, providerOrderId: true },
          })
        : [];
    const paymentIds = payments.map((p) => p.id);

    if (bookingIds.length > 0 || paymentIds.length > 0) {
      await prisma.outboxEvent.deleteMany({
        where: { aggregateId: { in: [...bookingIds, ...paymentIds] } },
      });
      await prisma.auditLog.deleteMany({
        where: { targetId: { in: [...bookingIds, ...paymentIds] } },
      });
    }
    if (paymentIds.length > 0) {
      await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
    }
    if (bookingIds.length > 0) {
      await prisma.bookingItem.deleteMany({ where: { bookingId: { in: bookingIds } } });
      await prisma.booking.deleteMany({ where: { id: { in: bookingIds } } });
    }
    if (eventId) {
      await prisma.eventSeat.deleteMany({ where: { eventId } });
      await prisma.eventPricingTier.deleteMany({ where: { eventId } });
      await prisma.event.deleteMany({ where: { id: eventId } });
    }
    if (venueId) {
      await prisma.venueSeat.deleteMany({ where: { venueId } });
      await prisma.venue.deleteMany({ where: { id: venueId } });
    }
    if (trackedUserIds.length > 0) {
      const applications = await prisma.organizerApplication.findMany({
        where: { userId: { in: trackedUserIds } },
        select: { id: true },
      });
      const applicationIds = applications.map((a) => a.id);
      if (applicationIds.length > 0) {
        await prisma.outboxEvent.deleteMany({ where: { aggregateId: { in: applicationIds } } });
        await prisma.auditLog.deleteMany({ where: { targetId: { in: applicationIds } } });
        await prisma.organizerApplication.deleteMany({ where: { id: { in: applicationIds } } });
      }
      await prisma.notification.deleteMany({ where: { userId: { in: trackedUserIds } } });
      await prisma.auditLog.deleteMany({
        where: {
          OR: [{ actorId: { in: trackedUserIds } }, { targetId: { in: trackedUserIds } }],
        },
      });
      await prisma.idempotencyKey.deleteMany({ where: { userId: { in: trackedUserIds } } });
      await prisma.refreshToken.deleteMany({ where: { userId: { in: trackedUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: trackedUserIds } } });
    }

    await prisma.$disconnect();
  });

  test('customer discovers event, registers, reserves seats, completes sandbox payment, and sees booking & admin analytics', async ({
    page,
  }) => {
    // 1. Event discovery & search
    await page.goto('/events');
    await page.getByLabel('Search events').fill(runTag);
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(page.getByText(eventTitle)).toBeVisible();

    await page
      .locator('article', { hasText: eventTitle })
      .getByRole('link', { name: /View details/i })
      .click();
    await expect(page).toHaveURL(new RegExp(`/events/${eventSlug}`));
    await expect(page.getByRole('heading', { name: eventTitle })).toBeVisible();
    await expect(
      page.getByRole('button', {
        name: /Section Main Row A Seat 1, STANDARD, \$30\.00, AVAILABLE/,
      }),
    ).toBeVisible();

    // 2. Register customer account via UI
    await page.getByRole('link', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/register/);
    await page.getByLabel('Full name').fill('E2E Customer');
    await page.getByLabel('Email address').fill(customerEmail);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/profile/);

    // 3. Select 2 seats & reserve
    await page.goto(`/events/${eventSlug}`);
    await page
      .getByRole('button', { name: /Section Main Row A Seat 1, STANDARD, \$30\.00, AVAILABLE/ })
      .click();
    await page
      .getByRole('button', { name: /Section Main Row A Seat 2, STANDARD, \$30\.00, AVAILABLE/ })
      .click();
    await expect(page.getByText(/2 seat\(s\) selected · Subtotal: \$60\.00/)).toBeVisible();

    await page.getByRole('button', { name: 'Reserve selected seats' }).click();
    await expect(page).toHaveURL(/\/bookings\/[0-9a-f-]+$/);
    await expect(page.getByText('PENDING_PAYMENT')).toBeVisible();

    // 4. Create payment order & complete sandbox webhook settlement
    await page.getByRole('button', { name: /Proceed to Pay \(\$60\.00\)/ }).click();
    const completePayBtn = page.getByRole('button', {
      name: /Complete Sandbox Payment \(\$60\.00\)/,
    });
    await expect(completePayBtn).toBeVisible();
    await completePayBtn.click();

    await expect(page.getByText(/Booking Confirmed!/)).toBeVisible();
    await expect(page.getByText('CONFIRMED').first()).toBeVisible();

    // 5. Verify My Bookings & Payments pages
    await page.getByRole('link', { name: 'My Bookings', exact: true }).click();
    await expect(page).toHaveURL(/\/bookings/);
    await expect(page.getByText(eventTitle).first()).toBeVisible();

    await page.getByRole('link', { name: 'Payments', exact: true }).click();
    await expect(page).toHaveURL(/\/payments/);
    await expect(
      page.locator('article', { hasText: eventTitle }).getByText('SUCCEEDED', { exact: true }),
    ).toBeVisible();

    // 5b. Customer applies to Become an Organizer (BookMyShow onboarding flow)
    await page.getByRole('link', { name: 'Become Organizer', exact: true }).click();
    await expect(page).toHaveURL(/\/become-organizer/);
    await page.getByLabel('Organization / Brand Name').fill('E2E Live Shows');
    await page.getByLabel('Business Email').fill(customerEmail);
    await page.getByLabel('Contact Phone').fill('+91 9876543210');
    await page.getByLabel('Primary City').fill('Mumbai');
    await page.getByLabel('Primary Event Category').fill('Concert');
    await page
      .getByLabel('Tell us about the events you host')
      .fill('Organizing live stadium concerts and indie festivals across Mumbai.');
    await page.getByRole('button', { name: 'Submit Organizer Application' }).click();
    await expect(page.getByText('Application Under Review')).toBeVisible();

    // 6. Sign out and sign in as ADMIN to inspect /admin separated tabs & approve request
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);

    await page.getByLabel('Email address').fill(adminEmail);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/profile/);

    await page.getByRole('link', { name: 'Admin', exact: true }).click();
    await expect(page).toHaveURL(/\/admin/);
    await expect(page.getByRole('heading', { name: 'Admin Dashboard & Analytics' })).toBeVisible();
    await page.getByLabel('Filter analytics by event').selectOption(eventId);
    await expect(page.getByRole('cell', { name: new RegExp(eventTitle) })).toBeVisible();
    await expect(page.getByText('$60.00').first()).toBeVisible();

    // Verify separated Customers tab sees customerEmail
    await page.getByLabel('Search customers').fill(customerEmail);
    await expect(page.getByText(customerEmail).first()).toBeVisible();

    // Open Organizer Requests tab -> inspect business details & approve
    await page.getByRole('button', { name: /Organizer Requests/i }).click();
    await expect(page.getByText('E2E Live Shows')).toBeVisible();
    await page
      .locator('article', { hasText: 'E2E Live Shows' })
      .getByRole('button', { name: 'Approve as Organizer' })
      .click();
    await expect(page.getByText(/is now an ORGANIZER/)).toBeVisible();

    // Verify customer now appears in the separated Organizers tab
    await page.getByRole('button', { name: 'Organizers', exact: true }).click();
    await page.getByLabel('Search organizers').fill(customerEmail);
    await expect(page.getByText(customerEmail).first()).toBeVisible();
  });
});
