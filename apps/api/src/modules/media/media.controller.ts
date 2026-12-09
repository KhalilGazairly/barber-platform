import { Controller, Delete, Param, ParseUUIDPipe, Put, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import { PERMISSIONS } from '@barber/shared-types';
import { RequestMeta, TenantContext } from '../../common/auth-context';
import { ReqMeta, RequirePermissions, Tenant } from '../../common/decorators/auth.decorators';
import { MAX_UPLOAD_BYTES } from './image.service';
import { MediaService } from './media.service';

const upload = () => FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } });
const fileBody = {
  schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary', description: 'JPEG, PNG, WebP, AVIF or HEIC, up to 5 MB' } } },
};

@ApiTags('media')
@ApiBearerAuth()
@ApiHeader({ name: 'X-Salon-Id', required: true, description: 'Salon to act in (membership is verified)' })
@Controller()
export class MediaController {
  constructor(private readonly media: MediaService) {}

  @RequirePermissions(PERMISSIONS.SALON_UPDATE)
  @Put('salons/current/logo')
  @UseInterceptors(upload())
  @ApiConsumes('multipart/form-data')
  @ApiBody(fileBody)
  @ApiOperation({ summary: 'Upload the salon logo (stored as a 512 px WebP, metadata removed)' })
  setLogo(@Tenant() ctx: TenantContext, @UploadedFile() file: Express.Multer.File | undefined, @ReqMeta() meta: RequestMeta) {
    return this.media.setSalonLogo(ctx, file?.buffer, meta);
  }

  @RequirePermissions(PERMISSIONS.SALON_UPDATE)
  @Delete('salons/current/logo')
  @ApiOperation({ summary: 'Remove the salon logo' })
  removeLogo(@Tenant() ctx: TenantContext, @ReqMeta() meta: RequestMeta) {
    return this.media.removeSalonLogo(ctx, meta);
  }

  @RequirePermissions(PERMISSIONS.STAFF_MANAGE)
  @Put('staff/:id/photo')
  @UseInterceptors(upload())
  @ApiConsumes('multipart/form-data')
  @ApiBody(fileBody)
  @ApiOperation({ summary: "Upload a barber's photo (512 px square WebP, cropped around the face, metadata removed)" })
  setPhoto(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File | undefined, @ReqMeta() meta: RequestMeta) {
    return this.media.setStaffPhoto(ctx, id, file?.buffer, meta);
  }

  @RequirePermissions(PERMISSIONS.STAFF_MANAGE)
  @Delete('staff/:id/photo')
  @ApiOperation({ summary: "Remove a barber's photo" })
  removePhoto(@Tenant() ctx: TenantContext, @Param('id', ParseUUIDPipe) id: string, @ReqMeta() meta: RequestMeta) {
    return this.media.removeStaffPhoto(ctx, id, meta);
  }
}
