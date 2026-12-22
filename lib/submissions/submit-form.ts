import {
  formDelivery,
  type FormErrorCode,
  type FormKind,
} from '@/config/form-delivery';

export type SubmitResult =
  { readonly ok: true } | { readonly ok: false; readonly code: FormErrorCode };

/** Sends a form from the browser. Only `ok: true` means the email was accepted. */
export async function submitForm(input: {
  readonly kind: FormKind;
  readonly locale: string;
  readonly payload: Record<string, unknown>;
  readonly honeypot: string;
  readonly photos?: readonly File[];
}): Promise<SubmitResult> {
  const body = new FormData();
  body.set('payload', JSON.stringify(input.payload));
  body.set('locale', input.locale);
  body.set(formDelivery.honeypotField, input.honeypot);
  for (const photo of input.photos ?? []) body.append('photos', photo);

  try {
    const res = await fetch(`/api/forms/${input.kind}`, {
      method: 'POST',
      body,
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      code?: FormErrorCode;
    } | null;
    if (res.ok && data?.ok === true) return { ok: true };
    if (res.status === 413) return { ok: false, code: 'photos' };
    return { ok: false, code: data?.code ?? 'send_failed' };
  } catch {
    return { ok: false, code: 'send_failed' };
  }
}
