import { afterEach, expect, test, vi } from "vitest";
import { appUrl } from "@/lib/env";

afterEach(() => vi.unstubAllEnvs());

test("the public address comes from the host unless it is set by hand", () => {
  for (const name of ["APP_URL", "VERCEL_PROJECT_PRODUCTION_URL", "RENDER_EXTERNAL_URL"]) vi.stubEnv(name, "");
  expect(appUrl()).toBe("http://localhost:3000");
  vi.stubEnv("RENDER_EXTERNAL_URL", "https://x.onrender.com");
  expect(appUrl()).toBe("https://x.onrender.com");
  vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "x.vercel.app");
  expect(appUrl()).toBe("https://x.vercel.app");
  vi.stubEnv("APP_URL", "https://app.example.com/");
  expect(appUrl()).toBe("https://app.example.com");
});
