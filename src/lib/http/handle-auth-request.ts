import { getAuth } from "@/lib/auth/auth.server";
import { getDb } from "@/lib/db";
import { enforceIpRateLimit } from "./rate-limit";
import { enforceTurnstile } from "./turnstile";

// Sending a Sign-in Code emails anyone, so it also needs a human.
const TURNSTILE_PROTECTED_PATHS = new Set([
  "/api/auth/email-otp/send-verification-otp",
]);

// Entering a code gets the same per-IP budget as sending one, but no
// Turnstile: the human check already happened when the code was sent.
const SIGN_IN_CODE_PATHS = new Set([
  ...TURNSTILE_PROTECTED_PATHS,
  "/api/auth/sign-in/email-otp",
]);

export async function handleAuthRequest(
  request: Request,
  env: Env,
): Promise<Response> {
  const pathname = new URL(request.url).pathname;
  // Only the paths above get their own budget. Every other POST under
  // /api/auth/ shares one, because the limiter keys its buckets by this name:
  // naming them after the path lets a client mint a bucket per invented
  // address, which is how a scan turns into a memory leak.
  const scope = SIGN_IN_CODE_PATHS.has(pathname) ? pathname : "other";

  if (request.method === "POST") {
    if (TURNSTILE_PROTECTED_PATHS.has(pathname)) {
      const turnstileResponse = await enforceTurnstile(env, request);
      if (turnstileResponse) return turnstileResponse;
    }

    if (SIGN_IN_CODE_PATHS.has(pathname)) {
      const minuteLimit = await enforceIpRateLimit(request, {
        capacity: 5,
        interval: "1m",
        key: `auth:${scope}:1m`,
      });
      if (minuteLimit) return minuteLimit;

      const hourlyLimit = await enforceIpRateLimit(request, {
        capacity: 10,
        interval: "1h",
        key: `auth:${scope}:1h`,
      });
      if (hourlyLimit) return hourlyLimit;
    } else {
      const minuteLimit = await enforceIpRateLimit(request, {
        capacity: 5,
        interval: "1m",
        key: `auth:${scope}:1m`,
      });
      if (minuteLimit) return minuteLimit;
    }
  }

  const db = getDb(env);
  const auth = getAuth({ db, env });
  return auth.handler(request);
}
