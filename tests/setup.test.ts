import { expect, test } from "vitest";
import { connectionProblem, setupProblems } from "@/lib/setup";

const good = {
  DATABASE_URL: "postgresql://postgres.ref:s3cret@aws-1-us-east-2.pooler.supabase.com:6543/postgres",
  ENCRYPTION_KEY: "ab".repeat(32),
  SETUP_KEY: "x",
};

test("good settings pass", () => expect(setupProblems(good)).toEqual([]));

test.each([
  ["missing", "", /missing/],
  ["quoted", `"${good.DATABASE_URL}"`, /quotes/],
  ["placeholder", good.DATABASE_URL.replace("s3cret", "[YOUR-PASSWORD]"), /brackets/],
  ["project address", "https://ref.supabase.co", /must start with/],
  ["symbols", good.DATABASE_URL.replace("s3cret", "s3#cr/et"), /symbols/],
  ["bad percent", good.DATABASE_URL.replace("s3cret", "s3%cret"), /symbols/],
  ["direct", "postgresql://postgres:s3cret@db.ref.supabase.co:5432/postgres", /direct link/],
])("%s database link is explained without showing the password", (_, DATABASE_URL, expected) => {
  const problems = setupProblems({ ...good, DATABASE_URL });
  expect(problems).toHaveLength(1);
  expect(problems[0]).toMatch(expected);
  expect(problems[0]).not.toMatch(/s3/);
});

test("other settings are checked", () => {
  expect(setupProblems({ ...good, ENCRYPTION_KEY: "short", SETUP_KEY: "" })).toHaveLength(2);
});

test("connection failures get a plain reason", () => {
  expect(connectionProblem({ code: "28P01" })).toMatch(/password/);
  expect(connectionProblem(new Error("Tenant or user not found"))).toMatch(/user or project/);
});
