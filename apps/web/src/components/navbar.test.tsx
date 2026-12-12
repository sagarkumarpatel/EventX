import { UserRole, type UserProfile } from '@eventx/shared-types';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Navbar } from './navbar';

const mockPush = vi.fn();
const mockLogout = vi.fn().mockResolvedValue(undefined);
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

function makeUser(role: UserRole): UserProfile {
  return {
    id: 'user-1',
    email: `${role.toLowerCase()}@eventx.test`,
    fullName: `Test ${role}`,
    role,
    isActive: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

describe('Navbar component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows public auth links when unauthenticated', () => {
    mockUseAuth.mockReturnValue({
      user: null,
      status: 'unauthenticated',
      isAuthenticated: false,
      logout: mockLogout,
    });

    render(<Navbar />);

    expect(screen.getByRole('link', { name: 'Events' })).toHaveAttribute('href', '/events');
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'Create account' })).toHaveAttribute(
      'href',
      '/register',
    );
    expect(screen.queryByRole('link', { name: 'My Bookings' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument();
  });

  it('shows role-appropriate navigation links for CUSTOMER, ORGANIZER, and ADMIN', async () => {
    mockUseAuth.mockReturnValue({
      user: makeUser(UserRole.CUSTOMER),
      status: 'authenticated',
      isAuthenticated: true,
      logout: mockLogout,
    });
    const { rerender } = render(<Navbar />);
    expect(screen.getByRole('link', { name: 'My Bookings' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Become Organizer' })).toHaveAttribute(
      'href',
      '/become-organizer',
    );
    expect(screen.queryByRole('link', { name: 'Organizer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument();

    mockUseAuth.mockReturnValue({
      user: makeUser(UserRole.ORGANIZER),
      status: 'authenticated',
      isAuthenticated: true,
      logout: mockLogout,
    });
    rerender(<Navbar />);
    expect(screen.getByRole('link', { name: 'Add Events' })).toHaveAttribute('href', '/organizer');
    expect(screen.getByRole('link', { name: 'My All Events' })).toHaveAttribute(
      'href',
      '/organizer/events',
    );
    expect(screen.getByRole('link', { name: 'Revenue' })).toHaveAttribute(
      'href',
      '/organizer/revenue',
    );
    expect(screen.queryByRole('link', { name: 'Organizer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Become Organizer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument();

    mockUseAuth.mockReturnValue({
      user: makeUser(UserRole.ADMIN),
      status: 'authenticated',
      isAuthenticated: true,
      logout: mockLogout,
    });
    rerender(<Navbar />);
    expect(screen.queryByRole('link', { name: 'My Bookings' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Organizer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Become Organizer' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin');

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => {
      expect(mockLogout).toHaveBeenCalledTimes(1);
      expect(mockPush).toHaveBeenCalledWith('/login');
    });
  });
});
