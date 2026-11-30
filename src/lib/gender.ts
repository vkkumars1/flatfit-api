// Helpers that turn the many ways of writing gender into one standard value.

/**
 * Turns any gender value into "male", "female", another lowercase value, or "unspecified".
 * The frontend sends "Man"/"Woman" and the seed data uses "male"/"female".
 * We store one standard form so discover can filter strictly.
 */
export function normGender(g: string | null | undefined): string {
  const v = (g ?? '').trim().toLowerCase();
  if (['male', 'man', 'm'].includes(v)) return 'male';
  if (['female', 'woman', 'f'].includes(v)) return 'female';
  return v || 'unspecified';
}

/** Only male/female get a strict same-gender deck; anything else sees everyone. */
export const isBinaryGender = (g: string) => g === 'male' || g === 'female';
