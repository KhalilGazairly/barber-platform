import { Module } from '@nestjs/common';
import { CommissionsModule } from '../commissions/commissions.module';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { CashClosingService } from './cash-closing.service';
import { ExpensesService } from './expenses.service';
import { InventoryService } from './inventory.service';
import { CashClosingController, ExpensesController, InventoryController, PosController } from './pos.controller';
import { PosService } from './pos.service';

@Module({
  imports: [CommissionsModule, LoyaltyModule],
  controllers: [PosController, InventoryController, ExpensesController, CashClosingController],
  providers: [PosService, InventoryService, ExpensesService, CashClosingService],
  exports: [PosService],
})
export class PosModule {}
