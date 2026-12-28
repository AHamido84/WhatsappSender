/** الرابط العام للبرنامج. Netlify بيحط رابط الموقع في URL لوحده */
export const appUrl = () => (process.env.APP_URL || process.env.URL || "http://localhost:3000").replace(/\/$/, "");
