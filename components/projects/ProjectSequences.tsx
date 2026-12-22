import { Container } from '@/components/ui/Container';
import { Heading } from '@/components/ui/Heading';
import { Section } from '@/components/ui/Section';
import { pagePhotoUrl } from '@/config/page-photos';
import { projectSequences } from '@/content/project-sequences';
import type { Locale } from '@/i18n/config';

export function ProjectSequences({
  locale,
  title,
  body,
}: {
  readonly locale: Locale;
  readonly title: string;
  readonly body: string;
}) {
  return (
    <Section id="sequences" aria-labelledby="sequences-heading">
      <Container>
        <Heading as="h2" id="sequences-heading">
          {title}
        </Heading>
        <p className="text-text-secondary mt-5 max-w-3xl text-lg text-pretty">
          {body}
        </p>
        <div className="mt-10 space-y-14" data-testid="project-sequences">
          {projectSequences.map((sequence) => (
            <div key={sequence.id}>
              <Heading as="h3" id={`sequence-${sequence.id}`}>
                {sequence.title[locale]}
              </Heading>
              <ol
                className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-4"
                aria-labelledby={`sequence-${sequence.id}`}
              >
                {sequence.steps.map(({ label, photo }, index) => (
                  <li key={photo.name}>
                    <div className="border-border bg-bg-secondary relative aspect-[4/3] overflow-hidden rounded-[var(--radius-media)] border">
                      <picture>
                        <source
                          srcSet={pagePhotoUrl(photo, 'avif')}
                          type="image/avif"
                        />
                        <img
                          src={pagePhotoUrl(photo)}
                          alt={photo.alt[locale]}
                          width={photo.width}
                          height={photo.height}
                          loading="lazy"
                          decoding="async"
                          className="absolute inset-0 h-full w-full object-cover"
                        />
                      </picture>
                    </div>
                    <p className="text-text-primary mt-3 text-sm">
                      <span className="text-accent mr-2">{index + 1}</span>
                      {label[locale]}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      </Container>
    </Section>
  );
}
