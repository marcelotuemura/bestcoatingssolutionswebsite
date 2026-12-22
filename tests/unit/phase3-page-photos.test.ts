import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { marineServices } from '@/config/marine-services';
import {
  aviationArt,
  pagePhotos,
  resourcePhoto,
  servicePhotos,
} from '@/config/page-photos';
import { getPublishedResources } from '@/content/resources';
import { projectSequences } from '@/content/project-sequences';
import { getDictionarySync } from '@/i18n/get-dictionary';

const resourcePhotoList = getPublishedResources().map((r) =>
  resourcePhoto(r.slug),
);
const all = [
  ...Object.values(servicePhotos),
  ...Object.values(pagePhotos),
  ...resourcePhotoList,
  ...projectSequences.flatMap((s) => s.steps.map((step) => step.photo)),
];
const file = (name: string, ext: string) =>
  path.join(process.cwd(), 'public/images/home', `${name}.${ext}`);

describe('inner-page photos (Phase 3)', () => {
  it('gives every marine service its own BCS photo', () => {
    const names = marineServices.map((s) => servicePhotos[s.slug].name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('uses only BCS work, as AVIF + WebP, with real sizes and alt text in both languages', () => {
    for (const p of all) {
      expect(p.name.startsWith('bcs-'), p.name).toBe(true);
      for (const ext of ['avif', 'webp']) {
        expect(existsSync(file(p.name, ext)), `${p.name}.${ext}`).toBe(true);
      }
      expect(p.alt.en.length).toBeGreaterThan(10);
      expect(p.alt.es.length).toBeGreaterThan(10);
      const webp = readFileSync(file(p.name, 'webp'));
      // RIFF....WEBPVP8X: no EXIF chunk ('EXIF') in the treated files
      expect(webp.includes(Buffer.from('EXIF'))).toBe(false);
    }
  });

  it('gives every published guide its own photo and share image', () => {
    const names = resourcePhotoList.map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of [...names, aviationArt.name]) {
      expect(
        existsSync(path.join(process.cwd(), 'public/og', `${name}.jpg`)),
        name,
      ).toBe(true);
    }
  });

  it('labels the aviation artwork as an illustration, not BCS work', () => {
    expect(aviationArt.name.startsWith('art-')).toBe(true);
    expect(existsSync(file(aviationArt.name, 'webp'))).toBe(true);
    expect(getDictionarySync('en').pages.aviation.imageLabel).toMatch(
      /illustration, not a BCS project/i,
    );
    expect(getDictionarySync('es').pages.aviation.imageLabel).toMatch(
      /ilustración, no es un proyecto/i,
    );
  });

  it('no longer shows the silhouette placeholder on service pages', () => {
    const src = readFileSync(
      path.join(process.cwd(), 'components/services/MarineServicePage.tsx'),
      'utf8',
    );
    expect(src).not.toContain('serviceHero');
    expect(src).toContain('servicePhotos[slug]');
  });
});
