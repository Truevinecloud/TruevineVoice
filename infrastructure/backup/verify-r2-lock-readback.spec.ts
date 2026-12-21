import { describe, expect, it } from 'vitest';

import {
  APPROVED_LOCK_RULES,
  validateLockReadback,
} from './verify-r2-lock-readback.mjs';

describe('R2 lock readback verifier', () => {
  it('accepts exactly the approved two-day rules', () => {
    expect(() => validateLockReadback({ rules: APPROVED_LOCK_RULES })).not.toThrow();
  });

  it('rejects a missing, disabled, shortened or extra rule', () => {
    for (const rules of [
      [],
      [{ ...APPROVED_LOCK_RULES[0], enabled: false }, APPROVED_LOCK_RULES[1]],
      [
        APPROVED_LOCK_RULES[0],
        {
          ...APPROVED_LOCK_RULES[1],
          condition: { type: 'Age', maxAgeSeconds: 86400 },
        },
      ],
      [...APPROVED_LOCK_RULES, { id: 'unexpected', enabled: true }],
    ]) {
      expect(() => validateLockReadback({ rules })).toThrow();
    }
  });
});
