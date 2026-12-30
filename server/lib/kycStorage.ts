import crypto from 'crypto';
import { getAdminKycBucket } from '../firebaseAdmin.ts';

export type KycDocType = 'nid' | 'tradeLicense';

export const MAX_KYC_BYTES = 5 * 1024 * 1024; // 5 MB

const ALLOWED_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/**
 * Verifies file magic bytes match an allowed image or PDF format (never trusts file extensions alone).
 */
export function detectAllowedMimeFromMagic(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // PDF: %PDF-
  if (buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  // WEBP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function maskIdentifier(raw: string | undefined | null): string {
  const clean = (raw || '').replace(/\s+/g, '');
  if (!clean) return '—';
  if (clean.length <= 4) return '*'.repeat(clean.length);
  return `${'*'.repeat(Math.min(8, clean.length - 4))}${clean.slice(-4)}`;
}

export async function uploadPrivateKycFile(params: {
  uid: string;
  docType: KycDocType;
  buffer: Buffer;
  originalName: string;
}): Promise<{ path: string; contentType: string; sizeBytes: number; sha256: string }> {
  if (params.buffer.length === 0 || params.buffer.length > MAX_KYC_BYTES) {
    throw new Error('KYC file size must be between 1 byte and 5 MB.');
  }
  const detectedMime = detectAllowedMimeFromMagic(params.buffer);
  if (!detectedMime || !ALLOWED_EXT[detectedMime]) {
    throw new Error('Invalid KYC file format. Allowed: PNG, JPEG, WEBP, PDF.');
  }

  const ext = ALLOWED_EXT[detectedMime];
  const fileId = crypto.randomUUID();
  const storagePath = `agents/${params.uid}/kyc/${params.docType}-${fileId}.${ext}`;
  const sha256 = crypto.createHash('sha256').update(params.buffer).digest('hex');

  const bucket = getAdminKycBucket();
  await bucket.file(storagePath).save(params.buffer, {
    contentType: detectedMime,
    resumable: false,
    metadata: {
      cacheControl: 'private, no-store',
      metadata: {
        uid: params.uid,
        docType: params.docType,
        sha256,
      },
    },
  });

  return {
    path: storagePath,
    contentType: detectedMime,
    sizeBytes: params.buffer.length,
    sha256,
  };
}

export async function downloadPrivateKycFile(storagePath: string): Promise<{
  buffer: Buffer;
  contentType: string;
}> {
  const bucket = getAdminKycBucket();
  const file = bucket.file(storagePath);
  const [exists] = await file.exists();
  if (!exists) {
    throw new Error('KYC file not found in private storage.');
  }
  const [[metadata], [buffer]] = await Promise.all([file.getMetadata(), file.download()]);
  return {
    buffer,
    contentType: String(metadata.contentType || 'application/octet-stream'),
  };
}
