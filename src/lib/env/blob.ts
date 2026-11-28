/**
 * EdgeOne Blob store resolution.
 *
 * Inside Pages Functions the SDK authenticates on its own, so a namespace name
 * is all it needs. Everywhere else it throws, which is how we detect that we
 * are running on plain Node — callers then fall back to their own stand-in.
 */

import { getStore, type Store } from "@edgeone/pages-blob";

/** Cache entries. Expiring, disposable, rewritten constantly. */
export const KV_STORE = "blog-kv";

/** Uploaded images. Never expires, must survive. */
export const MEDIA_STORE = "blog-media";

const resolved = new Map<string, Store | null>();

export function blobStore(name: string): Store | null {
  const cached = resolved.get(name);
  if (cached !== undefined) return cached;

  let store: Store | null = null;
  try {
    // Project id + token are only needed off-platform (local scripts, tests).
    const projectId = process.env.EO_BLOB_PROJECT_ID;
    const token = process.env.EO_BLOB_TOKEN;
    store =
      projectId && token
        ? getStore({ name, projectId, token })
        : getStore(name);
  } catch (error) {
    // Falling back is right on a laptop and close to fatal on the platform: the
    // stand-ins are a per-instance Map and the container's own disk, so a
    // recycled instance loses uploaded images and every cached page lands on
    // whichever instance answers next. Resolution used to swallow this without a
    // word, which made "images 404 sometimes" impossible to trace. Once per
    // store name is enough to say so.
    store = null;
    console.warn(
      JSON.stringify({
        message: `Blob store "${name}" unavailable; using a local stand-in`,
        error: error instanceof Error ? error.message : String(error),
        hint: "set EO_BLOB_PROJECT_ID and EO_BLOB_TOKEN, or check the Makers binding",
      }),
    );
  }

  resolved.set(name, store);
  return store;
}
