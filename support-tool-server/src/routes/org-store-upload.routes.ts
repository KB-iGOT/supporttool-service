import express from "express";
import multer from "multer";
import os from "os";
import { userSession } from "../helpers/authHelper";
import { requireModulePermission } from "../helpers/modulePermission";
import {
  uploadOrgStore,
  handleUploadError,
  MAX_UPLOAD_BYTES,
  searchOrgStoreAssets,
  findOrgStoreAssetsByHash,
} from "../controllers/org-store-upload.controller";

const OrgStoreUploadRoutes = express.Router();

// modules.url of this page; role_permissions on it decide who may read / upload.
const MODULE_URL = "/org-store-upload";

// Any file type is accepted (images, PDF, video, HTML, …); only size is capped.
// Files go to a temp file on disk, not memory, so several large uploads at
// once cannot exhaust the server's RAM. The controller deletes the temp file.
const upload = multer({
  storage: multer.diskStorage({ destination: os.tmpdir() }),
  limits: {
    fileSize: MAX_UPLOAD_BYTES, // 500 MB
  },
});

/** Runs multer and turns its errors (e.g. file too large) into a JSON response. */
const receiveFile: express.RequestHandler = (req, res, next) => {
  upload.single("file")(req, res, (err: any) => {
    if (err) {
      handleUploadError(err, req, res);
      return;
    }
    next();
  });
};

// Upload asset with the session token (stored under the session user's org)
OrgStoreUploadRoutes.route("/upload").post(
  userSession,
  requireModulePermission(MODULE_URL, "write"),
  receiveFile,
  uploadOrgStore
);

// Asset library: search uploaded assets by description / file name / org
OrgStoreUploadRoutes.route("/assets").get(
  userSession,
  requireModulePermission(MODULE_URL, "read"),
  searchOrgStoreAssets
);

// Asset library: find assets with identical file content (duplicate check)
OrgStoreUploadRoutes.route("/assets/by-hash/:hash").get(
  userSession,
  requireModulePermission(MODULE_URL, "read"),
  findOrgStoreAssetsByHash
);

export default OrgStoreUploadRoutes;
