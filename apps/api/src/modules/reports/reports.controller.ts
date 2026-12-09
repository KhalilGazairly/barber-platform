import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@barber/shared-types';
import { DashboardQuery, ReportRangeQuery, dashboardQuery, reportRangeQuery } from '@barber/validation';
import { TenantContext } from '../../common/auth-context';
import { RequirePermissions, Tenant } from '../../common/decorators/auth.decorators';
import { ApiZodQuery, zod } from '../../common/validation/zod';
import { ReportsService } from './reports.service';

@ApiTags('reports')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Salon-Id', required: true })
@RequirePermissions(PERMISSIONS.REPORTS_READ)
@Controller('reports')
export class ReportsController {
  constructor(private readonly svc: ReportsService) {}

  @Get('dashboard') @ApiOperation({ summary: "Today's KPIs (sales, collections, appointments, queue, top services)" }) @ApiZodQuery(dashboardQuery)
  dashboard(@Tenant() c: TenantContext, @Query(zod(dashboardQuery)) q: DashboardQuery) {
    return this.svc.dashboard(c, q);
  }

  @Get('sales') @ApiOperation({ summary: 'Daily sales, collections by method, refunds, expenses, commissions and profit' }) @ApiZodQuery(reportRangeQuery as never)
  sales(@Tenant() c: TenantContext, @Query(zod(reportRangeQuery)) q: ReportRangeQuery) {
    return this.svc.sales(c, q);
  }

  @Get('staff-performance') @ApiZodQuery(reportRangeQuery as never)
  staff(@Tenant() c: TenantContext, @Query(zod(reportRangeQuery)) q: ReportRangeQuery) {
    return this.svc.staffPerformance(c, q);
  }

  @Get('services') @ApiZodQuery(reportRangeQuery as never)
  services(@Tenant() c: TenantContext, @Query(zod(reportRangeQuery)) q: ReportRangeQuery) {
    return this.svc.services(c, q);
  }

  @Get('customers') @ApiZodQuery(reportRangeQuery as never)
  customers(@Tenant() c: TenantContext, @Query(zod(reportRangeQuery)) q: ReportRangeQuery) {
    return this.svc.customers(c, q);
  }
}
