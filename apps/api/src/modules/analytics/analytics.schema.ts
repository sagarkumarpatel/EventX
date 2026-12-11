import { z } from 'zod';

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parseAnalyticsDate(value: string, boundary: 'start' | 'end'): Date {
  if (DATE_ONLY_REGEX.test(value)) {
    return new Date(`${value}T${boundary === 'start' ? '00:00:00.000' : '23:59:59.999'}Z`);
  }
  return new Date(value);
}

function makeDateBoundarySchema(boundary: 'start' | 'end') {
  return z
    .string()
    .trim()
    .min(1)
    .refine(
      (val) => {
        if (DATE_ONLY_REGEX.test(val)) {
          return !Number.isNaN(parseAnalyticsDate(val, boundary).getTime());
        }
        return !Number.isNaN(Date.parse(val));
      },
      { message: 'Must be a valid ISO datetime or YYYY-MM-DD date string' },
    )
    .transform((val) => parseAnalyticsDate(val, boundary));
}

const baseFilterObject = z.object({
  from: makeDateBoundarySchema('start').optional(),
  to: makeDateBoundarySchema('end').optional(),
  eventId: z.string().uuid().optional(),
});

export const analyticsFilterQuerySchema = baseFilterObject.refine(
  (data) => !data.from || !data.to || data.from.getTime() <= data.to.getTime(),
  {
    message: '`from` date must be earlier than or equal to `to` date',
    path: ['to'],
  },
);

export const eventPerformanceQuerySchema = baseFilterObject
  .extend({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine((data) => !data.from || !data.to || data.from.getTime() <= data.to.getTime(), {
    message: '`from` date must be earlier than or equal to `to` date',
    path: ['to'],
  });
