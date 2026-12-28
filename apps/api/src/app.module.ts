import { type DynamicModule, Module, type OnApplicationShutdown, type Provider } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ErrorFilter } from './common/errors.js';
import { RequestKeys } from './common/request-keys.js';
import { Config } from './config/config.js';
import { Database } from './database/database.js';
import { HealthController } from './health/health.controller.js';
import { AlertsService } from './modules/alerts/alerts.service.js';
import { AuditService } from './modules/audit/audit.service.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { AuthGuard } from './modules/auth/auth.guard.js';
import { AuthService } from './modules/auth/auth.service.js';
import { BranchesService } from './modules/companies/branches.service.js';
import { CompaniesController } from './modules/companies/companies.controller.js';
import { CompaniesService } from './modules/companies/companies.service.js';
import { CreditNotesService } from './modules/credit-notes/credit-notes.service.js';
import { CustomersController, CustomersService } from './modules/customers/customers.js';
import { ApiKeysService } from './modules/developer/api-keys.service.js';
import { DeveloperController } from './modules/developer/developer.controller.js';
import { WebhooksService } from './modules/developer/webhooks.service.js';
import { DocumentBuilder } from './modules/documents/document-builder.js';
import { DocumentsController } from './modules/documents/documents.controller.js';
import { DocumentsService } from './modules/documents/documents.service.js';
import { AiHelper } from './modules/fixes/ai-helper.js';
import { FixesController } from './modules/fixes/fixes.controller.js';
import { FixesService } from './modules/fixes/fixes.service.js';
import { ImportsController } from './modules/imports/imports.controller.js';
import { ImportsService } from './modules/imports/imports.service.js';
import { ChecksService } from './modules/invoices/checks.service.js';
import { DetailsService } from './modules/invoices/details.service.js';
import { InvoiceReader } from './modules/invoices/invoice-reader.js';
import { InvoicesController } from './modules/invoices/invoices.controller.js';
import { InvoicesService } from './modules/invoices/invoices.service.js';
import { IssueService } from './modules/invoices/issue.service.js';
import { LinksController } from './modules/links/links.controller.js';
import { LinksService } from './modules/links/links.service.js';
import { ProductsController, ProductsService } from './modules/products/products.js';
import { MatchingService } from './modules/purchasing/matching.service.js';
import { PurchaseOrdersService } from './modules/purchasing/purchase-orders.service.js';
import {
  PurchaseOrdersController,
  ReceivedController,
  SignalsController,
  SuppliersController,
} from './modules/purchasing/purchasing.controllers.js';
import { ReceivedService } from './modules/purchasing/received.service.js';
import { SuppliersService } from './modules/purchasing/suppliers.service.js';
import { ProviderStatementClient } from './modules/reconciliations/provider-statement.client.js';
import { ReconciliationsController } from './modules/reconciliations/reconciliations.controller.js';
import { ReconciliationsService } from './modules/reconciliations/reconciliations.service.js';
import { ReportsController } from './modules/reports/reports.controller.js';
import { ReportsService } from './modules/reports/reports.service.js';
import { ReplaysService } from './modules/rules/replays.service.js';
import { RulesController } from './modules/rules/rules.controller.js';
import { ShopController } from './modules/shop/shop.controller.js';
import { ShopDevicesService } from './modules/shop/shop-devices.service.js';
import { ShopSalesService } from './modules/shop/shop-sales.service.js';
import { CallbackController } from './modules/submissions/callback.controller.js';
import { Connections } from './modules/submissions/connections.js';
import { SendQueue } from './modules/submissions/send-queue.js';
import { SenderService } from './modules/submissions/sender.service.js';
import { TrackerService } from './modules/submissions/tracker.service.js';
import { OnboardingService } from './modules/units/onboarding.service.js';
import { SecretStore } from './modules/units/secret-store.js';
import { UnitsService } from './modules/units/units.service.js';

const services: Provider[] = [
  AiHelper,
  AlertsService,
  ApiKeysService,
  AuditService,
  AuthService,
  BranchesService,
  ChecksService,
  CompaniesService,
  Connections,
  CreditNotesService,
  CustomersService,
  DetailsService,
  DocumentBuilder,
  DocumentsService,
  FixesService,
  ImportsService,
  InvoiceReader,
  InvoicesService,
  IssueService,
  LinksService,
  MatchingService,
  OnboardingService,
  ProductsService,
  ProviderStatementClient,
  PurchaseOrdersService,
  ReceivedService,
  ReconciliationsService,
  ReplaysService,
  ReportsService,
  RequestKeys,
  SecretStore,
  SenderService,
  SendQueue,
  ShopDevicesService,
  ShopSalesService,
  SuppliersService,
  TrackerService,
  UnitsService,
  WebhooksService,
];

/** Closes the database last, after the services that use it. */
@Module({})
export class AppModule implements OnApplicationShutdown {
  constructor(private readonly db: Database) {}

  static with(config: Config): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        AuthController,
        CallbackController,
        CompaniesController,
        CustomersController,
        DeveloperController,
        DocumentsController,
        FixesController,
        HealthController,
        ImportsController,
        InvoicesController,
        LinksController,
        ProductsController,
        PurchaseOrdersController,
        ReceivedController,
        ReconciliationsController,
        ReportsController,
        RulesController,
        ShopController,
        SignalsController,
        SuppliersController,
      ],
      providers: [
        { provide: Config, useValue: config },
        { provide: Database, useFactory: () => new Database(config.DATABASE_URL, config.DATABASE_POOL) },
        ...services,
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_FILTER, useClass: ErrorFilter },
      ],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    await this.db.destroy();
  }
}
