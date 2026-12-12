import type { OrganizerApplicationStatus, UserRole } from './enums';

export interface OrganizerApplicationApplicantDto {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
}

export interface OrganizerApplicationReviewerDto {
  id: string;
  email: string;
  fullName: string;
}

export interface OrganizerApplicationDto {
  id: string;
  userId: string;
  organizationName: string;
  businessEmail: string;
  contactPhone: string;
  city: string;
  websiteUrl: string | null;
  taxOrBusinessId: string | null;
  eventCategory: string;
  description: string;
  status: OrganizerApplicationStatus;
  reviewedById: string | null;
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  applicant: OrganizerApplicationApplicantDto;
  reviewedBy: OrganizerApplicationReviewerDto | null;
}

export interface CreateOrganizerApplicationRequestDto {
  organizationName: string;
  businessEmail: string;
  contactPhone: string;
  city: string;
  websiteUrl?: string;
  taxOrBusinessId?: string;
  eventCategory: string;
  description: string;
}

export type OrganizerApplicationDecision = 'APPROVE' | 'REJECT';

export interface ReviewOrganizerApplicationRequestDto {
  decision: OrganizerApplicationDecision;
  reviewNote?: string;
}

export interface AdminListOrganizerApplicationsQueryDto {
  status?: OrganizerApplicationStatus;
  search?: string;
  page?: number;
  limit?: number;
}
