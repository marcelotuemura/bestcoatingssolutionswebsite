import { formDelivery } from '@/config/form-delivery';
import type { Ref } from 'react';

/** Spam trap: hidden from people and assistive technology. */
export function HoneypotField({
  ref,
}: {
  readonly ref: Ref<HTMLInputElement>;
}) {
  return (
    <div aria-hidden="true" className="hidden">
      <label>
        Leave this field empty
        <input
          ref={ref}
          type="text"
          name={formDelivery.honeypotField}
          tabIndex={-1}
          autoComplete="off"
          data-1p-ignore
          data-lpignore="true"
        />
      </label>
    </div>
  );
}
