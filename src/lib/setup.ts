type Env = Record<string, string | undefined>;

/** مشاكل الإعدادات قبل التشغيل. الرسايل دي بتظهر في سجل الاستضافة، فما بتكتبش أي قيمة سرية */
export function setupProblems(env: Env) {
  const problems: string[] = [];
  const raw = env.DATABASE_URL ?? "";
  if (!raw) problems.push("DATABASE_URL is missing. Add the Transaction pooler link from Supabase.");
  else if (raw !== raw.trim() || /^["']|["']$/.test(raw)) problems.push("DATABASE_URL has quotes or spaces around it. Remove them.");
  else if (/\[|\]/.test(raw)) problems.push("DATABASE_URL still has square brackets. Replace [YOUR-PASSWORD], brackets included, with the database password.");
  else if (!/^postgres(ql)?:\/\//.test(raw)) problems.push("DATABASE_URL must start with postgresql://. Copy the connection string, not the project URL or a key.");
  else {
    try {
      const url = new URL(raw);
      decodeURIComponent(url.password);
      if (!url.password) problems.push("DATABASE_URL has no password in it.");
      if (/^db\..+\.supabase\.co$/.test(url.hostname))
        problems.push("DATABASE_URL is the direct link, which this host cannot reach. Use the Transaction pooler link (port 6543).");
    } catch {
      problems.push("DATABASE_URL cannot be read. The password probably has symbols: reset it to letters and digits only.");
    }
  }
  if (!/^[0-9a-f]{64}$/i.test(env.ENCRYPTION_KEY ?? ""))
    problems.push("ENCRYPTION_KEY must be exactly 64 characters, digits and a-f only, with nothing around it.");
  if (!env.SETUP_KEY) problems.push("SETUP_KEY is missing. Choose any password for creating the first account.");
  return problems;
}

/** سبب مفهوم لفشل الاتصال بقاعدة البيانات */
export function connectionProblem(error: unknown) {
  const { code = "", message = "" } = error as { code?: string; message?: string };
  if (code === "28P01" || /password authentication failed/i.test(message))
    return "The database refused the password in DATABASE_URL. Reset it in Supabase and update the link.";
  if (/tenant|user not found/i.test(message))
    return "The database does not know this user or project. Copy the Transaction pooler link again without changing the user part.";
  if (code === "ENOTFOUND") return "The server name in DATABASE_URL does not exist. Copy the link again.";
  if (["ENETUNREACH", "ETIMEDOUT", "ECONNREFUSED", "EHOSTUNREACH"].includes(code) || /timeout/i.test(message))
    return "The database did not answer. Check that the Supabase project is running and the link is the Transaction pooler one.";
  return `Could not connect to the database (${code || "unknown reason"}).`;
}
