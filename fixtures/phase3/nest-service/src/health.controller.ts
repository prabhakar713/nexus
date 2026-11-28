import { Controller, Get } from '@nestjs/common';

@Controller()
export class HealthController {
  @Get('health')
  live(): { status: string } {
    return { status: 'up' };
  }

  @Get('ready')
  ready(): { status: string } {
    return { status: 'ready' };
  }
}
