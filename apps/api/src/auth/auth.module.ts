import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller.js';
import { AccessRevocationService } from './access-revocation.service.js';
import { AuthService } from './auth.service.js';
import { PasswordService } from './password.service.js';
import { RotationCache } from './rotation-cache.js';
import { TokenService } from './token.service.js';

@Module({
  // Secret & opsi diberikan per panggilan di TokenService.
  imports: [JwtModule.register({})],
  controllers: [AuthController],
  providers: [AuthService, PasswordService, TokenService, RotationCache, AccessRevocationService],
  exports: [AuthService, PasswordService, TokenService, AccessRevocationService],
})
export class AuthModule {}
