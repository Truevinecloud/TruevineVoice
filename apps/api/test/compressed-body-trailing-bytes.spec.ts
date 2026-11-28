import { gzipSync } from 'node:zlib';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

/**
 * Regression for GHSA-27r3-jxmh-p828 (CVE-2026-111181).
 *
 * A compressed body followed by trailing bytes used to decode successfully,
 * respond, and then re-throw a decoder error as an uncaught exception after
 * the response. The patched parser rejects the malformed body with HTTP 400.
 * The test observes that asynchronous window explicitly and then makes
 * another request to prove the process remains available.
 */
describe('compressed request body with trailing bytes', () => {
  it('rejects the body without an uncaught exception and remains available', async () => {
    const app = express();
    app.use(express.json());
    app.post('/echo', (req, res) => {
      res.json({ received: req.body });
    });

    const uncaught: unknown[] = [];
    const onUncaught = (error: unknown) => {
      uncaught.push(error);
    };
    process.on('uncaughtException', onUncaught);

    try {
      const compressedWithTrailingBytes = Buffer.concat([
        gzipSync(Buffer.from(JSON.stringify({ hello: 'world' }))),
        Buffer.from('trailing-bytes'),
      ]);

      await request(app)
        .post('/echo')
        .set('Content-Type', 'application/json')
        .set('Content-Encoding', 'gzip')
        .send(compressedWithTrailingBytes)
        .expect(400);

      // The decoder error in the vulnerable version is emitted after the
      // response has been sent, so give it a chance to surface before
      // asserting that nothing was raised.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(uncaught).toEqual([]);

      const second = await request(app)
        .post('/echo')
        .send({ again: true })
        .expect(200);
      expect(second.body).toEqual({ received: { again: true } });
      expect(uncaught).toEqual([]);
    } finally {
      process.off('uncaughtException', onUncaught);
    }
  });
});
