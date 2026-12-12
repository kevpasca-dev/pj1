import { Injectable, Logger, Module, type OnApplicationBootstrap } from '@nestjs/common';
import { syncPermissionsAndSystemRoles } from '@hris/database';
import { PrismaService } from '../prisma/prisma.service.js';
import { RolesController } from './roles.controller.js';
import { RolesService } from './roles.service.js';

/**
 * Saat API start: pastikan izin baru (dari @hris/shared) & peran sistem ada di DB.
 * Izin peran sistem yang sudah diubah admin tidak ditimpa (kecuali Super Admin = semua izin).
 */
@Injectable()
class RbacBootstrap implements OnApplicationBootstrap {
  private readonly logger = new Logger('RBAC');
  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap() {
    await syncPermissionsAndSystemRoles(this.prisma);
    this.logger.log('Katalog izin & peran sistem tersinkron');
  }
}

@Module({
  controllers: [RolesController],
  providers: [RolesService, RbacBootstrap],
})
export class RolesModule {}
