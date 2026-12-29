/** الرابط العام للبرنامج. Vercel وRender بيحطوا رابط الموقع لوحدهم */
export function appUrl() {
  const { APP_URL, VERCEL_PROJECT_PRODUCTION_URL: vercel, RENDER_EXTERNAL_URL } = process.env;
  return (APP_URL || (vercel && `https://${vercel}`) || RENDER_EXTERNAL_URL || "http://localhost:3000").replace(/\/$/, "");
}
