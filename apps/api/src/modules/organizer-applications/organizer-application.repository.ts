import type { OrganizerApplicationDto, PaginationMeta } from '@eventx/shared-types';
import {
  OrganizerApplicationStatus as PrismaOrganizerApplicationStatus,
  OutboxStatus as PrismaOutboxStatus,
  Prisma,
  UserRole as PrismaUserRole,
  type PrismaClient,
} from '../../generated/prisma';
import { BadRequestError, ConflictError, NotFoundError } from '../../shared/errors';
import type {
  AdminListOrganizerApplicationsQuery,
  CreateOrganizerApplicationInput,
  ReviewOrganizerApplicationInput,
} from './organizer-application.schema';
import {
  toOrganizerApplicationDto,
  type OrganizerApplicationWithUsersRecord,
} from './organizer-application.types';

const applicationInclude = {
  user: {
    select: {
      id: true,
      email: true,
      fullName: true,
      role: true,
      isActive: true,
    },
  },
  reviewedBy: {
    select: {
      id: true,
      email: true,
      fullName: true,
    },
  },
} as const;

function buildMeta(page: number, limit: number, totalItems: number): PaginationMeta {
  return {
    page,
    limit,
    totalItems,
    totalPages: Math.max(1, Math.ceil(totalItems / limit)),
  };
}

export class OrganizerApplicationRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async createApplication(params: {
    userId: string;
    input: CreateOrganizerApplicationInput;
    ipAddress?: string;
  }): Promise<OrganizerApplicationDto> {
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const applicant = await tx.user.findUnique({
          where: { id: params.userId },
          select: { id: true, role: true, isActive: true },
        });

        if (!applicant) {
          throw new NotFoundError('User account not found');
        }
        if (!applicant.isActive) {
          throw new BadRequestError('Suspended accounts cannot apply for organizer access');
        }
        if (applicant.role !== PrismaUserRole.CUSTOMER) {
          throw new ConflictError('Only customer accounts can apply for organizer access');
        }

        const existingPending = await tx.organizerApplication.findFirst({
          where: {
            userId: params.userId,
            status: PrismaOrganizerApplicationStatus.PENDING,
          },
          select: { id: true },
        });

        if (existingPending) {
          throw new ConflictError('You already have a pending organizer application under review');
        }

        const row = await tx.organizerApplication.create({
          data: {
            userId: params.userId,
            organizationName: params.input.organizationName,
            businessEmail: params.input.businessEmail,
            contactPhone: params.input.contactPhone,
            city: params.input.city,
            websiteUrl: params.input.websiteUrl ?? null,
            taxOrBusinessId: params.input.taxOrBusinessId ?? null,
            eventCategory: params.input.eventCategory,
            description: params.input.description,
            status: PrismaOrganizerApplicationStatus.PENDING,
          },
          include: applicationInclude,
        });

        await tx.auditLog.create({
          data: {
            actorId: params.userId,
            action: 'ORGANIZER_APPLICATION_SUBMITTED',
            targetType: 'ORGANIZER_APPLICATION',
            targetId: row.id,
            metadata: {
              organizationName: row.organizationName,
              businessEmail: row.businessEmail,
              city: row.city,
              eventCategory: row.eventCategory,
            } as Prisma.InputJsonValue,
            ipAddress: params.ipAddress ?? null,
          },
        });

        return row;
      });

      return toOrganizerApplicationDto(created as OrganizerApplicationWithUsersRecord);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictError('You already have a pending organizer application under review');
      }
      throw error;
    }
  }

  public async listForUser(userId: string): Promise<OrganizerApplicationDto[]> {
    const rows = await this.prisma.organizerApplication.findMany({
      where: { userId },
      include: applicationInclude,
      orderBy: { createdAt: 'desc' },
      take: 20,
    });

    return rows.map((row) => toOrganizerApplicationDto(row as OrganizerApplicationWithUsersRecord));
  }

  public async listForAdmin(
    filters: AdminListOrganizerApplicationsQuery,
  ): Promise<{ applications: OrganizerApplicationDto[]; meta: PaginationMeta }> {
    const where: Prisma.OrganizerApplicationWhereInput = {
      ...(filters.status
        ? { status: filters.status as unknown as PrismaOrganizerApplicationStatus }
        : {}),
      ...(filters.search
        ? {
            OR: [
              { organizationName: { contains: filters.search, mode: 'insensitive' } },
              { businessEmail: { contains: filters.search, mode: 'insensitive' } },
              { city: { contains: filters.search, mode: 'insensitive' } },
              { user: { email: { contains: filters.search, mode: 'insensitive' } } },
              { user: { fullName: { contains: filters.search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const skip = (filters.page - 1) * filters.limit;
    const [rows, totalItems] = await this.prisma.$transaction([
      this.prisma.organizerApplication.findMany({
        where,
        include: applicationInclude,
        orderBy: [{ createdAt: 'desc' }],
        skip,
        take: filters.limit,
      }),
      this.prisma.organizerApplication.count({ where }),
    ]);

    return {
      applications: rows.map((row) =>
        toOrganizerApplicationDto(row as OrganizerApplicationWithUsersRecord),
      ),
      meta: buildMeta(filters.page, filters.limit, totalItems),
    };
  }

  public async reviewApplication(params: {
    applicationId: string;
    actorId: string;
    input: ReviewOrganizerApplicationInput;
    ipAddress?: string;
  }): Promise<OrganizerApplicationDto> {
    const updated = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; user_id: string; status: string }>>`
        SELECT id, user_id, status
        FROM organizer_applications
        WHERE id = ${params.applicationId}::uuid
        FOR UPDATE
      `;

      const target = locked[0];
      if (!target) {
        throw new NotFoundError('Organizer application not found');
      }
      if (target.status !== PrismaOrganizerApplicationStatus.PENDING) {
        throw new ConflictError('This organizer application has already been reviewed');
      }

      const applicant = await tx.user.findUnique({
        where: { id: target.user_id },
        select: { id: true, role: true, isActive: true },
      });

      if (!applicant) {
        throw new NotFoundError('Applicant user account not found');
      }

      const isApprove = params.input.decision === 'APPROVE';
      const nextStatus = isApprove
        ? PrismaOrganizerApplicationStatus.APPROVED
        : PrismaOrganizerApplicationStatus.REJECTED;
      const now = new Date();

      if (isApprove) {
        if (!applicant.isActive) {
          throw new BadRequestError('Cannot approve organizer access for a suspended account');
        }
        if (applicant.role === PrismaUserRole.CUSTOMER) {
          await tx.user.update({
            where: { id: applicant.id },
            data: { role: PrismaUserRole.ORGANIZER },
          });
        }
      }

      const row = await tx.organizerApplication.update({
        where: { id: params.applicationId },
        data: {
          status: nextStatus,
          reviewedById: params.actorId,
          reviewNote: params.input.reviewNote ?? null,
          reviewedAt: now,
        },
        include: applicationInclude,
      });

      const action = isApprove
        ? 'ORGANIZER_APPLICATION_APPROVED'
        : 'ORGANIZER_APPLICATION_REJECTED';
      const eventType = isApprove
        ? 'organizer_application.approved'
        : 'organizer_application.rejected';

      await tx.auditLog.create({
        data: {
          actorId: params.actorId,
          action,
          targetType: 'ORGANIZER_APPLICATION',
          targetId: row.id,
          metadata: {
            applicantUserId: applicant.id,
            organizationName: row.organizationName,
            previousRole: applicant.role,
            newRole:
              isApprove && applicant.role === PrismaUserRole.CUSTOMER
                ? 'ORGANIZER'
                : applicant.role,
            reviewNote: row.reviewNote,
          } as Prisma.InputJsonValue,
          ipAddress: params.ipAddress ?? null,
        },
      });

      await tx.outboxEvent.create({
        data: {
          aggregateType: 'ORGANIZER_APPLICATION',
          aggregateId: row.id,
          eventType,
          routingKey: eventType,
          status: PrismaOutboxStatus.PENDING,
          payload: {
            userId: applicant.id,
            applicationId: row.id,
            organizationName: row.organizationName,
            reviewNote: row.reviewNote,
          } as Prisma.InputJsonValue,
        },
      });

      return row;
    });

    return toOrganizerApplicationDto(updated as OrganizerApplicationWithUsersRecord);
  }
}
