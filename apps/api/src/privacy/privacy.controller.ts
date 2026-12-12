import { Body, Controller, Get, HttpCode, Post, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { type EraseBiometricsInput, eraseBiometricsSchema } from '@hris/shared';
import { Audit, SkipAudit } from '../audit/audit.decorators.js';
import type { AuthUser, ClientInfo } from '../auth/auth.types.js';
import { Client, CurrentUser } from '../auth/decorators.js';
import { PrivacyService } from './privacy.service.js';

const MINUTE = 60_000;

@ApiTags('Privasi')
@ApiBearerAuth()
@Controller('me')
export class PrivacyController {
  constructor(private readonly privacy: PrivacyService) {}

  @Get('data-export')
  @Throttle({ default: { limit: 5, ttl: 60 * MINUTE } })
  @Audit({ action: 'privacy.data_export', entity: 'privacy' })
  @ApiOperation({ summary: 'Unduh salinan data pribadi saya (JSON, hak akses UU PDP)' })
  async dataExport(@CurrentUser() user: AuthUser) {
    const data = await this.privacy.exportPersonalData(user);
    const date = data.generatedAt.slice(0, 10);
    return new StreamableFile(Buffer.from(JSON.stringify(data, null, 2)), {
      type: 'application/json; charset=utf-8',
      disposition: `attachment; filename="data-pribadi-${date}.json"`,
    });
  }

  @Post('privacy/erase-biometrics')
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 15 * MINUTE } })
  // Dicatat sendiri oleh service beserta jumlah data yang dihapus.
  @SkipAudit()
  @ApiOperation({ summary: 'Hapus data biometrik (wajah & foto absen) milik saya' })
  eraseBiometrics(
    @CurrentUser() user: AuthUser,
    @Body({ schema: eraseBiometricsSchema }) body: EraseBiometricsInput,
    @Client() client: ClientInfo,
  ) {
    return this.privacy.eraseBiometrics(user, body.currentPassword, client);
  }
}
