// Registration excludes asterisks, which browsers otherwise allow before the @ sign.
const localPart = /^[a-z0-9!#$%&'+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'+/=?^_`{|}~-]+)*$/i;
const domainLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export const registrationEmailError = 'Enter a valid email address, such as name@example.com.';

export function isValidRegistrationEmail(value) {
  if (typeof value !== 'string' || value.length > 255) return false;
  const email = value.trim();
  const [local, domain, extra] = email.split('@');
  if (email.length > 254 || local.length > 64 || !localPart.test(local) || !domain || extra !== undefined) return false;
  const labels = domain.split('.');
  return labels.length > 1 && labels.every(label => domainLabel.test(label)) && /[a-z]/i.test(labels.at(-1));
}
