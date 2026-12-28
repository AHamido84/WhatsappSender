import "./env";
import { pool } from "@/db";
import { connectionProblem, setupProblems } from "@/lib/setup";

const problems = setupProblems(process.env);
if (!problems.length) {
  try {
    await pool().query("select 1");
  } catch (error) {
    problems.push(connectionProblem(error));
  }
  await pool().end();
}
if (problems.length) {
  console.error(["", "SETUP PROBLEM", ...problems.map((problem) => `- ${problem}`), ""].join("\n"));
  process.exit(1);
}
console.log("Settings are valid and the database answers");
