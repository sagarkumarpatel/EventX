import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { AppEnv } from '../../config/env';
import { ServiceUnavailableError } from '../../shared/errors';
import { sendSuccess } from '../../shared/response';

export interface CloudinarySignatureResponse {
  cloudName: string;
  apiKey: string;
  folder: string;
  timestamp: number;
  signature: string;
  uploadUrl: string;
}

export class UploadController {
  constructor(private readonly env: AppEnv) {}

  public createCloudinarySignature = (_req: Request, res: Response, next: NextFunction): void => {
    try {
      const cloudName = this.env.CLOUDINARY_CLOUD_NAME?.trim();
      const apiKey = this.env.CLOUDINARY_API_KEY?.trim();
      const apiSecret = this.env.CLOUDINARY_API_SECRET?.trim();

      if (!cloudName || !apiKey || !apiSecret) {
        throw new ServiceUnavailableError(
          'Cloudinary image upload is not configured. Please add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET to .env.',
        );
      }

      const folder = this.env.CLOUDINARY_UPLOAD_FOLDER?.trim() || 'eventx/events';
      const timestamp = Math.floor(Date.now() / 1000);
      const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
      const signature = crypto
        .createHash('sha1')
        .update(`${paramsToSign}${apiSecret}`)
        .digest('hex');

      const payload: CloudinarySignatureResponse = {
        cloudName,
        apiKey,
        folder,
        timestamp,
        signature,
        uploadUrl: `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
      };

      sendSuccess(res, payload, 200);
    } catch (error) {
      next(error);
    }
  };
}
