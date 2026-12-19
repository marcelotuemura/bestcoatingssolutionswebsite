import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { marineServices } from '@/config/marine-services';
import {
  homeRedesignEn,
  homeRedesignEs,
  type HomePhoto,
  type HomeRedesignContent,
} from '@/content/home-redesign';

function allPhotos(c: HomeRedesignContent): HomePhoto[] {
  return [
    c.hero.photo,
    c.intro.photo,
    c.estimateBand.photo,
    c.services.background,
    ...c.services.cards.map((x) => x.photo),
    ...c.story.steps.map((x) => x.photo),
    c.finished.photo,
    ...c.boats.items.map((x) => x.photo),
  ];
}

describe('phase 2 homepage redesign content', () => {
  it('renders the redesign from HomePage', () => {
    const source = readFileSync(
      path.join(process.cwd(), 'components/home/HomePage.tsx'),
      'utf8',
    );
    expect(source).toContain('HomeRedesign');
  });

  it('keeps English and Spanish structurally identical', () => {
    expect(homeRedesignEs.services.cards.map((c) => c.slug)).toEqual(
      homeRedesignEn.services.cards.map((c) => c.slug),
    );
    expect(allPhotos(homeRedesignEs).map((p) => p.name)).toEqual(
      allPhotos(homeRedesignEn).map((p) => p.name),
    );
    expect(homeRedesignEs.story.steps).toHaveLength(4);
  });

  it('links service cards to real service pages', () => {
    const slugs = new Set<string>(marineServices.map((s) => s.slug));
    expect(homeRedesignEn.services.cards).toHaveLength(6);
    for (const card of homeRedesignEn.services.cards) {
      expect(slugs.has(card.slug), card.slug).toBe(true);
    }
  });

  it('uses HCB Yachts photos only in supporting slots', () => {
    for (const c of [homeRedesignEn, homeRedesignEs]) {
      const lead = [
        c.hero.photo,
        c.intro.photo,
        c.estimateBand.photo,
        ...c.services.cards.map((x) => x.photo),
        ...c.story.steps.map((x) => x.photo),
        c.finished.photo,
      ];
      for (const p of lead) expect(p.owner, p.name).toBe('bcs');
      for (const p of lead) expect(p.name.startsWith('hcb-')).toBe(false);
      for (const b of c.boats.items) expect(b.photo.owner).toBe('hcb');
      expect(c.services.background.owner).toBe('hcb');
      expect(c.hcbCredit).toMatch(/HCB Yachts/);
      expect(c.services.backgroundCredit).toMatch(/HCB Yachts/);
    }
  });

  it('ships every photo as AVIF and WebP, and lists each HCB file in the credits', () => {
    const credits = readFileSync(
      path.join(process.cwd(), 'docs/photo-credits/HCB_YACHTS.md'),
      'utf8',
    );
    for (const p of allPhotos(homeRedesignEn)) {
      for (const ext of ['avif', 'webp']) {
        expect(
          existsSync(
            path.join(process.cwd(), 'public/images/home', `${p.name}.${ext}`),
          ),
          `${p.name}.${ext}`,
        ).toBe(true);
      }
      if (p.owner === 'hcb') expect(credits).toContain(p.name);
    }
  });
});
