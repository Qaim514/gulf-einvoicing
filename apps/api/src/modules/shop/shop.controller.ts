import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { pairInput, shopDeviceInput, shopSalesInput } from '@gulf/contracts';
import type { z } from 'zod';
import { CurrentSession, PeopleOnly, Public, Roles, type Session } from '../../common/session.js';
import { Zod } from '../../common/zod.js';
import { ShopDevicesService } from './shop-devices.service.js';
import { ShopSalesService } from './shop-sales.service.js';

const tokenOf = (header?: string): string | undefined => /^Bearer (gd_[\w-]{32})$/.exec(header ?? '')?.[1];

@Controller()
export class ShopController {
  constructor(
    private readonly devices: ShopDevicesService,
    private readonly sales: ShopSalesService,
  ) {}

  @PeopleOnly()
  @Roles('owner')
  @Get('shop-devices')
  list(@CurrentSession() session: Session) {
    return this.devices.list(session);
  }
  @PeopleOnly()
  @Roles('owner')
  @Post('shop-devices')
  add(
    @CurrentSession() session: Session,
    @Body(new Zod(shopDeviceInput)) input: z.output<typeof shopDeviceInput>,
  ) {
    return this.devices.add(session, input);
  }
  @PeopleOnly()
  @Roles('owner')
  @HttpCode(200)
  @Post('shop-devices/:id/stop')
  stop(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.devices.stop(session, id);
  }

  /* A shop computer has no person who is logged in. It proves itself with its own code or token. */

  @Public()
  @HttpCode(200)
  @Post('shop/pair')
  pair(@Body(new Zod(pairInput)) input: z.output<typeof pairInput>) {
    return this.devices.pair(input);
  }
  @Public()
  @HttpCode(200)
  @Post('shop/sales')
  async take(
    @Headers('authorization') authorization: string | undefined,
    @Body(new Zod(shopSalesInput)) input: z.output<typeof shopSalesInput>,
  ) {
    return this.sales.take(await this.devices.find(tokenOf(authorization)), input.files);
  }
}
