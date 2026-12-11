import { Module } from '@nestjs/common';
import { AfricaTalkingCallbackModule } from './africas-talking-callback/africa-talking-callback.module.js';
import { AuditModule } from './audit/audit.module.js';
import { AnalyticsModule } from './analytics/analytics.module.js';
import { AudioModule } from './audio/audio.module.js';
import { BillingAdminModule } from './billing-admin/billing-admin.module.js';
import { AppConfigModule } from './config/app-config.module.js';
import { AuthModule } from './auth/auth.module.js';
import { BillingModule } from './billing/billing.module.js';
import { CampaignsModule } from './campaigns/campaigns.module.js';
import { ContactsModule } from './contacts/contacts.module.js';
import { CustomRolesModule } from './custom-roles/custom-roles.module.js';
import { EmailProvidersModule } from './email-providers/email-providers.module.js';
import { HealthModule } from './health/health.module.js';
import { InfrastructureModule } from './infrastructure/infrastructure.module.js';
import { OrganizationsModule } from './organizations/organizations.module.js';
import { ObservabilityModule } from './observability/observability.module.js';
import { OperationsModule } from './operations/operations.module.js';
import { SmsFallbackModule } from './sms/sms-fallback.module.js';
import { PaymentIntentsModule } from './payments/payment-intents.module.js';
import { PaymentProvidersModule } from './payments/payment-providers.module.js';
import { PlatformAdminModule } from './platform-admin/platform-admin.module.js';
import { SupportModule } from './support/support.module.js';
import { TechnicalModule } from './technical/technical.module.js';
import { VoiceProvidersModule } from './voice-providers/voice-providers.module.js';

/**
 * Root API module.
 *
 * Truevine Voice is a modular monolith: feature modules live in `src/modules/*`
 * as they are introduced, and this module only wires them together. Cross-module
 * access goes through exported providers, never through direct imports of another
 * module's internals.
 */
@Module({
  imports: [
    AppConfigModule,
    InfrastructureModule,
    HealthModule,
    AuthModule,
    OrganizationsModule,
    CampaignsModule,
    BillingModule,
    BillingAdminModule,
    ContactsModule,
    CustomRolesModule,
    EmailProvidersModule,
    OperationsModule,
    PaymentProvidersModule,
    PaymentIntentsModule,
    PlatformAdminModule,
    SupportModule,
    TechnicalModule,
    AuditModule,
    AudioModule,
    AnalyticsModule,
    VoiceProvidersModule,
    AfricaTalkingCallbackModule,
    SmsFallbackModule,
    ObservabilityModule,
  ],
})
export class AppModule {}
