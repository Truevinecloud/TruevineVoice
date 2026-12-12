import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@truevine/database';

import { DATABASE_CLIENT } from '../tokens.js';
import {
  ContactAlreadyConsentedError,
  ContactPhoneRestrictedError,
  ContactPhoneConflictError,
  ContactUpdateConflictError,
  ContactGroupConflictError,
} from './contact.store.js';
import { authorizeTenantWrite } from '../auth/tenant-write.js';
import type {
  ContactGroupRecord,
  ContactImportRecord,
  ContactRecord,
  ContactStore,
  ProcessImportBatchInput,
} from './contact.store.js';

type Client = PrismaClient;
type Row = {
  organizationId: string;
  id: string;
  phoneE164: string | null;
  destination: string;
  label: string;
  email: string | null;
  voiceConsentAt: Date | null;
  suppressedAt: Date | null;
  suppressionReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  groupLinks: { group: ContactGroupRecord }[];
};
const IMPORT_BATCH_ATTEMPTS = 3;
const view = (row: Row): ContactRecord => ({
  organizationId: row.organizationId,
  id: row.id,
  phoneE164: row.phoneE164 ?? row.destination,
  name: row.label || null,
  email: row.email,
  voiceConsentAt: row.voiceConsentAt,
  suppressedAt: row.suppressedAt,
  suppressionReason: row.suppressionReason,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  groups: row.groupLinks.map((link) => link.group),
});
const importView = (row: {
  organizationId: string;
  id: string;
  createdById: string;
  mapping: unknown;
  status: 'OPEN' | 'COMPLETED';
  nextBatchNumber: number;
  rowsProcessed: number;
  createdCount: number;
  updatedCount: number;
  unchangedCount: number;
  rejectedCount: number;
  warningCount: number;
  createdAt: Date;
  completedAt: Date | null;
}): ContactImportRecord => ({
  organizationId: row.organizationId,
  id: row.id,
  createdById: row.createdById,
  mapping: row.mapping as Readonly<Record<string, string>>,
  status: row.status,
  nextBatchNumber: row.nextBatchNumber,
  rowsProcessed: row.rowsProcessed,
  createdCount: row.createdCount,
  updatedCount: row.updatedCount,
  unchangedCount: row.unchangedCount,
  rejectedCount: row.rejectedCount,
  warningCount: row.warningCount,
  createdAt: row.createdAt,
  completedAt: row.completedAt,
});

/**
 * Builds the organization-scoped search clause for the contact list.
 *
 * Name and email match case-insensitively on the trimmed text. Phones are
 * stored in E.164 (`+256…`), so the digit content of the search is also
 * matched against the stored number, with a Uganda-local leading `0`
 * rewritten to the `256` country code: searching `0772` finds `+256772…`.
 */
function contactSearchWhere(search: string | undefined): Record<string, unknown>[] | undefined {
  const text = search?.trim();
  if (!text) return undefined;
  const clauses: Record<string, unknown>[] = [
    { label: { contains: text, mode: 'insensitive' } },
    { email: { contains: text, mode: 'insensitive' } },
  ];
  const digits = text.replace(/\D/g, '');
  const candidates = new Set<string>();
  if (digits.length >= 2) {
    candidates.add(digits);
    candidates.add(digits.replace(/^\+/, ''));
    if (digits.startsWith('0')) candidates.add(`256${digits.slice(1)}`);
    if (digits.startsWith('256')) candidates.add(`+${digits}`);
  }
  for (const candidate of candidates) {
    clauses.push({ phoneE164: { contains: candidate } });
    clauses.push({ destination: { contains: candidate } });
  }
  return clauses;
}

@Injectable()
export class PrismaContactStore implements ContactStore {
  constructor(@Inject(DATABASE_CLIENT) private readonly prisma: Client) {}

  private audit(
    tx: Pick<Client, 'securityAuditEvent'>,
    organizationId: string,
    actorUserId: string,
    action: string,
    targetType: string,
    targetId: string,
    metadata: object = {},
  ) {
    return tx.securityAuditEvent.create({
      data: {
        organizationId,
        actorUserId,
        action,
        scope: 'ORGANIZATION',
        outcome: 'SUCCESS',
        targetType,
        targetId,
        metadata: metadata as never,
      },
    });
  }

  async createGroup(i: {
    organizationId: string;
    actorUserId: string;
    id: string;
    name: string;
    normalizedName: string;
  }): Promise<ContactGroupRecord> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await authorizeTenantWrite(tx, i.organizationId, i.actorUserId, 'contact:create');
        const row = await tx.contactGroup.create({
          data: {
            organizationId: i.organizationId,
            id: i.id,
            name: i.name,
            normalizedName: i.normalizedName,
            createdById: i.actorUserId,
          },
        });
        await this.audit(
          tx,
          i.organizationId,
          i.actorUserId,
          'contact_group.created',
          'contact_group',
          i.id,
        );
        return { ...row, memberCount: 0 };
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002')
        throw new Error('contact_group_conflict', { cause: e });
      throw e;
    }
  }
  async listGroups(organizationId: string): Promise<readonly ContactGroupRecord[]> {
    const rows = await this.prisma.contactGroup.findMany({
      where: { organizationId },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      include: { _count: { select: { contacts: true } } },
    });
    return rows.map((row) => ({ ...row, memberCount: row._count.contacts }));
  }

  async findGroup(
    organizationId: string,
    groupId: string,
  ): Promise<ContactGroupRecord | undefined> {
    const row = await this.prisma.contactGroup.findUnique({
      where: { organizationId_id: { organizationId, id: groupId } },
      include: { _count: { select: { contacts: true } } },
    });
    return row ? { ...row, memberCount: row._count.contacts } : undefined;
  }

  async updateGroup(i: {
    organizationId: string;
    actorUserId: string;
    groupId: string;
    name: string;
    normalizedName: string;
  }) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await authorizeTenantWrite(tx, i.organizationId, i.actorUserId, 'contact:update');
        const result = await tx.contactGroup.updateMany({
          where: { organizationId: i.organizationId, id: i.groupId },
          data: { name: i.name, normalizedName: i.normalizedName },
        });
        if (!result.count) return undefined;
        const row = await tx.contactGroup.findUniqueOrThrow({
          where: { organizationId_id: { organizationId: i.organizationId, id: i.groupId } },
          include: { _count: { select: { contacts: true } } },
        });
        await this.audit(
          tx,
          i.organizationId,
          i.actorUserId,
          'contact_group.updated',
          'contact_group',
          i.groupId,
          { fields: ['name'] },
        );
        return { ...row, memberCount: row._count.contacts };
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw new ContactGroupConflictError();
      throw error;
    }
  }

  async deleteGroup(i: { organizationId: string; actorUserId: string; groupId: string }) {
    return this.prisma.$transaction(async (tx) => {
      await authorizeTenantWrite(tx, i.organizationId, i.actorUserId, 'contact:update');
      const existing = await tx.contactGroup.findUnique({
        where: { organizationId_id: { organizationId: i.organizationId, id: i.groupId } },
        select: { id: true },
      });
      if (!existing) return 'NOT_FOUND' as const;
      // A group named as a campaign audience must not vanish from draft
      // campaigns through the cascade on CampaignAudienceGroup: recipients are
      // resolved from these links at execution time, so deleting the group
      // would silently shrink a prepared audience. Refuse instead and let the
      // caller remove the group from those campaigns first. Contacts and
      // campaign history (recipient snapshots) are never touched either way.
      const inUse = await tx.campaignAudienceGroup.findFirst({
        where: { organizationId: i.organizationId, groupId: i.groupId },
        select: { campaignId: true },
      });
      if (inUse) return 'IN_USE' as const;
      const deleted = await tx.contactGroup.deleteMany({
        where: { organizationId: i.organizationId, id: i.groupId },
      });
      if (!deleted.count) return 'NOT_FOUND' as const;
      await this.audit(
        tx,
        i.organizationId,
        i.actorUserId,
        'contact_group.deleted',
        'contact_group',
        i.groupId,
      );
      return 'DELETED' as const;
    });
  }

  async setGroupMembership(i: {
    organizationId: string;
    actorUserId: string;
    groupId: string;
    contactId: string;
    member: boolean;
  }) {
    return this.prisma.$transaction(async (tx) => {
      await authorizeTenantWrite(tx, i.organizationId, i.actorUserId, 'contact:update');
      const groups = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM contact_groups WHERE organization_id=${i.organizationId}::uuid AND id=${i.groupId}::uuid FOR UPDATE`;
      if (!groups.length) return undefined;
      const contacts = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM contacts WHERE organization_id=${i.organizationId}::uuid AND id=${i.contactId}::uuid FOR KEY SHARE`;
      if (!contacts.length) return undefined;
      const where = {
        organizationId: i.organizationId,
        groupId: i.groupId,
        contactId: i.contactId,
      };
      const changed = i.member
        ? (await tx.contactGroupMember.createMany({ data: [where], skipDuplicates: true })).count >
          0
        : (await tx.contactGroupMember.deleteMany({ where })).count > 0;
      if (changed)
        await this.audit(
          tx,
          i.organizationId,
          i.actorUserId,
          i.member ? 'contact_group.member_added' : 'contact_group.member_removed',
          'contact_group',
          i.groupId,
          { contactId: i.contactId },
        );
      return { member: i.member, changed };
    });
  }

  async createContact(i: {
    organizationId: string;
    actorUserId: string;
    id: string;
    phoneE164: string;
    name: string | null;
    email: string | null;
    groupNames: readonly { name: string; normalizedName: string }[];
  }): Promise<ContactRecord> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await authorizeTenantWrite(tx, i.organizationId, i.actorUserId, 'contact:create');
        const existing = await tx.contact.findUnique({
          where: {
            organizationId_phoneE164: {
              organizationId: i.organizationId,
              phoneE164: i.phoneE164,
            },
          },
        });
        const legacy = existing
          ? []
          : await tx.contact.findMany({
              where: {
                organizationId: i.organizationId,
                destination: i.phoneE164,
                phoneE164: null,
              },
              take: 2,
            });
        if (existing || legacy.length) throw new Error('contact_conflict');
        const groupIds: string[] = [];
        for (const g of i.groupNames) {
          const group = await tx.contactGroup.upsert({
            where: {
              organizationId_normalizedName: {
                organizationId: i.organizationId,
                normalizedName: g.normalizedName,
              },
            },
            create: {
              organizationId: i.organizationId,
              id: randomUUID(),
              name: g.name,
              normalizedName: g.normalizedName,
              createdById: i.actorUserId,
            },
            update: {},
          });
          groupIds.push(group.id);
        }
        await tx.contact.create({
          data: {
            organizationId: i.organizationId,
            id: i.id,
            destination: i.phoneE164,
            phoneE164: i.phoneE164,
            label: i.name ?? '',
            email: i.email,
            createdById: i.actorUserId,
          },
        });
        for (const groupId of groupIds) {
          await tx.contactGroupMember.create({
            data: { organizationId: i.organizationId, groupId, contactId: i.id },
          });
        }
        const row = await tx.contact.findUniqueOrThrow({
          where: { organizationId_id: { organizationId: i.organizationId, id: i.id } },
          include: { groupLinks: { include: { group: true } } },
        });
        await this.audit(tx, i.organizationId, i.actorUserId, 'contact.created', 'contact', i.id);
        return view(row as Row);
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002')
        throw new Error('contact_conflict', { cause: e });
      throw e;
    }
  }
  async listContacts(i: {
    organizationId: string;
    groupId?: string;
    search?: string;
    status?: 'active' | 'suppressed';
    consent?: 'recorded' | 'not_recorded';
    limit: number;
    cursor?: string;
  }): Promise<readonly ContactRecord[]> {
    const where: Record<string, unknown> = { organizationId: i.organizationId };
    if (i.groupId) {
      where.groupLinks = {
        some: { organizationId: i.organizationId, groupId: i.groupId },
      };
    }
    if (i.status === 'active') where.suppressedAt = null;
    if (i.status === 'suppressed') where.suppressedAt = { not: null };
    if (i.consent === 'recorded') where.voiceConsentAt = { not: null };
    if (i.consent === 'not_recorded') where.voiceConsentAt = null;
    const searchWhere = contactSearchWhere(i.search);
    if (searchWhere) where.OR = searchWhere;
    const rows = await this.prisma.contact.findMany({
      where: where as never,
      orderBy: { id: 'asc' },
      take: i.limit,
      ...(i.cursor
        ? {
            skip: 1,
            cursor: { organizationId_id: { organizationId: i.organizationId, id: i.cursor } },
          }
        : {}),
      include: { groupLinks: { include: { group: true } } },
    });
    return rows.map((r) => view(r as Row));
  }

  async deleteContact(i: {
    organizationId: string;
    actorUserId: string;
    contactId: string;
  }): Promise<'DELETED' | 'NOT_FOUND' | 'SUPPRESSED' | 'HAS_RECIPIENTS'> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await authorizeTenantWrite(tx, i.organizationId, i.actorUserId, 'contact:update');
        const contact = await tx.contact.findUnique({
          where: { organizationId_id: { organizationId: i.organizationId, id: i.contactId } },
          select: { id: true, suppressedAt: true },
        });
        if (!contact) return 'NOT_FOUND';
        if (contact.suppressedAt) return 'SUPPRESSED';

        const deleted = await tx.contact.deleteMany({
          where: { organizationId: i.organizationId, id: i.contactId, suppressedAt: null },
        });
        if (!deleted.count) return 'SUPPRESSED';
        await this.audit(
          tx,
          i.organizationId,
          i.actorUserId,
          'contact.deleted',
          'contact',
          i.contactId,
        );
        return 'DELETED';
      });
    } catch (error) {
      if (['P2003', 'P2014'].includes((error as { code?: string }).code ?? '')) {
        return 'HAS_RECIPIENTS';
      }
      throw error;
    }
  }

  async recordVoiceConsent(i: {
    organizationId: string; actorUserId: string; contactId: string; consentedAt: Date;
    source: string; purpose: 'voice_calling'; evidenceReference: string;
  }): Promise<ContactRecord | undefined> {
    return this.prisma.$transaction(async (tx) => {
      await authorizeTenantWrite(tx, i.organizationId, i.actorUserId, 'contact:update');
      const changed = await tx.contact.updateMany({
        where: { organizationId: i.organizationId, id: i.contactId, voiceConsentAt: null },
        data: { voiceConsentAt: i.consentedAt, voiceConsentSource: i.source,
          voiceConsentPurpose: i.purpose, voiceConsentEvidenceReference: i.evidenceReference,
          voiceConsentVerifiedById: i.actorUserId },
      });
      if (!changed.count) {
        const existing = await tx.contact.findUnique({
          where: { organizationId_id: { organizationId: i.organizationId, id: i.contactId } },
          include: { groupLinks: { include: { group: true } } },
        });
        if (!existing) return undefined;
        throw new ContactAlreadyConsentedError();
      }
      const row = await tx.contact.findUnique({
        where: { organizationId_id: { organizationId: i.organizationId, id: i.contactId } },
        include: { groupLinks: { include: { group: true } } },
      });
      await this.audit(tx, i.organizationId, i.actorUserId, 'contact.voice_consent_recorded', 'contact', i.contactId,
        { consentedAt: i.consentedAt.toISOString(), source: i.source, purpose: i.purpose, evidenceReference: i.evidenceReference });
      return row ? view(row as Row) : undefined;
    });
  }
  async updateContact(i: {
    organizationId: string;
    actorUserId: string;
    contactId: string;
    name?: string | null;
    email?: string | null;
    phoneE164?: string;
  }): Promise<ContactRecord | undefined> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await authorizeTenantWrite(tx, i.organizationId, i.actorUserId, 'contact:update');
        // Re-read evidence after concurrent writers release this row lock.
        const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM contacts
        WHERE organization_id=${i.organizationId}::uuid AND id=${i.contactId}::uuid FOR UPDATE`;
        if (!locked.length) return undefined;
        const current = await tx.contact.findUniqueOrThrow({
          where: { organizationId_id: { organizationId: i.organizationId, id: i.contactId } },
        });
        const phoneChanged =
          i.phoneE164 !== undefined &&
          (i.phoneE164 !== (current.phoneE164 ?? current.destination) ||
            i.phoneE164 !== current.destination);
        if (phoneChanged) {
          const referenced = await tx.campaignRecipient.findFirst({
            where: { organizationId: i.organizationId, contactId: i.contactId },
            select: { id: true },
          });
          if (
            current.voiceConsentAt !== null ||
            current.voiceConsentSource !== null ||
            current.voiceConsentPurpose !== null ||
            current.voiceConsentEvidenceReference !== null ||
            current.voiceConsentVerifiedById !== null ||
            current.suppressedAt !== null ||
            current.suppressionReason !== null ||
            referenced
          )
            throw new ContactPhoneRestrictedError();
          const duplicate = await tx.contact.findFirst({
            where: {
              organizationId: i.organizationId,
              id: { not: i.contactId },
              OR: [{ phoneE164: i.phoneE164 }, { destination: i.phoneE164 }],
            },
            select: { id: true },
          });
          if (duplicate) throw new ContactPhoneConflictError();
        }
        const result = await tx.contact.updateMany({
          where: { organizationId: i.organizationId, id: i.contactId },
          data: {
            ...(i.name !== undefined ? { label: i.name ?? '' } : {}),
            ...(i.email !== undefined ? { email: i.email } : {}),
            ...(phoneChanged ? { phoneE164: i.phoneE164, destination: i.phoneE164 } : {}),
          },
        });
        if (!result.count) return undefined;
        const row = await tx.contact.findUnique({
          where: { organizationId_id: { organizationId: i.organizationId, id: i.contactId } },
          include: { groupLinks: { include: { group: true } } },
        });
        await this.audit(
          tx,
          i.organizationId,
          i.actorUserId,
          'contact.updated',
          'contact',
          i.contactId,
          {
            fields: [
              ...Object.keys(i).filter((k) => k === 'name' || k === 'email'),
              ...(phoneChanged ? ['phone'] : []),
            ],
          },
        );
        return row ? view(row as Row) : undefined;
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw new ContactPhoneConflictError();
      if ((error as { code?: string }).code === 'P2034') throw new ContactUpdateConflictError();
      throw error;
    }
  }
  async suppressContact(i: {
    organizationId: string;
    actorUserId: string;
    contactId: string;
    reason: string;
  }): Promise<ContactRecord | undefined> {
    return this.prisma.$transaction(async (tx) => {
      await authorizeTenantWrite(tx, i.organizationId, i.actorUserId, 'contact:update');
      const result = await tx.contact.updateMany({
        where: { organizationId: i.organizationId, id: i.contactId, suppressedAt: null },
        data: { suppressedAt: new Date(), suppressionReason: i.reason },
      });
      const row = await tx.contact.findUnique({
        where: { organizationId_id: { organizationId: i.organizationId, id: i.contactId } },
        include: { groupLinks: { include: { group: true } } },
      });
      if (!row) return undefined;
      if (result.count)
        await this.audit(
          tx,
          i.organizationId,
          i.actorUserId,
          'contact.suppressed',
          'contact',
          i.contactId,
          { reason: i.reason },
        );
      return view(row as Row);
    });
  }
  async createImport(i: {
    organizationId: string;
    actorUserId: string;
    importId: string;
    mapping: Readonly<Record<string, string>>;
  }) {
    const row = await this.prisma.$transaction(async (tx) => {
      await authorizeTenantWrite(tx, i.organizationId, i.actorUserId, 'contact:import');
      const rec = await tx.contactImport.create({
        data: {
          organizationId: i.organizationId,
          id: i.importId,
          createdById: i.actorUserId,
          mapping: i.mapping,
        },
      });
      await this.audit(
        tx,
        i.organizationId,
        i.actorUserId,
        'contact_import.started',
        'contact_import',
        i.importId,
      );
      return rec;
    });
    return importView(row);
  }
  async getImportRecord(organizationId: string, importId: string) {
    const row = await this.prisma.contactImport.findUnique({
      where: { organizationId_id: { organizationId, id: importId } },
    });
    return row ? importView(row) : undefined;
  }
  async processImportBatch(i: ProcessImportBatchInput) {
    // SERIALIZABLE replay conflicts are rolled back. Retry the whole idempotent
    // transaction so the batch uniqueness check can return the committed report.
    const run = () => this.prisma.$transaction(
      async (tx) => {
        await authorizeTenantWrite(tx, i.organizationId, i.actorUserId, 'contact:import');
        const imp = await tx.contactImport.findUnique({
          where: { organizationId_id: { organizationId: i.organizationId, id: i.importId } },
          include: { batches: true },
        });
        if (!imp) throw new Error('import_not_found');
        const prior = imp.batches.find((b) => b.batchNumber === i.batchNumber);
        if (prior) {
          if (prior.payloadHash !== i.payloadHash) throw new Error('import_batch_conflict');
          return {
            rows: prior.report as never,
            summary: await this.summary(tx, i.organizationId, i.importId),
          };
        }
        if (imp.status !== 'OPEN' || imp.nextBatchNumber !== i.batchNumber)
          throw new Error('import_batch_sequence');
        const reports = [];
        let created = 0,
          updated = 0,
          unchanged = 0,
          rejected = 0,
          warnings = 0;
        for (const parsed of i.rows) {
          let outcome: 'CREATED' | 'UPDATED' | 'UNCHANGED' | 'REJECTED' = parsed.rejectionCode
            ? 'REJECTED'
            : 'UNCHANGED';
          let code = parsed.rejectionCode;
          if (!parsed.rejectionCode && parsed.phoneE164) {
            let old = await tx.contact.findUnique({
              where: {
                organizationId_phoneE164: {
                  organizationId: i.organizationId,
                  phoneE164: parsed.phoneE164,
                },
              },
              include: { groupLinks: true },
            });
            if (!old) {
              const legacy = await tx.contact.findMany({
                where: {
                  organizationId: i.organizationId,
                  destination: parsed.phoneE164,
                  phoneE164: null,
                },
                include: { groupLinks: true },
                take: 2,
              });
              if (legacy.length > 1) {
                outcome = 'REJECTED';
                code = 'ambiguous_existing_duplicate';
                rejected++;
                warnings += parsed.warningCodes.length;
                reports.push({
                  rowNumber: parsed.rowNumber,
                  outcome,
                  code,
                  warningCodes: parsed.warningCodes,
                });
                continue;
              }
              old = legacy[0] ?? null;
            }
            if (!old) {
              await tx.contact.create({
                data: {
                  organizationId: i.organizationId,
                  id: randomUUID(),
                  destination: parsed.phoneE164,
                  phoneE164: parsed.phoneE164,
                  label: parsed.name ?? '',
                  email: parsed.email ?? null,
                  createdById: i.actorUserId,
                  suppressedAt: parsed.applySuppression ? new Date() : null,
                  suppressionReason: parsed.applySuppression ? 'user_opt_out' : null,
                },
              });
              outcome = 'CREATED';
              created++;
            } else {
              let contactFieldsChanged = false;
              const data = {
                ...(old.phoneE164 === null ? { phoneE164: parsed.phoneE164 } : {}),
                ...(parsed.name !== undefined ? { label: parsed.name ?? '' } : {}),
                ...(parsed.email !== undefined ? { email: parsed.email } : {}),
                ...(parsed.applySuppression && !old.suppressedAt
                  ? { suppressedAt: new Date(), suppressionReason: 'user_opt_out' }
                  : {}),
              };
              const changed = Object.keys(data).length > 0;
              if (changed) {
                await tx.contact.update({
                  where: { organizationId_id: { organizationId: i.organizationId, id: old.id } },
                  data,
                });
                outcome = 'UPDATED';
                updated++;
                contactFieldsChanged = true;
              } else {
                outcome = 'UNCHANGED';
                unchanged++;
              }
              let groupMembershipAdded = false;
              for (const g of parsed.groups) {
                const group = await tx.contactGroup.upsert({
                  where: {
                    organizationId_normalizedName: {
                      organizationId: i.organizationId,
                      normalizedName: g.normalizedName,
                    },
                  },
                  create: {
                    organizationId: i.organizationId,
                    id: randomUUID(),
                    name: g.name,
                    normalizedName: g.normalizedName,
                    createdById: i.actorUserId,
                  },
                  update: {},
                });
                const link = await tx.contactGroupMember.findUnique({
                  where: {
                    organizationId_groupId_contactId: {
                      organizationId: i.organizationId,
                      groupId: group.id,
                      contactId: old.id,
                    },
                  },
                });
                if (!link) {
                  await tx.contactGroupMember.create({
                    data: {
                      organizationId: i.organizationId,
                      groupId: group.id,
                      contactId: old.id,
                    },
                  });
                  groupMembershipAdded = true;
                }
              }
              if (groupMembershipAdded && !contactFieldsChanged) {
                unchanged--;
                updated++;
                outcome = 'UPDATED';
              }
              // This row has already handled its group links.
              warnings += parsed.warningCodes.length;
              reports.push({
                rowNumber: parsed.rowNumber,
                outcome,
                ...(code ? { code } : {}),
                warningCodes: parsed.warningCodes,
              });
              continue;
            }
            for (const g of parsed.groups) {
              const group = await tx.contactGroup.upsert({
                where: {
                  organizationId_normalizedName: {
                    organizationId: i.organizationId,
                    normalizedName: g.normalizedName,
                  },
                },
                create: {
                  organizationId: i.organizationId,
                  id: randomUUID(),
                  name: g.name,
                  normalizedName: g.normalizedName,
                  createdById: i.actorUserId,
                },
                update: {},
              });
              const contactId = (
                await tx.contact.findUniqueOrThrow({
                  where: {
                    organizationId_phoneE164: {
                      organizationId: i.organizationId,
                      phoneE164: parsed.phoneE164,
                    },
                  },
                })
              ).id;
              await tx.contactGroupMember.upsert({
                where: {
                  organizationId_groupId_contactId: {
                    organizationId: i.organizationId,
                    groupId: group.id,
                    contactId,
                  },
                },
                create: { organizationId: i.organizationId, groupId: group.id, contactId },
                update: {},
              });
            }
          } else rejected++;
          warnings += parsed.warningCodes.length;
          reports.push({
            rowNumber: parsed.rowNumber,
            outcome,
            ...(code ? { code } : {}),
            warningCodes: parsed.warningCodes,
          });
        }
        await tx.contactImportBatch.create({
          data: {
            organizationId: i.organizationId,
            importId: i.importId,
            batchNumber: i.batchNumber,
            payloadHash: i.payloadHash,
            report: reports,
            rowCount: i.rows.length,
            createdCount: created,
            updatedCount: updated,
            unchangedCount: unchanged,
            rejectedCount: rejected,
            warningCount: warnings,
          },
        });
        await tx.contactImport.update({
          where: { organizationId_id: { organizationId: i.organizationId, id: i.importId } },
          data: {
            nextBatchNumber: { increment: 1 },
            rowsProcessed: { increment: i.rows.length },
            createdCount: { increment: created },
            updatedCount: { increment: updated },
            unchangedCount: { increment: unchanged },
            rejectedCount: { increment: rejected },
            warningCount: { increment: warnings },
          },
        });
        await this.audit(
          tx,
          i.organizationId,
          i.actorUserId,
          'contact_import.batch_processed',
          'contact_import',
          i.importId,
          { batchNumber: i.batchNumber, rows: i.rows.length, created, updated, rejected, warnings },
        );
        return { rows: reports, summary: await this.summary(tx, i.organizationId, i.importId) };
      },
      { isolationLevel: 'Serializable' },
    );
    let attempt = 0;
    while (attempt < IMPORT_BATCH_ATTEMPTS) {
      attempt++;
      try {
        return await run();
      } catch (error) {
        if ((error as { code?: string }).code !== 'P2034' || attempt === IMPORT_BATCH_ATTEMPTS)
          throw error;
      }
    }
    throw new Error('import_batch_retry_exhausted');
  }
  async completeImport(i: { organizationId: string; actorUserId: string; importId: string }) {
    return this.prisma.$transaction(async (tx) => {
      await authorizeTenantWrite(tx, i.organizationId, i.actorUserId, 'contact:import');
      const n = await tx.contactImport.updateMany({
        where: { organizationId: i.organizationId, id: i.importId, status: 'OPEN' },
        data: { status: 'COMPLETED', completedAt: new Date() },
      });
      if (!n.count) {
        const existing = await tx.contactImport.findUnique({
          where: { organizationId_id: { organizationId: i.organizationId, id: i.importId } },
        });
        return existing ? this.summary(tx, i.organizationId, i.importId) : undefined;
      }
      await this.audit(
        tx,
        i.organizationId,
        i.actorUserId,
        'contact_import.completed',
        'contact_import',
        i.importId,
      );
      return this.summary(tx, i.organizationId, i.importId);
    });
  }
  async getImportSummary(organizationId: string, importId: string) {
    if (!(await this.getImportRecord(organizationId, importId))) return undefined;
    return this.summary(this.prisma, organizationId, importId);
  }
  private async summary(
    client: Pick<Client, 'contactImport'>,
    organizationId: string,
    importId: string,
  ) {
    const r = await client.contactImport.findUnique({
      where: { organizationId_id: { organizationId, id: importId } },
      include: { batches: { orderBy: { batchNumber: 'asc' } } },
    });
    if (!r) throw new Error('contact_import_disappeared');
    return {
      importId: r.id,
      status: r.status,
      nextBatchNumber: r.nextBatchNumber,
      rowsProcessed: r.rowsProcessed,
      created: r.createdCount,
      updated: r.updatedCount,
      unchanged: r.unchangedCount,
      rejected: r.rejectedCount,
      warnings: r.warningCount,
      createdAt: r.createdAt.toISOString(),
      completedAt: r.completedAt?.toISOString() ?? null,
      batches: r.batches.map((b) => ({ batchNumber: b.batchNumber, rows: b.report as never })),
    };
  }
  async countContacts(i: {
    organizationId: string;
  }): Promise<{
    total: number;
    active: number;
    suppressed: number;
    consented: number;
  }> {
    const base = { organizationId: i.organizationId };
    const [total, suppressed, consented] = await Promise.all([
      this.prisma.contact.count({ where: base }),
      this.prisma.contact.count({ where: { ...base, suppressedAt: { not: null } } }),
      this.prisma.contact.count({ where: { ...base, voiceConsentAt: { not: null } } }),
    ]);
    return { total, active: total - suppressed, suppressed, consented };
  }

  async listEligibleForExecution(i: {
    organizationId: string;
    groupIds: readonly string[];
    limit: number;
  }) {
    const rows = await this.prisma.contact.findMany({
      where: {
        organizationId: i.organizationId,
        voiceConsentAt: { not: null },
        suppressedAt: null,
        groupLinks: {
          some: { organizationId: i.organizationId, groupId: { in: [...i.groupIds] } },
        },
      },
      select: { id: true, phoneE164: true, destination: true },
      orderBy: { id: 'asc' },
      take: i.limit,
    });
    return rows.map((row) => ({ id: row.id, phoneE164: row.phoneE164 ?? row.destination }));
  }

  private toRecord(
    row: {
      organizationId: string;
      id: string;
      phoneE164: string | null;
      destination: string | null;
      label: string;
      email: string | null;
      voiceConsentAt: Date | null;
      suppressedAt: Date | null;
      suppressionReason: string | null;
      createdAt: Date;
      updatedAt: Date;
      groupLinks: ReadonlyArray<{
        group: { id: string; organizationId: string; name: string; normalizedName: string; createdAt: Date };
      }>;
    },
  ): ContactRecord {
    return {
      organizationId: row.organizationId,
      id: row.id,
      phoneE164: row.phoneE164 ?? row.destination ?? '',
      name: row.label || null,
      email: row.email,
      voiceConsentAt: row.voiceConsentAt,
      suppressedAt: row.suppressedAt,
      suppressionReason: row.suppressionReason,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      groups: row.groupLinks.map((gl) => ({
        organizationId: gl.group.organizationId,
        id: gl.group.id,
        name: gl.group.name,
        normalizedName: gl.group.normalizedName,
        createdAt: gl.group.createdAt,
      })),
    };
  }

  async listEligibleForCampaign(i: {
    organizationId: string;
    groupIds: readonly string[];
  }): Promise<readonly ContactRecord[]> {
    const rows = await this.prisma.contact.findMany({
      where: {
        organizationId: i.organizationId,
        voiceConsentAt: { not: null },
        suppressedAt: null,
        groupLinks: {
          some: { organizationId: i.organizationId, groupId: { in: [...i.groupIds] } },
        },
      },
      include: {
        groupLinks: {
          include: { group: { select: { organizationId: true, id: true, name: true, normalizedName: true, createdAt: true } } },
        },
      },
      orderBy: { id: 'asc' },
    });
    return rows.map((row) => this.toRecord(row));
  }

  countEligibleForGroups(i: { organizationId: string; groupIds: readonly string[] }): Promise<number> {
    return this.prisma.contact.count({
      where: {
        organizationId: i.organizationId,
        voiceConsentAt: { not: null },
        suppressedAt: null,
        groupLinks: {
          some: { organizationId: i.organizationId, groupId: { in: [...i.groupIds] } },
        },
      },
    });
  }
}
