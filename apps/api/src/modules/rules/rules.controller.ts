import { replayInput } from '@gulf/contracts';
import { allRules, localDateTime } from '@gulf/core';
import { officialRuleSets, officialRulesFor } from '@gulf/validators';
import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import type { z } from 'zod';
import { BranchPeople, CurrentSession, type Session } from '../../common/session.js';
import { Zod } from '../../common/zod.js';
import { ChecksService } from '../invoices/checks.service.js';
import { ReplaysService } from './replays.service.js';

@Controller()
export class RulesController {
  constructor(
    private readonly checks: ChecksService,
    private readonly replays: ReplaysService,
  ) {}

  /** Every version that this app knows, old and new, with its dates. */
  @BranchPeople()
  @Get('rules')
  list(@CurrentSession() { country }: Session) {
    const today = localDateTime(country, new Date()).date;
    const current = officialRulesFor(country, today);
    return {
      official: officialRuleSets
        .filter((set) => set.country === country)
        .map(({ name, version, validFrom, validTo, ...set }) => ({
          name,
          version,
          validFrom,
          validTo: validTo ?? null,
          isCurrent: version === current?.version,
          isInstalled: this.checks.validator.isReady({ name, version, validFrom, ...set }),
        })),
      own: allRules
        .filter((rule) => rule.country === country || rule.country === 'both')
        .map(({ check: _, ...rule }) => rule),
    };
  }

  @Get('replays')
  listReplays(@CurrentSession() session: Session) {
    return this.replays.list(session);
  }

  @Get('replays/:id')
  getReplay(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.replays.get(session, id);
  }

  @Post('replays')
  start(@CurrentSession() session: Session, @Body(new Zod(replayInput)) input: z.output<typeof replayInput>) {
    return this.replays.start(session, input);
  }
}
