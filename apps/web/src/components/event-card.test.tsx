import { EventStatus, type EventDto } from '@eventx/shared-types';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { EventCard } from './event-card';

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

describe('EventCard component', () => {
  const sampleEvent: EventDto = {
    id: 'evt-1',
    organizerId: 'org-1',
    venueId: 'ven-1',
    title: 'Neon Nights Symphony',
    slug: 'neon-nights-symphony',
    description: 'An orchestral electronic concert under the stars.',
    category: 'Concert',
    imageUrl: null,
    status: EventStatus.PUBLISHED,
    startsAt: '2026-12-20T19:30:00.000Z',
    endsAt: '2026-12-20T22:30:00.000Z',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    venue: {
      id: 'ven-1',
      name: 'Grand Civic Arena',
      city: 'Austin',
      address: '500 Congress Ave',
      totalCapacity: 5000,
    },
  };

  it('renders event metadata, venue info, capacity, and details link', () => {
    render(<EventCard event={sampleEvent} bookingCount={42} />);

    expect(screen.getByText('Neon Nights Symphony')).toBeInTheDocument();
    expect(screen.getByText('Concert')).toBeInTheDocument();
    expect(screen.getByText('42 booked')).toBeInTheDocument();
    expect(screen.getByText(/Grand Civic Arena/)).toBeInTheDocument();
    expect(screen.getByText('Austin')).toBeInTheDocument();
    expect(screen.getByText(/Capacity 5,000/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View details/ })).toHaveAttribute(
      'href',
      '/events/neon-nights-symphony',
    );
  });

  it('shows Popular badge when bookingCount is 0 and fallback text without venue', () => {
    render(<EventCard event={{ ...sampleEvent, venue: undefined }} bookingCount={0} />);

    expect(screen.getByText('Popular')).toBeInTheDocument();
    expect(screen.getByText('Venue TBA')).toBeInTheDocument();
  });
});
