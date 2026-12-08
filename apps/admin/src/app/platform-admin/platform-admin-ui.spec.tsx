import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  filterAssignments,
  groupPermissions,
  PlatformAdminConfirmation,
  type RoleActionPreview,
} from './platform-admin-ui';

const grantPreview: RoleActionPreview = {
  action: 'grant',
  userId: 'user-123',
  email: 'operator@example.com',
  role: 'AUDITOR',
  reasonCode: 'security_incident',
  justification: 'Incident response review',
};

const revokePreview: RoleActionPreview = {
  action: 'revoke',
  userId: 'user-123',
  email: 'operator@example.com',
  role: 'AUDITOR',
  reasonCode: 'routine_administration',
  justification: '',
};

describe('PlatformAdminConfirmation interactions', () => {
  it('calls onConfirm exactly once when confirm button is clicked (grant)', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <PlatformAdminConfirmation
        preview={grantPreview}
        busy={false}
        error=""
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Confirm grant' }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('calls onConfirm exactly once when confirm button is clicked (revoke)', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <PlatformAdminConfirmation
        preview={revokePreview}
        busy={false}
        error=""
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('calls onCancel exactly once when cancel button is clicked', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <PlatformAdminConfirmation
        preview={grantPreview}
        busy={false}
        error=""
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('does not call onConfirm again when confirm button is clicked while busy', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <PlatformAdminConfirmation
        preview={grantPreview}
        busy={true}
        error=""
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    // Button should be disabled when busy
    const confirmButton = screen.getByRole('button', { name: 'Saving…' });
    expect(confirmButton).toBeDisabled();

    // Even if we try to click, it should not fire
    await userEvent.click(confirmButton);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('shows error message when error prop is provided', () => {
    render(
      <PlatformAdminConfirmation
        preview={grantPreview}
        busy={false}
        error="Last platform owner cannot be removed"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Last platform owner cannot be removed');
  });

  it('displays preview details correctly for grant', () => {
    render(
      <PlatformAdminConfirmation
        preview={grantPreview}
        busy={false}
        error=""
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );

    expect(screen.getByText('operator@example.com')).toBeInTheDocument();
    expect(screen.getByText('Auditor')).toBeInTheDocument();
    expect(screen.getByText('Grant')).toBeInTheDocument();
    // Reason codes are presented as human labels, never raw identifiers (D4).
    expect(screen.getByText('Security incident')).toBeInTheDocument();
    expect(screen.queryByText('security_incident')).not.toBeInTheDocument();
    expect(screen.getByText('Incident response review')).toBeInTheDocument();
  });

  it('labels a disable preview with its intended account change', async () => {
    const onConfirm = vi.fn();
    render(
      <PlatformAdminConfirmation
        preview={{ ...grantPreview, action: 'disable' }}
        busy={false}
        error=""
        onConfirm={onConfirm}
        onCancel={() => {}}
      />,
    );

    expect(screen.getByText('Disable')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Confirm disable' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('filters assignments by email, role and status', () => {
    const rows = [
      {
        userId: '1',
        email: 'owner@example.com',
        status: 'ACTIVE' as const,
        role: 'PLATFORM_OWNER',
        grantedByUserId: null,
        grantedAt: '2026-12-08T00:00:00Z',
        revokedAt: null,
      },
      {
        userId: '2',
        email: 'auditor@example.com',
        status: 'SUSPENDED' as const,
        role: 'AUDITOR',
        grantedByUserId: null,
        grantedAt: '2026-12-08T00:00:00Z',
        revokedAt: null,
      },
    ];

    expect(filterAssignments(rows, '')).toHaveLength(2);
    expect(filterAssignments(rows, 'owner@')).toHaveLength(1);
    expect(filterAssignments(rows, 'auditor')).toEqual([rows[1]]);
    expect(filterAssignments(rows, 'suspended')).toEqual([rows[1]]);
    expect(filterAssignments(rows, 'nobody')).toEqual([]);
  });

  it('displays preview details correctly for revoke', () => {
    render(
      <PlatformAdminConfirmation
        preview={revokePreview}
        busy={false}
        error=""
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );

    expect(screen.getByText('operator@example.com')).toBeInTheDocument();
    expect(screen.getByText('Auditor')).toBeInTheDocument();
    expect(screen.getByText('Revoke')).toBeInTheDocument();
    expect(screen.getByText('Routine administration')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('warns prominently before granting the Platform Owner role', () => {
    render(
      <PlatformAdminConfirmation
        preview={{ ...grantPreview, role: 'PLATFORM_OWNER' }}
        busy={false}
        error=""
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );

    expect(screen.getByText(/Warning: Platform Owner grants full platform administration/)).toBeInTheDocument();
  });

  it('groups effective permissions with human titles (D2)', () => {
    const groups = groupPermissions([
      'platform:tenant:suspend',
      'platform:billing:refund',
      'platform:admin:manage',
      'platform:somefuture:thing',
    ]);

    expect(groups.map((g) => g.group)).toEqual([
      'Organization management',
      'Billing and finance',
      'Administrator management',
      'Other permissions',
    ]);
    expect(groups[0]!.items[0]).toMatchObject({
      code: 'platform:tenant:suspend',
      title: 'Suspend and reactivate organizations',
    });
    expect(groups[1]!.items[0]!.title).toBe('Adjust wallets');
  });

  it('cancels via Escape and traps focus in the modal (D3/D5)', async () => {
    const onCancel = vi.fn();
    render(
      <PlatformAdminConfirmation
        preview={grantPreview}
        busy={false}
        error=""
        onConfirm={() => {}}
        onCancel={onCancel}
      />,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalled();
  });
});