import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';

@Controller('payments')
export class PaymentsController {
  @Get()
  list(): string[] {
    return [];
  }

  @Get(':id')
  one(@Param('id') id: string): string {
    return id;
  }

  @Post(':id/capture')
  capture(@Param('id') id: string, @Body() body: unknown): string {
    return id;
  }

  @Delete(':id')
  remove(@Param('id') id: string): void {}
}
