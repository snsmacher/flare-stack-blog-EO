import { apiKey } from "@better-auth/api-key";
import type { BetterAuthOptions } from "better-auth";
import { admin } from "better-auth/plugins";

export function createAuthConfig() {
  return {
    session: {
      // Readers visit rarely; a month-long session that slides on use spares
      // them a new Sign-in Code on most visits.
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      storeSessionInDatabase: true,
      cookieCache: {
        enabled: true,
        maxAge: 5 * 60,
      },
    },
    user: {
      additionalFields: {
        mutedAt: {
          type: "date",
          required: false,
          input: false,
        },
      },
    },
    plugins: [
      admin(),
      apiKey({
        enableSessionForAPIKeys: true,
        requireName: true,
        // A paired key is named "<agent name> · <date>", the agent name up to
        // 50 characters, and marked as created by Pairing in its metadata.
        maximumNameLength: 64,
        enableMetadata: true,
        defaultPrefix: "fsb_",
        // Per-key rate limiting, enforced by the plugin on key verification.
        // The plugin's own default is 10 requests per DAY, which would break
        // the owner's own agent automation, so the default here is a
        // deliberate compromise: 600 requests per hour per key. Lower it if
        // a key is ever shared beyond the owner's own tooling. Keys created
        // while rate limiting was disabled keep their stored per-key setting
        // and may need to be re-created to pick this up — see PATCH.md.
        rateLimit: {
          enabled: true,
          timeWindow: 60 * 60 * 1000,
          maxRequests: 600,
        },
        keyExpiration: {
          // Seconds, per the better-auth API Key reference. A key that never
          // expires is a permanent credential: once leaked it stays valid
          // until someone notices and revokes it by hand. 90 days bounds
          // that window, and the admin UI / API can still ask for a custom
          // lifetime (within the plugin's own min/max bounds).
          //
          // Existing keys are NOT affected: their stored `expiresAt` stays
          // null. To apply an expiry to a key that already exists, create a
          // replacement key and revoke the old one — see PATCH.md.
          defaultExpiresIn: 60 * 60 * 24 * 90,
          disableCustomExpiresTime: false,
        },
      }),
    ],
  } satisfies BetterAuthOptions;
}
