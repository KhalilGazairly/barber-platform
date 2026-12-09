import { Injectable } from '@nestjs/common';
import { ERROR_CODES } from '@barber/shared-types';
import { AppError } from '../../common/errors/app-error';
import { Tx } from '../../database/tenant-db.service';

/** BR-S-4: plan limits on branches and active staff. */
@Injectable()
export class PlanLimitsService {
  private async currentPlan(tx: Tx, salonId: string) {
    const sub = await tx.salon_subscriptions.findFirst({
      where: { salon_id: salonId, status: { in: ['trial', 'active', 'past_due'] } },
      include: { subscription_plans: true },
    });
    if (!sub) throw AppError.unprocessable(ERROR_CODES.SUBSCRIPTION_INACTIVE, 'No active subscription');
    return sub.subscription_plans;
  }

  async assertCanAddBranch(tx: Tx, salonId: string): Promise<void> {
    const plan = await this.currentPlan(tx, salonId);
    const count = await tx.branches.count({ where: { salon_id: salonId, is_active: true } });
    if (count >= plan.max_branches) {
      throw AppError.unprocessable(ERROR_CODES.PLAN_LIMIT_REACHED, `Your plan allows ${plan.max_branches} active branch(es)`, {
        limit: plan.max_branches, current: count, plan: plan.code,
      });
    }
  }

  async assertCanAddStaff(tx: Tx, salonId: string): Promise<void> {
    const plan = await this.currentPlan(tx, salonId);
    const count = await tx.staff.count({ where: { salon_id: salonId, status: 'active' } });
    if (count >= plan.max_staff) {
      throw AppError.unprocessable(ERROR_CODES.PLAN_LIMIT_REACHED, `Your plan allows ${plan.max_staff} active staff`, {
        limit: plan.max_staff, current: count, plan: plan.code,
      });
    }
  }
}
