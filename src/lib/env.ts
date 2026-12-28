/** الرابط العام للبرنامج. Render بيحط رابط الموقع في RENDER_EXTERNAL_URL لوحده */
export const appUrl = () => (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || "http://localhost:3000").replace(/\/$/, "");
