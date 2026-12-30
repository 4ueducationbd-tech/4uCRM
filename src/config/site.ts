/**
 * Single central site configuration file for external portal URLs.
 * Update EMGS_PORTAL_URL here (or set VITE_EMGS_PORTAL_URL in your environment)
 * and every EMGS button across the site updates automatically.
 */
export const EMGS_PORTAL_URL =
  (import.meta.env.VITE_EMGS_PORTAL_URL || '').trim() || '[PASTE EMGS LINK HERE]';

export const WHATSAPP_COUNSELOR_URL = 'https://wa.me/60194240616';

export const SUPPORT_EMAIL = '4ueducationbd@gmail.com';
