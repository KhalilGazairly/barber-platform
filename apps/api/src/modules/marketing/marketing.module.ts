import { Module } from '@nestjs/common';
import { CampaignsService } from './campaigns.service';
import { CustomerReviewsController, MarketingController } from './marketing.controller';
import { ReviewsService } from './reviews.service';

@Module({ controllers: [MarketingController, CustomerReviewsController], providers: [CampaignsService, ReviewsService], exports: [CampaignsService] })
export class MarketingModule {}
