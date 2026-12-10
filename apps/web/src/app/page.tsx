import { ApiStatusCard } from '@/components/api-status-card';

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col justify-center px-6 py-12">
      <div className="space-y-8">
        <header className="space-y-3">
          <span className="inline-flex items-center rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
            Phase 1 Foundation
          </span>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
            EventX Ticket Booking Platform
          </h1>
          <p className="max-w-2xl text-base text-slate-600">
            High-concurrency event discovery and atomic seat reservation system powered by Next.js,
            Express, PostgreSQL, Redis, and RabbitMQ.
          </p>
        </header>

        <ApiStatusCard />

        <section className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="font-semibold text-slate-900">Atomic Seat Holds</h3>
            <p className="mt-1 text-sm text-slate-600">
              PostgreSQL row-level locking prevents double-booking under high traffic.
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="font-semibold text-slate-900">Idempotent Checkout</h3>
            <p className="mt-1 text-sm text-slate-600">
              Safe payment retries and signature-verified webhooks keep bookings consistent.
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="font-semibold text-slate-900">Async Notifications</h3>
            <p className="mt-1 text-sm text-slate-600">
              Transactional outbox + RabbitMQ decouple confirmation emails from checkout.
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
