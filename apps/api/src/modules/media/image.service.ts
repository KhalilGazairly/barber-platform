import { Injectable } from '@nestjs/common';
import sharp from 'sharp';
import { ERROR_CODES } from '@barber/shared-types';
import { AppError } from '../../common/errors/app-error';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ACCEPTED = new Set(['jpeg', 'png', 'webp', 'avif', 'heif']);

export type ImageKind = 'logo' | 'portrait';

/**
 * Normalises an uploaded picture: decodes it (so anything that isn't a real
 * JPEG/PNG/WebP/AVIF/HEIF image is refused), applies the EXIF orientation, drops
 * all metadata (camera, GPS), and re-encodes a 512 px WebP.
 *  - logo:     the whole logo fits inside 512×512 on a transparent background
 *  - portrait: a 512×512 square cropped around the most interesting region (the face)
 */
@Injectable()
export class ImageService {
  async normalise(input: Buffer, kind: ImageKind): Promise<Buffer> {
    let format: string | undefined;
    try {
      format = (await sharp(input, { failOn: 'error' }).metadata()).format;
    } catch {
      throw AppError.unprocessable(ERROR_CODES.INVALID_IMAGE, 'The file is not a readable image');
    }
    if (!format || !ACCEPTED.has(format)) {
      throw AppError.unprocessable(ERROR_CODES.INVALID_IMAGE, 'Use a JPEG, PNG, WebP, AVIF or HEIC image');
    }
    try {
      const img = sharp(input, { failOn: 'error', limitInputPixels: 40_000_000 }).rotate();
      const sized = kind === 'logo'
        ? img.resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 }, withoutEnlargement: false })
        : img.resize(512, 512, { fit: 'cover', position: sharp.strategy.attention });
      return await sized.webp({ quality: 82 }).toBuffer();
    } catch {
      throw AppError.unprocessable(ERROR_CODES.INVALID_IMAGE, 'The image could not be processed');
    }
  }
}
