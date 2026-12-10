export const isProduction = () => process.env.NODE_ENV === 'production';
// Temporarily optional; set this server-side flag to true to require verification again.
export const clientVerificationRequired = () => process.env.REQUIRE_CLIENT_EMAIL_VERIFICATION === 'true';
export function productionOrigin() {
  const value = process.env.PUBLIC_ORIGIN;
  const origin = URL.parse(value || '');
  if (origin?.protocol !== 'https:' || origin.origin !== value) {
    throw new Error('PUBLIC_ORIGIN must be an HTTPS origin without a trailing slash');
  }
  const hostname = origin.hostname.replace(/\.$/, '');
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '0.0.0.0' ||
      hostname === '[::]' || hostname === '[::1]' || /^(?:127\.|\[::ffff:7f[\da-f]{2}:)/.test(hostname)) {
    throw new Error('PUBLIC_ORIGIN must be a public HTTPS address in production');
  }
  return origin.origin;
}
export function validateProductionConfig() {
  if (!isProduction()) return;
  for (const key of ['DB_HOST','DB_USER','DB_PASSWORD','DB_NAME','PUBLIC_ORIGIN']) if (!process.env[key]) throw new Error(`Production requires ${key}`);
  if (process.env.DB_USER === 'root') throw new Error('Production requires a dedicated database user');
  if (process.env.APP_ENV === 'test') throw new Error('Production cannot use APP_ENV=test');
  productionOrigin();
}
