import { Request, Response } from "express";
import { RequestHandler } from "express";
import axios from "axios";
import crypto from "crypto";
import fs from "fs";
import FormData from "form-data";
import multer from "multer";
import logger from "../utils/logger";
import pool from "../config/database";
import logAudit from "../helpers/auditLogger";
import getClientIp from "../helpers/getClientIp";
import { createApiHeaders, fetchAdminAccessToken } from "../helpers/apiHelpers";

export const ORG_STORE_AUDIT_MODULE = "ORG_STORE_UPLOAD";

/**
 * One small table for this page, so it never has to query audit_logs (millions
 * of rows in prod). Every upload attempt gets a row:
 *   • SUCCESS rows    → the searchable asset library (by description / file /
 *                       org) and the "already uploaded" check (content_hash)
 * The file itself is never stored, only its URL and details. Every upload is
 * also written to audit_logs, for the audit trail.
 */
export const createOrgStoreUploadsTable = async () => {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS org_store_uploads (
        id BIGSERIAL PRIMARY KEY,
        user_id VARCHAR(255) NOT NULL,
        flow VARCHAR(20) NOT NULL,
        org_id VARCHAR(255),
        org_name TEXT,
        description TEXT,
        file_name TEXT,
        mime_type VARCHAR(255),
        file_size BIGINT,
        content_hash CHAR(64),
        url TEXT,
        target_user_id VARCHAR(255),
        status VARCHAR(20) NOT NULL,
        message TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_org_store_uploads_created_at
        ON org_store_uploads (created_at DESC);
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_org_store_uploads_org_id
        ON org_store_uploads (org_id);
    `);
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_org_store_uploads_content_hash
        ON org_store_uploads (content_hash);
    `);
    logger.info("✅ org_store_uploads table is ready!");
  } catch (error) {
    logger.error(`❌ Error creating org_store_uploads table: ${error}`);
    return;
  }

  await createOrgStoreSearchIndexes();
};

/**
 * Trigram indexes so the asset search (ILIKE '%term%' on description, file name
 * and org name) uses an index instead of scanning the table. They need the
 * pg_trgm extension, which needs elevated rights to enable, so the app never
 * enables it: a DBA runs `CREATE EXTENSION IF NOT EXISTS pg_trgm;` once, and the
 * indexes are created on the next start. Without it, search still works, just
 * without these indexes. Only successful uploads are searched, so only those
 * rows are indexed.
 */
const createOrgStoreSearchIndexes = async () => {
  try {
    const ext = await pool.query(
      `SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm'`
    );
    if (ext.rows.length === 0) {
      logger.info(
        "ℹ️ pg_trgm not enabled; org store search runs without trigram indexes"
      );
      return;
    }
    for (const column of ["description", "file_name", "org_name"]) {
      await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_org_store_uploads_${column}_trgm
          ON org_store_uploads USING gin (${column} gin_trgm_ops)
          WHERE status = 'SUCCESS';
      `);
    }
    logger.info("✅ org_store_uploads search indexes are ready!");
  } catch (error) {
    logger.error(`❌ Error creating org_store_uploads search indexes: ${error}`);
  }
};

const MAX_DESCRIPTION_LENGTH = 1000;

/** Org id from an org store URL: …/orgStore/<orgId>/<file>. */
const orgIdFromUrl = (url?: string | null): string | null =>
  url?.match(/\/orgStore\/([^/]+)\//)?.[1] || null;

/** Org names rarely change; cache lookups for the life of the process. */
const orgNameCache = new Map<string, string>();

const lookupOrgName = async (orgId: string): Promise<string | null> => {
  if (orgNameCache.has(orgId)) return orgNameCache.get(orgId)!;
  try {
    const base = (process.env.KONG_API_URL || "").replace(/\/+$/, "");
    const response = await axios.post(
      `${base}/api/org/v1/search`,
      { request: { filters: { id: orgId }, fields: ["orgName"], limit: 1 } },
      {
        headers: {
          "Content-Type": "application/json",
          Authorization: process.env.AUTHORIZATION || "",
        },
        timeout: 15000,
      }
    );
    const name: string | undefined =
      response.data?.result?.response?.content?.[0]?.orgName;
    if (name) orgNameCache.set(orgId, name);
    return name || null;
  } catch (err) {
    logger.warn(`Could not look up org name for ${orgId}: ${err}`);
    return null;
  }
};

/** Escapes LIKE wildcards so user text is matched literally. */
const escapeLike = (value: string) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

interface UploadOutcome {
  status: "SUCCESS" | "FAILURE";
  message: string;
  responsePayload: any;
  url?: string | null;
  /** The org the file was stored under, read from the returned URL. */
  orgId?: string | null;
  orgName?: string | null;
  /** SHA-256 of the file content, for the duplicate check. */
  contentHash?: string | null;
  /** For an upload to another org: the org user whose token was used. */
  targetUserId?: string | null;
}

/**
 * Records an upload attempt in org_store_uploads and audit_logs.
 * Best effort: a failed write is logged and never fails the upload.
 */
const recordUpload = async (
  auditBase: Parameters<typeof logAudit>[0] & { request_payload: any },
  outcome: UploadOutcome
) => {
  const req = auditBase.request_payload || {};
  try {
    await pool.query(
      `INSERT INTO org_store_uploads
         (user_id, flow, org_id, org_name, description, file_name, mime_type,
          file_size, content_hash, url, target_user_id, status, message)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        String(auditBase.user_id || ""),
        req.flow,
        outcome.orgId ?? null,
        outcome.orgName ?? null,
        req.description || null,
        req.fileName || null,
        req.mimeType || null,
        req.size ?? null,
        outcome.contentHash || null,
        outcome.url || null,
        outcome.targetUserId || null,
        outcome.status,
        outcome.message,
      ]
    );
  } catch (err) {
    logger.error("Failed to write org_store_uploads row: " + err);
  }
  try {
    await logAudit({
      ...auditBase,
      status: outcome.status,
      response_payload: outcome.responsePayload,
      message: outcome.message,
    });
  } catch (err) {
    logger.error("Failed to write org store upload audit log: " + err);
  }
};

/** Largest file accepted for upload. */
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024; // 500 MB

/**
 * Upstream call timeout. A 500 MB file is forwarded to the storage API after it
 * has been received, so allow plenty of time.
 */
const UPSTREAM_TIMEOUT_MS = 30 * 60 * 1000;

/** SHA-256 of a file on disk, read as a stream so large files are never held in memory. */
const hashFile = (path: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    fs.createReadStream(path)
      .on("error", reject)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolve(hash.digest("hex")));
  });

/** Removes multer's temporary file; never throws. */
const removeTempFile = (file?: { path?: string }) => {
  if (file?.path) {
    fs.promises.unlink(file.path).catch((err) => {
      logger.warn(`Could not remove temp upload ${file.path}: ${err}`);
    });
  }
};

/**
 * Transform GCS storage URLs in the API response to portal CDN URLs.
 * Replaces: https://storage.googleapis.com/<bucket>/  →  <KONG_API_URL>/content-store/
 *
 * This keeps the rest of the path (orgStore/<orgId>/file.png) intact.
 */
const transformResponseUrls = (data: any): any => {
  if (!data?.result?.url) return data;
  const raw: string = data.result.url;
  const gcsMatch = raw.match(
    /^https?:\/\/storage\.googleapis\.com\/[^/]+\/(.*)/
  );
  if (gcsMatch) {
    const base = (process.env.KONG_API_URL || "").replace(/\/+$/, "");
    data.result.url = `${base}/content-store/${gcsMatch[1]}`;
  }
  return data;
};

/** Org ids are opaque ids such as 01436840390191513629. */
const ORG_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** The org chosen for the upload, or null to upload to the user's own org. */
const requestedOrgId = (req: any): string | null => {
  const orgId = String(req.body?.orgId || "").trim();
  return orgId || null;
};

/** Thrown for a request that can be answered with a clear 4xx/502 message. */
class UploadRequestError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message);
    // The build targets ES5, where `instanceof` fails for Error subclasses
    // unless the prototype is set back explicitly.
    Object.setPrototypeOf(this, UploadRequestError.prototype);
  }
}

/**
 * Finds an active user of the org, whatever their role. The storage API stores
 * a file under the token user's org, so uploading with this user's token puts
 * the file under the chosen org.
 */
const findOrgUploader = async (
  orgId: string,
  sessionToken: string
): Promise<string> => {
  const base = (process.env.KONG_API_URL || "").replace(/\/+$/, "");
  const response = await axios.post(
    `${base}/api/private/user/v1/search`,
    {
      request: {
        filters: { status: 1, rootOrgId: orgId },
        fields: ["userId", "id", "rootOrgId"],
        limit: 20,
        offset: 0,
      },
    },
    { headers: createApiHeaders(sessionToken), timeout: 15000 }
  );
  const users: any[] = response.data?.result?.response?.content || [];
  const chosen = users.find((u) => u.rootOrgId === orgId && (u.userId || u.id));
  const userId: string | undefined = chosen?.userId || chosen?.id;
  if (!userId) {
    throw new UploadRequestError(
      422,
      "This organisation has no active users, so files cannot be uploaded for it."
    );
  }
  return userId;
};

/**
 * Gets an access token for another user through Keycloak token exchange:
 *   1. an admin token from fetchAdminAccessToken() (sunbird realm, the same
 *      call users / organisations / system-settings already use)
 *   2. exchanged in the sunbird realm for a token of `userId`
 *      (KEYCLOAK_CLIENT_ID needs the token-exchange / impersonation permission).
 * The token is only used for the upstream upload: never logged, stored or
 * returned to the client.
 */
const exchangeTokenForUser = async (userId: string): Promise<string> => {
  let adminToken: string | undefined;
  try {
    adminToken = await fetchAdminAccessToken();
  } catch (err: any) {
    const reason = err?.response?.data?.error_description || err?.response?.data?.error || err?.message;
    throw new UploadRequestError(502, `Could not get the admin token from Keycloak: ${reason}`);
  }
  if (!adminToken) {
    throw new UploadRequestError(502, "Keycloak returned no admin access token");
  }

  const base = (process.env.KONG_API_URL || "").replace(/\/+$/, "");
  const exchangeParams = new URLSearchParams();
  exchangeParams.append("client_id", process.env.KEYCLOAK_CLIENT_ID || "");
  exchangeParams.append("client_secret", process.env.KEYCLOAK_CLIENT_SECRET || "");
  exchangeParams.append("grant_type", "urn:ietf:params:oauth:grant-type:token-exchange");
  exchangeParams.append("requested_subject", userId);
  exchangeParams.append("subject_token", adminToken);
  exchangeParams.append("subject_token_type", "urn:ietf:params:oauth:token-type:access_token");
  let userToken: string | undefined;
  try {
    const exchangeRes = await axios.post(
      `${base}/auth/realms/sunbird/protocol/openid-connect/token`,
      exchangeParams,
      { headers: { "Content-Type": "application/x-www-form-urlencoded" }, timeout: 15000 }
    );
    userToken = exchangeRes.data?.access_token;
  } catch (err: any) {
    const reason = err?.response?.data?.error_description || err?.response?.data?.error || err?.message;
    throw new UploadRequestError(
      502,
      `Token exchange for the organisation's user failed: ${reason}`
    );
  }
  if (!userToken) {
    throw new UploadRequestError(502, "Keycloak returned no exchanged access token");
  }
  return userToken;
};

/**
 * Audit fields for an upload. With no orgId in the body the session user's
 * token is used (flow KB_ORG, the user's own org). With an orgId the upload is
 * made with the token of an active user of that org (flow OTHER_ORG).
 * Either way the org recorded is the one read from the returned URL.
 */
const buildAuditBase = (req: any) => {
  const targetOrgId = requestedOrgId(req);
  const flow = targetOrgId ? "OTHER_ORG" : "KB_ORG";
  return {
    user_id: req.headers["x-user-id"],
    module: ORG_STORE_AUDIT_MODULE,
    sub_module: flow,
    action: "UPLOAD",
    entity_id: req.file?.originalname || "",
    request_payload: {
      flow,
      fileName: req.file?.originalname,
      mimeType: req.file?.mimetype,
      size: req.file?.size,
      description: (req.body?.description || "").trim() || null,
      targetOrgId,
      targetOrgName: targetOrgId ? String(req.body?.orgName || "").trim() || null : null,
    },
    // audit_logs.jira_link is NOT NULL; uploads carry no JIRA link, so store "".
    jira_link: req.body?.jiraLink || "",
    ip_address: getClientIp(req),
    user_agent: (req.headers["user-agent"] as string) || null,
  };
};

/**
 * Error handler for the upload route's multer step (file too large, broken
 * multipart body, …): answers with JSON instead of Express's default HTML page
 * and records the failed attempt.
 */
export const handleUploadError = async (
  err: any,
  req: any,
  res: Response
) => {
  removeTempFile(req.file);
  const tooLarge = err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE";
  const errorResponse = {
    message: tooLarge
      ? `File is too large. The maximum size is ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB.`
      : `Upload could not be read: ${err?.message || err}`,
  };
  logger.warn(`Org store upload rejected: ${errorResponse.message}`);
  await recordUpload(buildAuditBase(req), {
    status: "FAILURE",
    responsePayload: errorResponse,
    message: errorResponse.message,
  });
  res.status(tooLarge ? 413 : 400).json(errorResponse);
};

/**
 * Upload an asset to the org store.
 * Calls:  POST <KONG_API_URL>/api/storage/orgStoreUpload
 *
 * The storage API stores the file under the token user's org. With no orgId in
 * the body the session user's token is used; with an orgId, the token of an
 * active user of that org, obtained by token exchange. The upload is recorded
 * against the org read from the returned URL (…/orgStore/<orgId>/…).
 */
export const uploadOrgStore: RequestHandler = async (req: any, res: Response) => {
  const auditBase = buildAuditBase(req);
  const targetOrgId = requestedOrgId(req);
  let targetUserId: string | null = null;
  let contentHash: string | null = null;

  try {
    if (!req.file) {
      const errorResponse = { message: "No file provided" };
      await recordUpload(auditBase, {
        status: "FAILURE",
        responsePayload: errorResponse,
        message: errorResponse.message,
      });
      res.status(400).json(errorResponse);
      return;
    }

    contentHash = await hashFile(req.file.path);

    const description: string = (req.body?.description || "").trim();
    if (!description || description.length > MAX_DESCRIPTION_LENGTH) {
      const errorResponse = {
        message: description
          ? `Description must be at most ${MAX_DESCRIPTION_LENGTH} characters`
          : "Description is required so the asset can be found later",
      };
      await recordUpload(auditBase, {
        status: "FAILURE",
        contentHash,
        responsePayload: errorResponse,
        message: errorResponse.message,
      });
      res.status(400).json(errorResponse);
      return;
    }

    let token: string = req.user.token;
    if (targetOrgId) {
      // Needs a working Keycloak admin login for the token exchange; off
      // unless switched on explicitly.
      if (process.env.ORG_STORE_OTHER_ORG_UPLOAD !== "true") {
        throw new UploadRequestError(
          403,
          "Uploading for another organisation is disabled. Files can only be uploaded to your own organisation."
        );
      }
      if (!ORG_ID_PATTERN.test(targetOrgId)) {
        throw new UploadRequestError(400, "Invalid organisation id");
      }
      targetUserId = await findOrgUploader(targetOrgId, token);
      token = await exchangeTokenForUser(targetUserId);
      logger.info(`Org store upload for org ${targetOrgId} as org user ${targetUserId}`);
    }

    const formData = new FormData();
    // Streamed from the temp file; knownLength lets form-data set Content-Length.
    formData.append("file", fs.createReadStream(req.file.path), {
      filename: req.file.originalname,
      contentType: req.file.mimetype,
      knownLength: req.file.size,
    });

    const base = (process.env.KONG_API_URL || "").replace(/\/+$/, "");
    const uploadUrl = `${base}/api/storage/orgStoreUpload`;

    logger.info(`Uploading asset to ${uploadUrl}`);

    const response = await axios.post(uploadUrl, formData, {
      headers: {
        ...formData.getHeaders(),
        "x-authenticated-user-token": token.trim(),
        Authorization: process.env.AUTHORIZATION || "",
      },
      timeout: UPSTREAM_TIMEOUT_MS,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
    });

    logger.info("Org store upload successful");
    const transformed = transformResponseUrls(response.data);
    const url: string | null = transformed?.result?.url || null;
    // The storage API decides the org (the token user's); read it from the URL.
    const orgId: string | null = orgIdFromUrl(url);
    const orgName: string | null = orgId ? await lookupOrgName(orgId) : null;

    // Should not happen; if it does, the record still shows where the file went.
    const orgMismatch = !!targetOrgId && orgId !== targetOrgId;
    if (orgMismatch) {
      logger.warn(
        `Org store upload for org ${targetOrgId} was stored under org ${orgId}`
      );
    }

    await recordUpload(auditBase, {
      status: "SUCCESS",
      responsePayload: transformed,
      message: `Uploaded ${req.file.originalname} to org store${
        orgMismatch ? ` (requested org ${targetOrgId}, stored under ${orgId})` : ""
      }`,
      url,
      orgId,
      orgName,
      contentHash,
      targetUserId,
    });

    res.status(200).json(
      orgMismatch
        ? {
            ...transformed,
            warning: `The file was stored under organisation ${orgId}, not the selected one.`,
          }
        : transformed
    );
  } catch (error: any) {
    // Never log the error object of a Keycloak call whole: its config holds secrets.
    const upstreamMessage =
      error.response?.data?.params?.errmsg ||
      error.response?.data?.error_description ||
      error.message;
    logger.error(`Error in org store upload: ${upstreamMessage}`);
    let statusCode: number;
    let errorResponse: any;
    if (error instanceof UploadRequestError) {
      statusCode = error.statusCode;
      errorResponse = { message: error.message };
    } else if (error.config?.url?.includes("/openid-connect/token")) {
      // Token exchange failed: a server set-up problem, not the user's.
      statusCode = 502;
      errorResponse = {
        message: "Could not get a token for the selected organisation's user",
        error: error.response?.data?.error_description || error.response?.data?.error,
      };
    } else if (error.response) {
      statusCode = error.response.status;
      errorResponse = { message: "Error from upload API", error: error.response.data };
    } else {
      statusCode = 500;
      errorResponse = { message: "Internal server error", error: error.message };
    }
    await recordUpload(auditBase, {
      status: "FAILURE",
      contentHash,
      targetUserId,
      responsePayload: errorResponse,
      message: `Failed to upload ${req.file?.originalname || "file"}: ${upstreamMessage}`,
    });
    res.status(statusCode).json(errorResponse);
  } finally {
    removeTempFile(req.file);
  }
};

const ASSET_COLUMNS = `a.id, a.org_id, a.org_name, a.description, a.file_name,
  a.mime_type, a.file_size, a.url, a.user_id AS uploaded_by, a.created_at,
  TRIM(CONCAT(u."firstName", ' ', u."lastName")) AS uploaded_by_name`;

/**
 * Search the asset library. Every filter is optional and they combine with AND:
 *   q       → description, file name or org name contains the text
 *   orgId   → org id contains the text
 *   orgName → org name contains the text
 * Newest first, paginated.
 */
export const searchOrgStoreAssets: RequestHandler = async (
  req: any,
  res: Response
) => {
  try {
    const page = Math.max(Number(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 100);
    const offset = (page - 1) * limit;
    const q = String(req.query.q || "").trim();
    const orgId = String(req.query.orgId || "").trim();
    const orgName = String(req.query.orgName || "").trim();

    // Only successful uploads have a URL worth reusing.
    const conditions: string[] = ["a.status = 'SUCCESS'", "a.url IS NOT NULL"];
    const values: any[] = [];
    if (q) {
      values.push(`%${escapeLike(q)}%`);
      const p = `$${values.length}`;
      conditions.push(
        `(a.description ILIKE ${p} OR a.file_name ILIKE ${p} OR a.org_name ILIKE ${p})`
      );
    }
    if (orgId) {
      values.push(`%${escapeLike(orgId)}%`);
      conditions.push(`a.org_id ILIKE $${values.length}`);
    }
    if (orgName) {
      values.push(`%${escapeLike(orgName)}%`);
      conditions.push(`a.org_name ILIKE $${values.length}`);
    }
    const where = `WHERE ${conditions.join(" AND ")}`;

    const countResult = await pool.query(
      `SELECT COUNT(*) AS total FROM org_store_uploads a ${where}`,
      values
    );
    const dataResult = await pool.query(
      `SELECT ${ASSET_COLUMNS}
       FROM org_store_uploads a
       LEFT JOIN users u ON u."userId" = a.user_id
       ${where}
       ORDER BY a.created_at DESC
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, limit, offset]
    );

    const total = parseInt(countResult.rows[0].total, 10);
    res.status(200).json({
      data: dataResult.rows,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error: any) {
    logger.error("Error searching org store assets: " + error);
    res.status(500).json({ message: "Failed to search assets" });
  }
};

/**
 * Assets whose file content matches the given SHA-256, so the client can warn
 * that a file was already uploaded and offer its URL instead.
 */
export const findOrgStoreAssetsByHash: RequestHandler = async (
  req: any,
  res: Response
) => {
  const hash = String(req.params.hash || "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hash)) {
    res.status(400).json({ message: "A SHA-256 hex hash is required" });
    return;
  }
  try {
    const result = await pool.query(
      `SELECT ${ASSET_COLUMNS}
       FROM org_store_uploads a
       LEFT JOIN users u ON u."userId" = a.user_id
       WHERE a.content_hash = $1 AND a.status = 'SUCCESS' AND a.url IS NOT NULL
       ORDER BY a.created_at DESC
       LIMIT 10`,
      [hash]
    );
    res.status(200).json({ data: result.rows });
  } catch (error: any) {
    logger.error("Error checking org store asset hash: " + error);
    res.status(500).json({ message: "Failed to check for duplicates" });
  }
};
