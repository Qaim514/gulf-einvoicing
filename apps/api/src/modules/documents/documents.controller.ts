import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { BranchPeople, CurrentSession, type Session } from '../../common/session.js';
import { TrackerService } from '../submissions/tracker.service.js';
import { DocumentsService } from './documents.service.js';

@Controller()
export class DocumentsController {
  constructor(
    private readonly documents: DocumentsService,
    private readonly tracker: TrackerService,
  ) {}

  private file(
    { name, content }: { name: string; content: Buffer },
    type: string,
    inline = false,
  ): StreamableFile {
    const safe = name.replace(/[^\w.-]/g, '_');
    return new StreamableFile(content, {
      type,
      disposition: `${inline ? 'inline' : 'attachment'}; filename="${safe}"`,
    });
  }

  @BranchPeople()
  @Get('documents/:id/xml')
  async xml(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.file(await this.documents.xml(session, id), 'application/xml');
  }

  @BranchPeople()
  @Get('documents/:id/cleared-xml')
  async clearedXml(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.file(await this.documents.clearedXml(session, id), 'application/xml');
  }

  @BranchPeople()
  @Get('documents/:id/pdf')
  async pdf(
    @CurrentSession() session: Session,
    @Param('id', ParseUUIDPipe) id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('cache-control', 'no-store');
    return this.file(await this.documents.pdf(session, id), 'application/pdf', true);
  }

  @BranchPeople()
  @HttpCode(200)
  @Post('documents/:id/retry')
  retry(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.tracker.retryNow(session, id);
  }

  @Get('units/:id/chain')
  chain(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.documents.checkChain(session, id);
  }
}
