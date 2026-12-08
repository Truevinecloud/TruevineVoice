import { BadRequestException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';

import { CsrfGuard } from '../auth/csrf.guard.js';
import { OrganizationGuard } from '../auth/organization.guard.js';
import {
  ACCEPTED_TERMS,
  ORGANIZATION_PERMISSION,
} from '../auth/permission.decorators.js';
import { SessionGuard } from '../auth/session.guard.js';
import { OrganizationsController } from './organizations.controller.js';

const CONTEXT = { organizationId: 'org-1' };
const PRINCIPAL = { userId: 'user-1' };

function makeController() {
  const updateSpendingCap = vi.fn(async () => ({
    organizationId: 'org-1',
    spendingCapMinor: '1000',
    currency: 'UGX',
  }));
  const controller = new OrganizationsController({ updateSpendingCap } as never);
  return { controller, updateSpendingCap };
}

function guardsOf(target: object): readonly unknown[] {
  return (Reflect.getMetadata(GUARDS_METADATA, target) ?? []) as readonly unknown[];
}

describe('OrganizationsController spending cap route', () => {
  it('requires billing:update behind session, organization and CSRF guards', () => {
    const handler = OrganizationsController.prototype.updateSpendingCap;
    expect(Reflect.getMetadata(ORGANIZATION_PERMISSION, handler)).toBe('billing:update');
    expect(Reflect.getMetadata(ACCEPTED_TERMS, handler)).toBe(true);
    const guards = guardsOf(handler);
    expect(guards).toContain(SessionGuard);
    expect(guards).toContain(OrganizationGuard);
    expect(guards).toContain(CsrfGuard);
  });

  it('parses the cap as exact bigint minor units and delegates scoped to the path org', async () => {
    const { controller, updateSpendingCap } = makeController();

    const result = await controller.updateSpendingCap(CONTEXT, PRINCIPAL, {
      spendingCapMinor: '9223372036854775807',
    });

    expect(result).toEqual({ organizationId: 'org-1', spendingCapMinor: '1000', currency: 'UGX' });
    expect(updateSpendingCap).toHaveBeenCalledWith(
      'org-1',
      'user-1',
      9223372036854775807n,
      undefined,
    );
  });

  it.each([
    ['negative', '-1'],
    ['decimal', '1.5'],
    ['exponent notation', '1e3'],
    ['non-numeric', 'abc'],
    ['empty', ''],
    ['leading whitespace', ' 100'],
    ['leading zeros', '0100'],
    ['above the bigint maximum', '9223372036854775808'],
    ['a JSON number', 100],
    ['null', null],
    ['missing', undefined],
  ])('rejects a %s cap without calling the service', async (_label, value) => {
    const { controller, updateSpendingCap } = makeController();

    let caught: unknown;
    try {
      await controller.updateSpendingCap(CONTEXT, PRINCIPAL, { spendingCapMinor: value });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as BadRequestException).getResponse()).toMatchObject({
      error: { code: 'invalid_spending_cap' },
    });
    expect(updateSpendingCap).not.toHaveBeenCalled();
  });
});
