import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PERMISSIONS } from '@barber/shared-types';
import {
  AudienceFilter, CreateCampaignInput, CreateReviewInput, ReplyReviewInput, ReviewListQuery, ScheduleCampaignInput,
  audienceFilterSchema, createCampaignSchema, createReviewSchema, replyReviewSchema, reviewListQuery, scheduleCampaignSchema,
} from '@barber/validation';
import { CustomerContext, RequestMeta, TenantContext } from '../../common/auth-context';
import { CurrentCustomer, CustomerRoute, Public, ReqMeta, RequireActiveSubscription, RequirePermissions, Tenant } from '../../common/decorators/auth.decorators';
import { ApiZodBody, ApiZodQuery, zod } from '../../common/validation/zod';
import { CampaignsService } from './campaigns.service';
import { ReviewsService } from './reviews.service';

const publishSchema = z.object({ is_published: z.boolean() });

@ApiTags('marketing')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Salon-Id', required: true })
@Controller()
export class MarketingController {
  constructor(private readonly campaigns: CampaignsService, private readonly reviews: ReviewsService) {}

  @RequirePermissions(PERMISSIONS.CAMPAIGNS_MANAGE) @Get('campaigns')
  list(@Tenant() c: TenantContext) {
    return this.campaigns.list(c);
  }

  @RequirePermissions(PERMISSIONS.CAMPAIGNS_MANAGE) @Post('campaigns/preview') @HttpCode(200)
  @ApiOperation({ summary: 'Audience size and how many have marketing consent' }) @ApiZodBody(audienceFilterSchema)
  preview(@Tenant() c: TenantContext, @Body(zod(audienceFilterSchema)) b: AudienceFilter) {
    return this.campaigns.preview(c, b);
  }

  @RequirePermissions(PERMISSIONS.CAMPAIGNS_MANAGE) @Post('campaigns') @ApiZodBody(createCampaignSchema)
  create(@Tenant() c: TenantContext, @Body(zod(createCampaignSchema)) b: CreateCampaignInput, @ReqMeta() m: RequestMeta) {
    return this.campaigns.create(c, b, m);
  }

  @RequirePermissions(PERMISSIONS.CAMPAIGNS_MANAGE) @Get('campaigns/:id')
  get(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.campaigns.get(c, id);
  }

  @RequirePermissions(PERMISSIONS.CAMPAIGNS_MANAGE) @RequireActiveSubscription() @Post('campaigns/:id/send') @HttpCode(200)
  @ApiOperation({ summary: 'Schedule (or send now); only consenting customers receive it' }) @ApiZodBody(scheduleCampaignSchema)
  send(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(scheduleCampaignSchema)) b: ScheduleCampaignInput, @ReqMeta() m: RequestMeta) {
    return this.campaigns.schedule(c, id, b, m);
  }

  @RequirePermissions(PERMISSIONS.CAMPAIGNS_MANAGE) @Post('campaigns/:id/cancel') @HttpCode(200)
  cancel(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @ReqMeta() m: RequestMeta) {
    return this.campaigns.cancel(c, id, m);
  }

  @RequirePermissions(PERMISSIONS.REVIEWS_READ) @Get('reviews') @ApiZodQuery(reviewListQuery)
  reviewsList(@Tenant() c: TenantContext, @Query(zod(reviewListQuery)) q: ReviewListQuery) {
    return this.reviews.list(c, q);
  }

  @RequirePermissions(PERMISSIONS.REVIEWS_REPLY) @Post('reviews/:id/reply') @HttpCode(200) @ApiZodBody(replyReviewSchema)
  reply(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(replyReviewSchema)) b: ReplyReviewInput, @ReqMeta() m: RequestMeta) {
    return this.reviews.reply(c, id, b.reply, m);
  }

  @RequirePermissions(PERMISSIONS.REVIEWS_REPLY) @Patch('reviews/:id') @ApiZodBody(publishSchema)
  publish(@Tenant() c: TenantContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(publishSchema)) b: z.infer<typeof publishSchema>, @ReqMeta() m: RequestMeta) {
    return this.reviews.setPublished(c, id, b.is_published, m);
  }
}

@ApiTags('customer-app')
@Controller()
export class CustomerReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @CustomerRoute() @ApiBearerAuth() @Post('customer/appointments/:id/review') @ApiZodBody(createReviewSchema)
  create(@CurrentCustomer() c: CustomerContext, @Param('id', ParseUUIDPipe) id: string, @Body(zod(createReviewSchema)) b: CreateReviewInput) {
    return this.reviews.create(c, id, b);
  }

  @Public() @Get('public/salons/:id/reviews')
  publicReviews(@Param('id', ParseUUIDPipe) id: string) {
    return this.reviews.publicList(id);
  }
}
