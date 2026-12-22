import type { ContactFormValues } from '@/lib/forms/contact-schema';
import type { EstimateFormValues } from '@/lib/forms/estimate-schema';

/** Internal notification email. Always in English: it goes to BCS. */
export interface FormEmail {
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly replyTo: string;
}

type Row = readonly [label: string, value: string];

const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');

const oneLine = (value: string) => value.replace(/\s+/g, ' ').trim();

/** 'gelcoat-repair' -> 'Gelcoat repair' */
const readable = (value: string) => {
  const text = value.replaceAll('-', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

function render(
  title: string,
  subject: string,
  rows: readonly Row[],
  message: string,
  replyTo: string,
): FormEmail {
  const filled = rows.filter(([, value]) => value.trim() !== '');
  return {
    subject: oneLine(subject).slice(0, 180),
    replyTo,
    text: [
      title,
      '',
      ...filled.map(([label, value]) => `${label}: ${oneLine(value)}`),
      '',
      'Message:',
      message,
      '',
      'Reply to this email to answer the customer.',
    ].join('\n'),
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#0f172a">
<h1 style="font-size:19px">${escapeHtml(title)}</h1>
<table style="border-collapse:collapse">${filled
      .map(
        ([label, value]) =>
          `<tr><td style="padding:4px 16px 4px 0;color:#64748b;vertical-align:top">${escapeHtml(label)}</td><td style="padding:4px 0">${escapeHtml(oneLine(value))}</td></tr>`,
      )
      .join('')}</table>
<h2 style="font-size:15px;margin-top:20px">Message</h2>
<p style="white-space:pre-wrap">${escapeHtml(message)}</p>
<p style="color:#64748b">Reply to this email to answer the customer.</p>
</div>`,
  };
}

const languageName = (locale: string) =>
  locale === 'es' ? 'Spanish' : 'English';

export function contactEmail(
  values: ContactFormValues,
  locale: string,
): FormEmail {
  return render(
    'New message from the website',
    `Website message: ${values.name}`,
    [
      ['Name', values.name],
      ['Phone', values.phone],
      ['Email', values.email],
      ['Prefers', readable(values.preferredContactMethod)],
      ['About', readable(values.inquiryType)],
      ['Site language', languageName(locale)],
    ],
    values.message,
    values.email,
  );
}

export function estimateEmail(
  values: EstimateFormValues,
  locale: string,
  photoCount: number,
): FormEmail {
  const boat = `${values.year} ${values.manufacturer} ${values.model}`;
  return render(
    'New estimate request from the website',
    `Estimate request: ${values.fullName}, ${boat}`,
    [
      ['Name', values.fullName],
      ['Phone', values.phone],
      ['Email', values.email],
      ['Prefers', readable(values.preferredContactMethod)],
      ['Boat', `${boat}, ${values.lengthFeet} ft`],
      ['Boat name', values.vesselName ?? ''],
      ['HIN', values.hin ?? ''],
      ['Location', values.currentLocation],
      ['Marina', values.marinaName ?? ''],
      ['Services', values.services.map(readable).join(', ')],
      ['Affected area', readable(values.affectedArea)],
      ['When it happened', values.damageOccurred ?? ''],
      ['Boat condition', readable(values.operability)],
      ['Insurance claim', readable(values.insuranceRelated)],
      ['Timing', readable(values.urgency)],
      ['Photos', photoCount ? `${photoCount} attached` : 'None'],
      ['Site language', languageName(locale)],
    ],
    values.damageDescription,
    values.email,
  );
}
