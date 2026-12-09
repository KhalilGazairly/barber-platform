import { Module } from '@nestjs/common';
import { CommissionsModule } from '../commissions/commissions.module';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { ExpensesService } from './expenses.service';
import { InventoryService } from './inventory.service';
import { ExpensesController, InventoryController, PosController } from './pos.controller';
import { PosService } from './pos.service';

@Module({
  imports: [CommissionsModule, LoyaltyModule],
  controllers: [PosController, InventoryController, ExpensesController],
  providers: [PosService, InventoryService, ExpensesService],
  exports: [PosService],
})
export class PosModule {}
