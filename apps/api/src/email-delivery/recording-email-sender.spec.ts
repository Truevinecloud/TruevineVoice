import { describe, expect, it } from 'vitest';

import { maskRecipient, RecordingEmailSender } from './recording-email-sender.js';
import type { EmailProviderResolverService } from './email-provider-resolver.service.js';
import type {
  EmailDeliveryLogInput,
  EmailProviderStore,
} from './email-providers.store.js';

function storeWith(settings: Readonly<Record<string, boolean>>, logs: EmailDeliveryLogInput[]): EmailProviderStore {
  return {
    listTemplateSettings: async () => settings,
    insertDeliveryLog: async (input: EmailDeliveryLogInput) => {
      logs.push(input);
    },
  } as unknown as EmailProviderStore;
}

function resolverWith(send: () => Promise<{ delivered: boolean; transport: string }>): EmailProviderResolverService {
  return {
    runtimeEnvironment: () => 'TEST',
    resolve: async () => ({
      sender: { send },
      label: 'Test Provider (CUSTOM_SMTP)',
      providerKey: 'CUSTOM_SMTP',
      transportLabel: 'SMTP',
      providerConfigurationId: 'cfg-1',
      environment: 'TEST',
    }),
  } as unknown as EmailProviderResolverService;
}

describe('maskRecipient', () => {
  it('keeps only the first local-part character and the domain', () => {
    expect(maskRecipient('jane.doe@example.com')).toBe('j***@example.com');
    expect(maskRecipient('a@b.co')).toBe('a***@b.co');
    expect(maskRecipient('not-an-email')).toBe('***');
  });
});

describe('RecordingEmailSender', () => {
  it('does not call the delegate for a disabled template and logs NOT_SENT', async () => {
    const logs: EmailDeliveryLogInput[] = [];
    let called = false;
    const sender = new RecordingEmailSender(
      resolverWith(async () => {
        called = true;
        return { delivered: true, transport: 'smtp' };
      }),
      storeWith({ 'password-reset': false }, logs),
    );

    const receipt = await sender.send({
      template: 'password-reset',
      to: 'user@example.com',
      subject: 'Reset',
      body: 'link',
    });

    expect(called).toBe(false);
    expect(receipt.delivered).toBe(false);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ status: 'NOT_SENT', failureReason: 'TEMPLATE_DISABLED', workflow: 'password-reset' });
    expect(JSON.stringify(logs[0])).not.toContain('user@example.com');
  });

  it('logs provider acceptance as ACCEPTED with a masked recipient, never a body', async () => {
    const logs: EmailDeliveryLogInput[] = [];
    const sender = new RecordingEmailSender(
      resolverWith(async () => ({ delivered: true, transport: 'smtp', providerMessageRef: 'msg-42' }) as never),
      storeWith({}, logs),
    );

    const receipt = await sender.send({
      template: 'email-verification',
      to: 'jane@example.com',
      subject: 'Verify',
      body: 'secret-link-body',
    });

    expect(receipt.delivered).toBe(true);
    expect(logs[0]).toMatchObject({
      status: 'ACCEPTED',
      recipientMasked: 'j***@example.com',
      providerMessageRef: 'msg-42',
      retryCount: 0,
    });
    expect(JSON.stringify(logs[0])).not.toContain('secret-link-body');
    expect(JSON.stringify(logs[0])).not.toContain('jane@example.com');
  });

  it('logs FAILED with a sanitized code and rethrows', async () => {
    const logs: EmailDeliveryLogInput[] = [];
    const sender = new RecordingEmailSender(
      resolverWith(async () => {
        throw new Error('provider said status 503 with internal detail');
      }),
      storeWith({}, logs),
    );

    await expect(
      sender.send({ template: 'email-verification', to: 'jane@example.com', subject: 'Verify', body: 'x' }),
    ).rejects.toThrow();

    expect(logs[0]?.status).toBe('FAILED');
    expect(JSON.stringify(logs[0])).not.toContain('internal detail');
  });
});
