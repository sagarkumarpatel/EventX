import { apiFetch } from './api-client';

export interface CloudinarySignaturePayload {
  cloudName: string;
  apiKey: string;
  folder: string;
  timestamp: number;
  signature: string;
  uploadUrl: string;
}

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export async function requestCloudinarySignature(): Promise<CloudinarySignaturePayload> {
  const res = await apiFetch<CloudinarySignaturePayload>('/uploads/cloudinary-signature', {
    method: 'POST',
  });
  return res.data;
}

export async function uploadEventImageToCloudinary(file: File): Promise<string> {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error('Please choose a JPG, PNG, or WebP image file.');
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error('Image must be 5 MB or smaller.');
  }

  const sig = await requestCloudinarySignature();

  const formData = new FormData();
  formData.append('file', file);
  formData.append('api_key', sig.apiKey);
  formData.append('timestamp', String(sig.timestamp));
  formData.append('signature', sig.signature);
  formData.append('folder', sig.folder);

  const uploadRes = await fetch(sig.uploadUrl, {
    method: 'POST',
    body: formData,
  });

  const payload = (await uploadRes.json().catch(() => null)) as {
    secure_url?: string;
    error?: { message?: string };
  } | null;

  if (!uploadRes.ok || !payload?.secure_url) {
    const message = payload?.error?.message ?? `Cloudinary upload failed (${uploadRes.status}).`;
    throw new Error(message);
  }

  return payload.secure_url;
}
