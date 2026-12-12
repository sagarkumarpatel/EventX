import type {
  OrganizerApplicationDto,
  OrganizerApplicationStatus,
  UserRole,
} from '@eventx/shared-types';
import type {
  OrganizerApplication as PrismaOrganizerApplication,
  UserRole as PrismaUserRole,
} from '../../generated/prisma';

export interface OrganizerApplicationWithUsersRecord extends PrismaOrganizerApplication {
  user: {
    id: string;
    email: string;
    fullName: string;
    role: PrismaUserRole;
    isActive: boolean;
  };
  reviewedBy: {
    id: string;
    email: string;
    fullName: string;
  } | null;
}

export function toOrganizerApplicationDto(
  record: OrganizerApplicationWithUsersRecord,
): OrganizerApplicationDto {
  return {
    id: record.id,
    userId: record.userId,
    organizationName: record.organizationName,
    businessEmail: record.businessEmail,
    contactPhone: record.contactPhone,
    city: record.city,
    websiteUrl: record.websiteUrl,
    taxOrBusinessId: record.taxOrBusinessId,
    eventCategory: record.eventCategory,
    description: record.description,
    status: record.status as unknown as OrganizerApplicationStatus,
    reviewedById: record.reviewedById,
    reviewNote: record.reviewNote,
    reviewedAt: record.reviewedAt ? record.reviewedAt.toISOString() : null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    applicant: {
      id: record.user.id,
      email: record.user.email,
      fullName: record.user.fullName,
      role: record.user.role as unknown as UserRole,
      isActive: record.user.isActive,
    },
    reviewedBy: record.reviewedBy
      ? {
          id: record.reviewedBy.id,
          email: record.reviewedBy.email,
          fullName: record.reviewedBy.fullName,
        }
      : null,
  };
}
