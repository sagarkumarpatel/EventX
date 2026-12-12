import type { OrganizerApplicationDto, PaginationMeta } from '@eventx/shared-types';
import type { AnalyticsCacheCoordinator } from '../analytics/analytics-cache';
import type { OrganizerApplicationRepository } from './organizer-application.repository';
import type {
  AdminListOrganizerApplicationsQuery,
  CreateOrganizerApplicationInput,
  ReviewOrganizerApplicationInput,
} from './organizer-application.schema';

export class OrganizerApplicationService {
  constructor(
    private readonly repo: OrganizerApplicationRepository,
    private readonly analyticsCache?: AnalyticsCacheCoordinator,
  ) {}

  public async submitApplication(params: {
    userId: string;
    input: CreateOrganizerApplicationInput;
    ipAddress?: string;
  }): Promise<OrganizerApplicationDto> {
    return this.repo.createApplication(params);
  }

  public async listMyApplications(userId: string): Promise<OrganizerApplicationDto[]> {
    return this.repo.listForUser(userId);
  }

  public async listAdminApplications(
    filters: AdminListOrganizerApplicationsQuery,
  ): Promise<{ applications: OrganizerApplicationDto[]; meta: PaginationMeta }> {
    return this.repo.listForAdmin(filters);
  }

  public async reviewApplication(params: {
    applicationId: string;
    actorId: string;
    input: ReviewOrganizerApplicationInput;
    ipAddress?: string;
  }): Promise<OrganizerApplicationDto> {
    const reviewed = await this.repo.reviewApplication(params);
    if (params.input.decision === 'APPROVE') {
      await this.analyticsCache?.invalidateAll();
    }
    return reviewed;
  }
}
