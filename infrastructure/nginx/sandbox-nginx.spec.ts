import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string): string => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
const customer = read('sandbox.voice.truevinecloud.online.conf');
const admin = read('sandbox-admin.voice.truevinecloud.online.conf');
const directives = (text: string): string =>
  text
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n');

describe('isolated sandbox Nginx contract', () => {
  it('uses separate exact hosts and loopback-only upstreams', () => {
    const customerDirectives = directives(customer);
    const adminDirectives = directives(admin);
    expect(customerDirectives).toContain('server_name sandbox.voice.truevinecloud.online;');
    expect(adminDirectives).toContain('server_name sandbox-admin.voice.truevinecloud.online;');
    expect(customerDirectives).not.toContain('server_name voice.truevinecloud.online;');
    expect(adminDirectives).not.toContain('server_name admin.voice.truevinecloud.online;');
    const upstreams = [
      ...`${customerDirectives}\n${adminDirectives}`.matchAll(/proxy_pass\s+https?:\/\/([^\s;]+)/g),
    ].map((match) => match[1]);
    expect(upstreams.length).toBeGreaterThan(0);
    for (const upstream of upstreams) {
      expect(upstream).toMatch(/^127\.0\.0\.1:(3010|3011|3012)(?:\/\S*)?$/);
    }
  });

  it('routes the MTN callback directly to the sandbox API', () => {
    const text = directives(customer);
    expect(text).toMatch(
      /location\s*=\s*\/api\/payments\/mtn\/callback[\s\S]*?proxy_pass\s+http:\/\/127\.0\.0\.1:3011\/payments\/mtn\/callback\s*;/,
    );
    expect(text).toMatch(
      /location\s*=\s*\/health[\s\S]*?proxy_pass\s+http:\/\/127\.0\.0\.1:3011\/health\s*;/,
    );
  });

  it('retains the restricted admin boundary', () => {
    const text = directives(admin);
    expect(text).toContain('allow 102.209.111.186/32;');
    expect(text).toContain('allow 197.239.8.240/32;');
    expect(text).toContain('deny all;');
    expect(text).toContain('zone=sandbox_admin_auth');
    expect(text).not.toMatch(/real_ip_header|set_real_ip_from/);
  });

  it('contains no production path, certificate or application port', () => {
    expect(`${customer}\n${admin}`).not.toContain('/var/www/TruevineVoice');
    expect(`${customer}\n${admin}`).not.toMatch(/(?:^|:)300[012]\b/);
    expect(`${customer}\n${admin}`).not.toContain('/live/truevinecloud-web/');
  });
});
