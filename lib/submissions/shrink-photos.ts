import { formDelivery } from '@/config/form-delivery';

const ATTEMPTS = [
  { edge: 2000, quality: 0.82 },
  { edge: 1600, quality: 0.78 },
  { edge: 1280, quality: 0.72 },
  { edge: 1000, quality: 0.65 },
  { edge: 800, quality: 0.55 },
] as const;

async function toJpeg(
  image: ImageBitmap,
  edge: number,
  quality: number,
): Promise<Blob | null> {
  const scale = Math.min(1, edge / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', quality),
  );
}

export type ShrinkResult =
  | { readonly ok: true; readonly photos: readonly File[] }
  | { readonly ok: false; readonly fileName: string };

/**
 * Makes phone photos small enough to send. Redrawing also drops the location
 * data phones store in photos. A photo the browser cannot open (HEIC outside
 * Safari) is sent as it is when it fits, otherwise it is reported by name.
 */
export async function shrinkPhotos(
  files: readonly File[],
): Promise<ShrinkResult> {
  const share = Math.floor(formDelivery.maxPhotoBytesTotal / files.length);
  const photos: File[] = [];
  for (const file of files) {
    let image: ImageBitmap | null = null;
    try {
      image = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      image = null;
    }
    let small: Blob | null = null;
    if (image) {
      for (const { edge, quality } of ATTEMPTS) {
        const blob = await toJpeg(image, edge, quality);
        if (blob && blob.size <= share) {
          small = blob;
          break;
        }
      }
      image.close();
    } else if (/heic|heif/i.test(`${file.type} ${file.name}`)) {
      small = file.size <= share ? file : null;
    }
    if (!small) return { ok: false, fileName: file.name };
    photos.push(
      new File([small], file.name, { type: small.type || file.type }),
    );
  }
  return { ok: true, photos };
}
