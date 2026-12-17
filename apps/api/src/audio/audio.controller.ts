import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { invalidAudio } from '@truevine/auth';

import { CsrfGuard } from '../auth/csrf.guard.js';
import { OrganizationGuard } from '../auth/organization.guard.js';
import {
  CurrentOrganization,
  CurrentPrincipal,
  RequireAcceptedTerms,
  RequireOrganizationPermission,
} from '../auth/permission.decorators.js';
import { SessionGuard } from '../auth/session.guard.js';
import { AudioService } from './audio.service.js';

const Protected = [SessionGuard, OrganizationGuard, CsrfGuard];

@Controller('organizations/:organizationId/audio-assets')
export class AudioController {
  constructor(@Inject(AudioService) private readonly audio: AudioService) {}

  @Get()
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('audio:read')
  list(@CurrentOrganization() org: { organizationId: string }) {
    return this.audio.list(org.organizationId);
  }

  @Get('voices')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('audio:read')
  voices() {
    return this.audio.voices();
  }

  @Get('quota')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('audio:read')
  quota(@CurrentOrganization() org: { organizationId: string }) {
    return this.audio.quota(org.organizationId);
  }

  @Post('recordings')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('audio:create')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  recording(
    @CurrentOrganization() org: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @UploadedFile() file: { originalname: string; mimetype: string; buffer: Buffer } | undefined,
    @Body('name') name: unknown,
    @Body('description') description: unknown,
  ) {
    if (!file) throw invalidAudio('Choose an audio recording to upload.');
    return this.audio.record({
      organizationId: org.organizationId,
      actorUserId: principal.userId,
      idempotencyKey,
      name: name ?? file.originalname,
      description,
      declaredMimeType: file.mimetype,
      bytes: file.buffer,
    });
  }

  @Post('tts')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('audio:create')
  synthesize(
    @CurrentOrganization() org: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() body: { readonly name?: unknown; readonly text?: unknown; readonly voice?: unknown },
  ) {
    return this.audio.synthesize({
      organizationId: org.organizationId,
      actorUserId: principal.userId,
      idempotencyKey,
      name: body.name,
      text: body.text,
      voice: body.voice,
    });
  }

  @Get(':assetId/content')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('audio:read')
  async content(
    @CurrentOrganization() org: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Param('assetId') assetId: string,
    @Req() request: Pick<Request, 'range' | 'headers'>,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.audio.playbackContent(org.organizationId, principal.userId, assetId);
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Accept-Ranges', 'bytes');
    const size = result.body.byteLength;
    const range = request.headers['if-range'] ? undefined : request.range(size);
    if (range === -1) {
      response.setHeader('Content-Range', `bytes */${size}`);
      response.status(416).end();
      return;
    }
    response.setHeader('Content-Type', result.contentType);
    if (Array.isArray(range) && range.type === 'bytes' && range.length === 1) {
      const { start, end } = range[0]!;
      response.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
      response.status(206).send(Buffer.from(result.body.subarray(start, end + 1)));
      return;
    }
    response.send(Buffer.from(result.body));
  }
  @Post(':assetId/playback-link')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('audio:read')
  playback(
    @CurrentOrganization() org: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Param('assetId') assetId: string,
  ) {
    return this.audio.playbackLink(org.organizationId, principal.userId, assetId);
  }

  @Patch(':assetId')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('audio:update')
  update(
    @CurrentOrganization() org: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Param('assetId') assetId: string,
    @Body() body: { readonly name?: string; readonly description?: string | null },
  ) {
    return this.audio.updateAsset(
      org.organizationId,
      principal.userId,
      assetId,
      body.name,
      body.description ?? null,
    );
  }

  @Delete(':assetId')
  @UseGuards(...Protected)
  @RequireAcceptedTerms()
  @RequireOrganizationPermission('audio:delete')
  async remove(
    @CurrentOrganization() org: { organizationId: string },
    @CurrentPrincipal() principal: { userId: string },
    @Param('assetId') assetId: string,
  ) {
    return this.audio.deleteAsset(org.organizationId, principal.userId, assetId);
  }
}
