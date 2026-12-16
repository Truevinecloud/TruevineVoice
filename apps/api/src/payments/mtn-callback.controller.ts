import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Optional,
  Post,
  Put,
  UnauthorizedException,
} from '@nestjs/common';
import { MtnCallbackProcessor } from './mtn-callback-processor.js';
import {
  DisabledMtnCallbackAuthenticator,
  MTN_CALLBACK_AUTHENTICATOR,
  type MtnCallbackAuthenticator,
} from './mtn-callback-auth.js';

/**
 * MTN callback ingress.
 *
 * The callback body is only a verification prompt. Before the processor can
 * look up an intent or contact MTN, this route requires an authenticator
 * supplied by the verified provider deployment contract. The default is
 * disabled because this repository does not have that contract yet.
 */
@Controller('payments/mtn')
export class MtnCallbackController {
  private readonly authenticator: MtnCallbackAuthenticator;

  constructor(
    @Inject(MtnCallbackProcessor) private readonly processor: MtnCallbackProcessor,
    @Optional()
    @Inject(MTN_CALLBACK_AUTHENTICATOR)
    authenticator?: MtnCallbackAuthenticator,
  ) {
    this.authenticator = authenticator ?? new DisabledMtnCallbackAuthenticator();
  }

  @Post('callback')
  @HttpCode(HttpStatus.OK)
  async handlePostCallback(
    @Body() body: unknown,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    return this.processCallback(body, headers);
  }

  @Put('callback')
  @HttpCode(HttpStatus.OK)
  async handlePutCallback(
    @Body() body: unknown,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    return this.processCallback(body, headers);
  }

  private async processCallback(
    body: unknown,
    headers: Record<string, string | string[] | undefined>,
  ) {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      throw new UnauthorizedException({
        error: { code: 'callback_untrusted', message: 'Callback authentication failed.' },
      });
    }
    const organizationId = await this.authenticator.authenticate(headers, body);
    if (!organizationId) {
      throw new UnauthorizedException({
        error: {
          code: 'callback_authentication_unavailable',
          message: 'MTN callback authentication is not configured.',
        },
      });
    }

    return this.processor.processCallback(organizationId, body);
  }
}
