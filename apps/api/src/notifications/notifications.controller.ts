import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  type MessageEvent,
  Param,
  Post,
  Put,
  Query,
  Sse,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  idParamSchema,
  type ListNotificationsQuery,
  listNotificationsQuerySchema,
  type NotificationPreferencesInput,
  notificationPreferencesSchema,
  type PushSubscriptionInput,
  pushSubscriptionSchema,
  type PushUnsubscribeInput,
  pushUnsubscribeSchema,
} from '@hris/shared';
import { filter, interval, map, merge, type Observable } from 'rxjs';
import type { AuthUser, ClientInfo } from '../auth/auth.types.js';
import { Client, CurrentUser } from '../auth/decorators.js';
import { SkipResponseTransform } from '../common/interceptors/transform-response.interceptor.js';
import { NotificationEventsService } from './notification-events.service.js';
import { NotificationsService } from './notifications.service.js';
import { SkipAudit } from '../audit/audit.decorators.js';

type IdParam = { id: string };

/** Notifikasi in-app milik pengguna yang login (T-08.03, T-08.07, T-08.08). */
@ApiTags('Notifikasi')
@ApiBearerAuth()
@SkipAudit()
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly events: NotificationEventsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Daftar notifikasi saya (terbaru dahulu)' })
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: listNotificationsQuerySchema }) query: ListNotificationsQuery,
  ) {
    return this.notifications.list(user, query);
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Jumlah notifikasi belum dibaca' })
  unreadCount(@CurrentUser() user: AuthUser) {
    return this.notifications.unreadCount(user);
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Tandai semua notifikasi sudah dibaca' })
  readAll(@CurrentUser() user: AuthUser) {
    return this.notifications.markAllRead(user);
  }

  @Post(':id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Tandai satu notifikasi sudah dibaca' })
  read(@CurrentUser() user: AuthUser, @Param({ schema: idParamSchema }) params: IdParam) {
    return this.notifications.markRead(user, params.id);
  }

  @Sse('stream')
  @SkipResponseTransform()
  @ApiOperation({ summary: 'Server-Sent Events notifikasi baru untuk saya' })
  stream(@CurrentUser() user: AuthUser): Observable<MessageEvent> {
    return merge(
      this.events.events$.pipe(
        filter((e) => e.userId === user.id),
        map((e): MessageEvent => ({ type: 'notification', data: e.notification })),
      ),
      interval(25_000).pipe(
        map((): MessageEvent => ({ type: 'ping', data: { at: new Date().toISOString() } })),
      ),
    );
  }

  @Get('preferences')
  @ApiOperation({ summary: 'Preferensi notifikasi (email & Web Push)' })
  preferences(@CurrentUser() user: AuthUser) {
    return this.notifications.preferences(user);
  }

  @Put('preferences')
  @ApiOperation({ summary: 'Ubah preferensi email notifikasi' })
  updatePreferences(
    @CurrentUser() user: AuthUser,
    @Body({ schema: notificationPreferencesSchema }) body: NotificationPreferencesInput,
  ) {
    return this.notifications.updatePreferences(user, body);
  }

  @Post('push/subscribe')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Daftarkan langganan Web Push perangkat ini' })
  subscribe(
    @CurrentUser() user: AuthUser,
    @Client() client: ClientInfo,
    @Body({ schema: pushSubscriptionSchema }) body: PushSubscriptionInput,
  ) {
    return this.notifications.subscribePush(user, body, client.userAgent);
  }

  @Post('push/unsubscribe')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hapus langganan Web Push perangkat ini' })
  unsubscribe(
    @CurrentUser() user: AuthUser,
    @Body({ schema: pushUnsubscribeSchema }) body: PushUnsubscribeInput,
  ) {
    return this.notifications.unsubscribePush(user, body.endpoint);
  }
}
