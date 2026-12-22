/**
 * Photo limits for the estimate request form, checked when photos are chosen.
 * Photos are then shrunk in the browser (lib/submissions/shrink-photos.ts) and
 * emailed with the request; nothing is stored on the website.
 */
export const estimateUploadPolicy = {
  maxFiles: 8,
  maxFileSizeBytes: 20 * 1024 * 1024, // 20 MB
  acceptedMimeTypes: [
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/heic',
    'image/heif',
  ] as const,
  acceptedExtensions: ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif'],
  acceptAttribute:
    'image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif',
} as const;

export type EstimateUploadPolicy = typeof estimateUploadPolicy;
