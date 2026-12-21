import * as MediaRepo from "@/features/media/data/media.data";
import * as Storage from "@/features/media/data/media.storage";
import type {
  GetMediaListInput,
  MediaInvalidDetail,
  UpdateMediaNameInput,
} from "@/features/media/media.schema";
import {
  ACCEPTED_IMAGE_TYPES,
  MAX_FILE_SIZE,
} from "@/features/media/media.schema";
import { getImageDimensions } from "@/features/media/utils/image-dimensions";
import { sniffImageType } from "@/features/media/utils/image-signature";
import {
  cleanMediaName,
  getContentTypeFromKey,
  getOriginalImageUrl,
  importedMediaName,
  imageExtensionOf,
  isSameImageType,
} from "@/features/media/utils/media.utils";
import { momentHeading } from "@/features/moments/utils/moment-heading";
import { purgeEdgeCacheBestEffort } from "@/features/cache/workers-cache";
import { mediaPurgeTarget } from "@/features/cache/workers-cache-policy";
import * as PostMediaRepo from "@/features/posts/data/post-media.data";
import { CACHE_CONTROL } from "@/lib/constants";
import { fetchPublicUrl } from "@/lib/http/public-fetch";
import { err, ok } from "@/lib/errors";

function mediaInvalid(detail: MediaInvalidDetail) {
  return err({ reason: "MEDIA_INVALID" as const, detail });
}

/**
 * The file as the image its bytes are, or null when they are no accepted
 * image type. A real image under another type's name and content type (a
 * JPEG a clipboard tool left called `.png`) comes back renamed and retyped,
 * so the stored key, the served content type and the Media record all agree
 * with the bytes.
 */
function asActualImage(file: File, buffer: ArrayBuffer): File | null {
  const type = sniffImageType(buffer);
  if (!type) return null;
  if (isSameImageType(type, file.type)) return file;
  return new File([buffer], importedMediaName(file.name, type), { type });
}

export async function upload(
  context: DbContext & { executionCtx: ExecutionContext },
  input: { file: File },
) {
  const buffer = await input.file.arrayBuffer();
  const file = asActualImage(input.file, buffer);
  if (!file) {
    return mediaInvalid("TYPE_MISMATCH");
  }
  const dimensions = getImageDimensions(buffer);
  const width = dimensions?.width;
  const height = dimensions?.height;

  const uploaded = await Storage.putObject(file);

  try {
    const mediaRecord = await MediaRepo.insertMedia(context.db, {
      key: uploaded.key,
      url: uploaded.url,
      fileName:
        cleanMediaName(uploaded.fileName) ||
        `image.${imageExtensionOf(uploaded.mimeType)}`,
      mimeType: uploaded.mimeType,
      sizeInBytes: uploaded.sizeInBytes,
      width,
      height,
    });
    return ok(mediaRecord);
  } catch (error) {
    console.error(
      JSON.stringify({
        message: "media db insert failed, rolling back upload",
        key: uploaded.key,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    context.executionCtx.waitUntil(
      Storage.deleteObject(uploaded.key).catch((rollbackError) =>
        console.error(
          JSON.stringify({
            message: "rollback delete failed",
            key: uploaded.key,
            error:
              rollbackError instanceof Error
                ? rollbackError.message
                : String(rollbackError),
          }),
        ),
      ),
    );
    return err({ reason: "MEDIA_RECORD_CREATE_FAILED" });
  }
}

/**
 * Deletes one image. With `withRevisions`, an image only Post Revisions use is
 * deleted together with those revisions; anything current that uses it still
 * refuses the delete, and then no revision is deleted either.
 */
export async function deleteImage(
  context: DbContext & { executionCtx: ExecutionContext },
  key: string,
  options: { withRevisions?: boolean } = {},
) {
  // The in-use check is part of the delete, so a Post saved meanwhile with
  // the image either makes it refuse or is refused itself.
  const withRevisions = options.withRevisions
    ? await MediaRepo.deleteMediaWithRevisions(context.db, key)
    : undefined;
  const deleted = options.withRevisions
    ? withRevisions !== null
    : await MediaRepo.deleteMediaIfUnused(context.db, key);
  if (!deleted) {
    return (await MediaRepo.findMediaByKey(context.db, key))
      ? err({ reason: "MEDIA_IN_USE" })
      : err({ reason: "MEDIA_NOT_FOUND" });
  }
  context.executionCtx.waitUntil(
    Storage.deleteObject(key).catch((deleteError) =>
      console.error(
        JSON.stringify({
          message: "r2 delete failed",
          key,
          error:
            deleteError instanceof Error
              ? deleteError.message
              : String(deleteError),
        }),
      ),
    ),
  );

  return ok(
    withRevisions
      ? { success: true, deletedRevisionCount: withRevisions.revisionCount }
      : { success: true },
  );
}

export async function getMediaList(
  context: DbContext,
  data: GetMediaListInput,
) {
  return await MediaRepo.getMediaList(context.db, data);
}

export async function isMediaInUse(context: DbContext, key: string) {
  return await PostMediaRepo.isMediaInUse(context.db, key);
}

export async function mediaExists(context: DbContext, key: string) {
  return (await MediaRepo.findMediaByKey(context.db, key)) !== null;
}

export async function getLinkedPosts(context: DbContext, key: string) {
  return await PostMediaRepo.getPostsByMediaKey(context.db, key);
}

/** The Moments that show the image, titled as the Admin's other Moment lists title them. */
export async function getLinkedMoments(context: DbContext, key: string) {
  const moments = await MediaRepo.getMomentsByMediaKey(context.db, key);
  // A Moment with images has no video, so a blank text is an image Moment.
  return moments.map((moment) => ({
    id: moment.id,
    title: momentHeading(moment),
    postedAt: moment.postedAt,
  }));
}

export async function getLinkedMediaKeys(
  context: DbContext,
  keys: Array<string>,
) {
  return await PostMediaRepo.getLinkedMediaKeys(context.db, keys);
}

export async function getTotalMediaSize(context: DbContext) {
  return await MediaRepo.getTotalMediaSize(context.db);
}

export async function getMediaStats(context: DbContext) {
  return await MediaRepo.getMediaStats(context.db);
}

export async function updateMediaName(
  context: DbContext,
  data: UpdateMediaNameInput,
) {
  const renamed = await MediaRepo.updateMediaName(
    context.db,
    data.key,
    data.name,
  );
  if (!renamed) {
    return err({ reason: "MEDIA_NOT_FOUND" });
  }
  return ok(undefined);
}

/**
 * Puts a new file at an existing key. Posts keep naming the key, so their
 * drafts, Public Content Snapshots and Post Revisions are not written: the
 * cached copies of the key are purged instead, and every address of it,
 * public pages and editor alike, serves the new file from then on. The new
 * file must be the same image type: the key's extension and the content type
 * served at it would otherwise disagree.
 */
export async function replaceImage(
  context: DbContext & { executionCtx: ExecutionContext },
  input: { key: string; file: File },
) {
  const existing = await MediaRepo.findMediaByKey(context.db, input.key);
  if (!existing) {
    return err({ reason: "MEDIA_NOT_FOUND" });
  }

  const buffer = await input.file.arrayBuffer();
  const file = asActualImage(input.file, buffer);
  if (!file) {
    return mediaInvalid("TYPE_MISMATCH");
  }
  if (!isSameImageType(file.type, existing.mimeType)) {
    return mediaInvalid("TYPE_CHANGED");
  }
  const dimensions = getImageDimensions(buffer);
  await Storage.putObject(file, input.key);
  // Only the Media record's own address changes, so a page that already
  // shows it (the media library) loads the new file instead of its copy.
  const url = `${getOriginalImageUrl(input.key)}?v=${Date.now()}`;
  const updated = await MediaRepo.updateMediaFile(context.db, input.key, {
    url,
    fileName:
      (input.file.name && cleanMediaName(file.name)) || existing.fileName,
    mimeType: file.type || existing.mimeType,
    sizeInBytes: file.size,
    width: dimensions?.width,
    height: dimensions?.height,
  });
  if (!updated) {
    return err({ reason: "MEDIA_NOT_FOUND" });
  }
  // Best-effort: the file was already replaced (and the new URL carries a
  // `?v=` cache-buster), so a failed edge purge must not turn the replace
  // into a 500. The failure is logged loudly by the helper instead.
  await purgeEdgeCacheBestEffort(
    context.executionCtx,
    mediaPurgeTarget(input.key),
  );
  return ok(updated);
}

export async function deleteUnused(
  context: DbContext & { executionCtx: ExecutionContext },
) {
  const keys = await MediaRepo.deleteUnusedMedia(context.db);
  for (const key of keys) {
    context.executionCtx.waitUntil(
      Storage.deleteObject(key).catch((deleteError) =>
        console.error(
          JSON.stringify({
            message: "r2 delete failed",
            key,
            error:
              deleteError instanceof Error
                ? deleteError.message
                : String(deleteError),
          }),
        ),
      ),
    );
  }
  return ok({ count: keys.length });
}

export async function importFromUrl(
  context: DbContext & { executionCtx: ExecutionContext },
  input: { url: string; name?: string },
) {
  const parsed = parseImageUrl(input.url);
  if (!parsed) {
    return err({ reason: "MEDIA_INVALID_URL" });
  }

  // The address, the DNS answers of its name and every redirect must all
  // be on the public internet.
  const fetched = await fetchPublicUrl(parsed, {
    signal: AbortSignal.timeout(15_000),
  });
  if (fetched.error) {
    return fetched.error.reason === "NOT_PUBLIC"
      ? err({ reason: "MEDIA_INVALID_URL" })
      : err({ reason: "MEDIA_IMPORT_FAILED" });
  }
  const response = fetched.data;

  if (!response.ok) {
    await response.discardBody();
    return err({ reason: "MEDIA_IMPORT_FAILED" });
  }

  const mime = (response.headers.get("content-type") || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (!ACCEPTED_IMAGE_TYPES.includes(mime)) {
    await response.discardBody();
    return mediaInvalid("TYPE_UNRECOGNIZED");
  }

  const body = await response.readBody(MAX_FILE_SIZE);
  if (body.error) {
    const { reason } = body.error;
    switch (reason) {
      case "TOO_LARGE":
        return mediaInvalid("TOO_LARGE");
      case "UNREACHABLE":
        return err({ reason: "MEDIA_IMPORT_FAILED" });
      default:
        reason satisfies never;
        return err({ reason: "MEDIA_IMPORT_FAILED" });
    }
  }
  const buffer = body.data;
  if (buffer.byteLength === 0) {
    return mediaInvalid("EMPTY");
  }

  const file = new File(
    [buffer],
    importedMediaName(input.name ?? lastPathPart(parsed), mime),
    { type: mime },
  );
  return upload(context, { file });
}

function parseImageUrl(raw: string): URL | null {
  try {
    return new URL(raw.trim());
  } catch {
    return null;
  }
}

/** The last part of the address path, decoded; empty when it has none or is not valid UTF-8 escapes. */
function lastPathPart(url: URL) {
  const last = url.pathname.split("/").filter(Boolean).pop() ?? "";
  try {
    return decodeURIComponent(last);
  } catch {
    return "";
  }
}

// An SVG opened at its own address is a document on the site origin. Served
// as a sandboxed document with no script source it cannot run script, and
// nosniff keeps any image from being read as another type. As an <img>, an
// SVG never runs script anyway, so this changes nothing on the site's pages.
const IMAGE_SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
  "X-Content-Type-Options": "nosniff",
} as const;

function withImageHeaders(
  response: Response,
  cacheControl: Record<string, string>,
) {
  for (const [name, value] of Object.entries({
    ...cacheControl,
    ...IMAGE_SECURITY_HEADERS,
  })) {
    response.headers.set(name, value);
  }
  return response;
}

/**
 * Serves a stored image as-is.
 *
 * This used to hand the request to Cloudflare Image Resizing (`cdn-cgi/image`)
 * with `cf: { image }`. EdgeOne has no equivalent — their image processing
 * product has been discontinued — so every request now returns the original
 * bytes. Width/quality query parameters still arrive from older markup and are
 * simply ignored, which is why the route signature stopped taking the request.
 */
export async function handleImageRequest(key: string) {
  const object = await Storage.getObject(key);

  if (!object) {
    return withImageHeaders(
      new Response("Image not found", { status: 404 }),
      {},
    );
  }

  // The key carries its extension, and that is more trustworthy than the type
  // the store infers: an unknown key must not turn a JPEG into a download.
  const contentType =
    getContentTypeFromKey(key) ||
    object.contentType ||
    "application/octet-stream";

  const headers = new Headers();
  headers.set("Content-Type", contentType);
  if (object.etag) headers.set("ETag", object.etag);

  // The stored body is a stream on EdgeOne and a byte array locally; both are
  // valid bodies at runtime, but workers-types and Node's Response disagree
  // about what ReadableStream means, hence the cast.
  // A Media key keeps its address when its file is replaced, so browsers
  // revalidate while the edge holds a copy for a day — `media`, not `public`,
  // whose hour-long window was meaning every image re-read the store six times
  // more often than the policy intends.
  return withImageHeaders(
    new Response(object.body as unknown as BodyInit, { headers }),
    CACHE_CONTROL.media,
  );
}
