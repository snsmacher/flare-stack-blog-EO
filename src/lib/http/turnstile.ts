import { serverEnv } from "@/lib/env/server.env";
import { verifyTurnstileToken } from "@/lib/turnstile";

let warnedAboutMissingSecret = false;

/**
 * The Turnstile secret, or null when the deployment has none.
 *
 * Without it the human check is skipped — the right behaviour on a laptop, and
 * silent loss of protection on a deployment that meant to have it. Both callers
 * used to fail open without a word, so a secret that never reached the runtime
 * (it is read through `serverEnv`, which Vite cannot bake) looked exactly like a
 * site with no Turnstile at all. Say it once.
 */
export function turnstileSecret(env: Env): string | null {
  const secret = serverEnv(env).TURNSTILE_SECRET_KEY;
  if (!secret && !warnedAboutMissingSecret) {
    warnedAboutMissingSecret = true;
    console.warn(
      JSON.stringify({
        message: "TURNSTILE_SECRET_KEY is unset: human verification is off",
        hint: "set it in the EdgeOne console's runtime variables (it is never baked into the build); see docs/deployment.md",
      }),
    );
  }
  return secret ?? null;
}

export async function enforceTurnstile(
  env: Env,
  request: Request,
): Promise<Response | null> {
  const secretKey = turnstileSecret(env);
  if (!secretKey) return null;

  const token = request.headers.get("X-Turnstile-Token");
  if (!token) {
    return Response.json(
      {
        code: "TURNSTILE_MISSING_TOKEN",
        message: "Missing Turnstile token",
      },
      { status: 400 },
    );
  }

  const result = await verifyTurnstileToken({ secretKey, token });
  if (result.success) return null;

  return Response.json(
    {
      code: "TURNSTILE_VERIFICATION_FAILED",
      message: "Turnstile verification failed",
    },
    { status: 403 },
  );
}
