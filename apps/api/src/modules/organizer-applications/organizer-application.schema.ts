import { OrganizerApplicationStatus } from '@eventx/shared-types';
import { z } from 'zod';

const optionalTrimmedUrlSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z
    .string()
    .trim()
    .url('Website must be a valid URL starting with http:// or https://')
    .max(255)
    .refine((val) => val.startsWith('http://') || val.startsWith('https://'), {
      message: 'Website URL must use http:// or https://',
    })
    .optional(),
);

const optionalTaxIdSchema = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().min(2).max(64).optional(),
);

export const organizerApplicationUuidParamSchema = z.object({
  id: z.string().uuid('Invalid application ID'),
});

export const createOrganizerApplicationSchema = z.object({
  organizationName: z
    .string()
    .trim()
    .min(2, 'Organization name must be at least 2 characters')
    .max(150),
  businessEmail: z.string().trim().toLowerCase().email('Valid business email is required').max(255),
  contactPhone: z
    .string()
    .trim()
    .min(7, 'Contact phone must be at least 7 characters')
    .max(30)
    .regex(/^[+0-9()\-\s]+$/, 'Contact phone contains invalid characters'),
  city: z.string().trim().min(2, 'City is required').max(100),
  websiteUrl: optionalTrimmedUrlSchema,
  taxOrBusinessId: optionalTaxIdSchema,
  eventCategory: z.string().trim().min(2, 'Primary event category is required').max(80),
  description: z
    .string()
    .trim()
    .min(20, 'Please provide at least 20 characters describing your organization and events')
    .max(1500),
});

export const adminListOrganizerApplicationsQuerySchema = z.object({
  status: z.nativeEnum(OrganizerApplicationStatus).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const reviewOrganizerApplicationSchema = z
  .object({
    decision: z.enum(['APPROVE', 'REJECT']),
    reviewNote: z.preprocess(
      (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
      z.string().trim().max(500).optional(),
    ),
  })
  .superRefine((data, ctx) => {
    if (data.decision === 'REJECT' && (!data.reviewNote || data.reviewNote.trim().length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reviewNote'],
        message:
          'A review reason (at least 5 characters) is required when rejecting an application',
      });
    }
  });

export type CreateOrganizerApplicationInput = z.infer<typeof createOrganizerApplicationSchema>;
export type AdminListOrganizerApplicationsQuery = z.infer<
  typeof adminListOrganizerApplicationsQuerySchema
>;
export type ReviewOrganizerApplicationInput = z.infer<typeof reviewOrganizerApplicationSchema>;
