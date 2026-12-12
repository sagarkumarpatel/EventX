import type {
  AdminListOrganizerApplicationsQueryDto,
  CreateOrganizerApplicationRequestDto,
  OrganizerApplicationDto,
  PaginationMeta,
  ReviewOrganizerApplicationRequestDto,
} from '@eventx/shared-types';
import { z } from 'zod';
import { apiFetch } from './api-client';

export const organizerApplicationFormSchema = z.object({
  organizationName: z
    .string()
    .trim()
    .min(2, 'Organization name must be at least 2 characters')
    .max(150),
  businessEmail: z.string().trim().email('Valid business email is required').max(255),
  contactPhone: z
    .string()
    .trim()
    .min(7, 'Contact phone must be at least 7 characters')
    .max(30)
    .regex(/^[+0-9()\-\s]+$/, 'Contact phone contains invalid characters'),
  city: z.string().trim().min(2, 'City is required').max(100),
  websiteUrl: z
    .string()
    .trim()
    .refine(
      (val) => val === '' || val.startsWith('http://') || val.startsWith('https://'),
      'Website URL must start with http:// or https://',
    ),
  taxOrBusinessId: z.string().trim().max(64),
  eventCategory: z.string().trim().min(2, 'Primary event category is required').max(80),
  description: z
    .string()
    .trim()
    .min(20, 'Please describe your organization and events (at least 20 characters)')
    .max(1500),
});

export type OrganizerApplicationFormValues = z.infer<typeof organizerApplicationFormSchema>;

export function buildAdminOrganizerApplicationsQueryString(
  query: AdminListOrganizerApplicationsQueryDto = {},
): string {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.search?.trim()) params.set('search', query.search.trim());
  if (query.page !== undefined) params.set('page', String(query.page));
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export async function submitOrganizerApplication(
  input: CreateOrganizerApplicationRequestDto,
): Promise<OrganizerApplicationDto> {
  const res = await apiFetch<OrganizerApplicationDto>('/organizer-applications', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.data;
}

export async function fetchMyOrganizerApplications(): Promise<OrganizerApplicationDto[]> {
  const res = await apiFetch<OrganizerApplicationDto[]>('/organizer-applications/me');
  return res.data;
}

export async function fetchAdminOrganizerApplications(
  query: AdminListOrganizerApplicationsQueryDto = {},
): Promise<{ applications: OrganizerApplicationDto[]; meta?: PaginationMeta }> {
  const qs = buildAdminOrganizerApplicationsQueryString(query);
  const res = await apiFetch<OrganizerApplicationDto[]>(`/admin/organizer-applications${qs}`);
  return { applications: res.data, meta: res.meta };
}

export async function reviewAdminOrganizerApplication(
  applicationId: string,
  input: ReviewOrganizerApplicationRequestDto,
): Promise<OrganizerApplicationDto> {
  const res = await apiFetch<OrganizerApplicationDto>(
    `/admin/organizer-applications/${encodeURIComponent(applicationId)}/review`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
  return res.data;
}
