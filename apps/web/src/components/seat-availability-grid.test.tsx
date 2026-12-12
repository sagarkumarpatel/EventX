import { SeatStatus, type EventSeatsAvailabilityResponseDto } from '@eventx/shared-types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SeatAvailabilityGrid } from './seat-availability-grid';

const mockPush = vi.fn();
const mockFetchEventSeats = vi.fn();
const mockCreateBooking = vi.fn();
const mockUseAuth = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: ReactNode;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

vi.mock('@/providers/auth-provider', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('@/lib/bookings-api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/bookings-api')>('@/lib/bookings-api');
  return {
    ...actual,
    createBooking: (...args: unknown[]) => mockCreateBooking(...args),
  };
});

vi.mock('@/lib/inventory-api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/inventory-api')>('@/lib/inventory-api');
  return {
    ...actual,
    fetchEventSeats: (...args: unknown[]) => mockFetchEventSeats(...args),
  };
});

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const sampleAvailability: EventSeatsAvailabilityResponseDto = {
  eventId: 'evt-100',
  summary: {
    total: 4,
    available: 2,
    held: 1,
    booked: 1,
    blocked: 0,
  },
  pricingTiers: [
    {
      id: 'tier-1',
      eventId: 'evt-100',
      seatCategory: 'STANDARD',
      priceMinor: 2500,
      currency: 'USD',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  ],
  seats: [
    {
      id: 'seat-1',
      eventId: 'evt-100',
      venueSeatId: 'vs-1',
      section: 'Main',
      rowLabel: 'A',
      seatNumber: '1',
      seatCategory: 'STANDARD',
      status: SeatStatus.AVAILABLE,
      priceMinor: 2500,
      currency: 'USD',
      holdExpiresAt: null,
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
    {
      id: 'seat-2',
      eventId: 'evt-100',
      venueSeatId: 'vs-2',
      section: 'Main',
      rowLabel: 'A',
      seatNumber: '2',
      seatCategory: 'STANDARD',
      status: SeatStatus.AVAILABLE,
      priceMinor: 2500,
      currency: 'USD',
      holdExpiresAt: null,
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
    {
      id: 'seat-3',
      eventId: 'evt-100',
      venueSeatId: 'vs-3',
      section: 'Main',
      rowLabel: 'A',
      seatNumber: '3',
      seatCategory: 'STANDARD',
      status: SeatStatus.HELD,
      priceMinor: 2500,
      currency: 'USD',
      holdExpiresAt: '2026-12-11T12:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
    {
      id: 'seat-4',
      eventId: 'evt-100',
      venueSeatId: 'vs-4',
      section: 'Main',
      rowLabel: 'A',
      seatNumber: '4',
      seatCategory: 'STANDARD',
      status: SeatStatus.BOOKED,
      priceMinor: 2500,
      currency: 'USD',
      holdExpiresAt: null,
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  ],
};

describe('SeatAvailabilityGrid component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchEventSeats.mockResolvedValue(sampleAvailability);
    mockUseAuth.mockReturnValue({ isAuthenticated: true });
    mockCreateBooking.mockResolvedValue({ id: 'booking-999' });
  });

  it('disables non-available seats, calculates multi-seat subtotal, and submits reservation', async () => {
    renderWithQuery(<SeatAvailabilityGrid eventId="evt-100" mode="customer" />);

    const seat1Btn = await screen.findByRole('button', {
      name: /Section Main Row A Seat 1, STANDARD, \$25\.00, Available/,
    });
    const seat2Btn = screen.getByRole('button', {
      name: /Section Main Row A Seat 2, STANDARD, \$25\.00, Available/,
    });
    const heldBtn = screen.getByRole('button', {
      name: /Section Main Row A Seat 3, STANDARD, \$25\.00, Unavailable/,
    });
    const bookedBtn = screen.getByRole('button', {
      name: /Section Main Row A Seat 4, STANDARD, \$25\.00, Booked/,
    });
    expect(screen.queryByText(/held/i)).not.toBeInTheDocument();

    expect(seat1Btn).toBeEnabled();
    expect(heldBtn).toBeDisabled();
    expect(bookedBtn).toBeDisabled();

    fireEvent.click(seat1Btn);
    fireEvent.click(seat2Btn);

    expect(screen.getByText(/2 seat\(s\) selected · Subtotal: \$50\.00/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reserve selected seats' }));

    await waitFor(() => {
      expect(mockCreateBooking).toHaveBeenCalledWith(
        { eventId: 'evt-100', seatIds: ['seat-1', 'seat-2'] },
        expect.any(String),
      );
      expect(mockPush).toHaveBeenCalledWith('/bookings/booking-999');
    });
  });
});
