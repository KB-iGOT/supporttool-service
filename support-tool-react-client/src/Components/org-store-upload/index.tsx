import React, { useState, useRef, useContext, useEffect } from "react";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  IconButton,
  LinearProgress,
  Paper,
  Snackbar,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import CloudUploadIcon from "@mui/icons-material/CloudUpload";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import DeleteIcon from "@mui/icons-material/Delete";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import {
  orgStoreUploadService,
  OrgStoreAsset,
} from "../../services/org-store-upload.service";
import { AppContext } from "../../Context/AppContext";
import { appContextType } from "../../types";
import { FilePreview } from "./FilePreview";
import { AssetLibrary, ExistingAssetNotice, sha256OfFile } from "./AssetLibrary";
import { OrgOption, OrgPicker } from "./OrgPicker";

/**
 * Uploading for another organisation needs a Keycloak admin login on the
 * server (token exchange), which is not available yet. Off until it is; the
 * server refuses an orgId too unless ORG_STORE_OTHER_ORG_UPLOAD=true.
 */
const OTHER_ORG_UPLOAD_ENABLED = false;

const MAX_DESCRIPTION_LENGTH = 1000;

/** Must match MAX_UPLOAD_BYTES on the server. */
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024; // 500 MB

/** Progress while sending; at 100% the server is still passing the file to the org store. */
const UploadProgress: React.FC<{ percent: number }> = ({ percent }) => (
  <Box sx={{ mt: 2 }}>
    <LinearProgress variant={percent < 100 ? "determinate" : "indeterminate"} value={percent} />
    <Typography variant="caption" color="text.secondary">
      {percent < 100
        ? `Uploading… ${percent}%`
        : "Upload received, saving to the org store… (large files can take a few minutes)"}
    </Typography>
  </Box>
);

/** Required text describing the asset; the asset library is searched by it. */
const DescriptionField: React.FC<{
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}> = ({ value, onChange, disabled }) => (
  <TextField
    fullWidth
    required
    multiline
    minRows={2}
    label="Description"
    placeholder="What is this file? e.g. Independence Day 2026 banner for the home page"
    helperText={`Used to find this asset later in "Search Uploaded Assets". ${value.length}/${MAX_DESCRIPTION_LENGTH}`}
    value={value}
    disabled={disabled}
    onChange={(e) => onChange(e.target.value.slice(0, MAX_DESCRIPTION_LENGTH))}
    sx={{ mt: 2 }}
  />
);

/** modules.url of this page; its role permissions decide who may upload. */
const MODULE_URL = "/org-store-upload";

// ─── Types ────────────────────────────────────────────────────────────────────

interface UploadResult {
  [key: string]: any;
}

// ─── File picker ──────────────────────────────────────────────────────────────

interface FilePickerProps {
  file: File | null;
  previewUrl: string | null;
  onFileSelect: (file: File) => void;
  onClear: () => void;
  disabled?: boolean;
}

const FilePicker: React.FC<FilePickerProps> = ({
  file,
  previewUrl,
  onFileSelect,
  onClear,
  disabled = false,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    if (disabled) return;
    const dropped = e.dataTransfer.files[0];
    if (dropped) onFileSelect(dropped);
  };

  return (
    <Box>
      <Paper
        variant="outlined"
        sx={{
          p: 3,
          textAlign: "center",
          cursor: disabled ? "not-allowed" : "pointer",
          opacity: disabled ? 0.6 : 1,
          border: dragging ? "2px dashed #1976d2" : "2px dashed #ccc",
          backgroundColor: dragging ? "#e3f2fd" : "#fafafa",
          borderRadius: 2,
          transition: "all 0.2s",
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        onClick={() => {
          if (!disabled) inputRef.current?.click();
        }}
      >
        <CloudUploadIcon
          sx={{ fontSize: 48, color: "text.secondary", mb: 1 }}
        />
        <Typography variant="body1" color="text.secondary">
          {file ? file.name : "Drag & drop a file here, or click to select"}
        </Typography>
        {!file && (
          <Typography variant="caption" color="text.secondary">
            Any file type (images, PDF, video, audio, HTML, documents…) up to 500 MB
          </Typography>
        )}
        {file && (
          <Typography variant="caption" color="text.secondary">
            {(file.size / 1024).toFixed(1)} KB · {file.type || "unknown type"}
          </Typography>
        )}
        <input
          ref={inputRef}
          type="file"
          hidden
          disabled={disabled}
          onChange={(e) => {
            const selected = e.target.files?.[0];
            if (selected) onFileSelect(selected);
            // Allow picking the same file again after clearing it.
            e.target.value = "";
          }}
        />
      </Paper>

      {previewUrl && file && (
        <Box sx={{ mt: 2 }}>
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              mb: 1,
            }}
          >
            <Typography variant="subtitle2">Preview</Typography>
            <Tooltip title="Remove file">
              <IconButton size="small" onClick={onClear}>
                <DeleteIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </Box>
          <FilePreview
            src={previewUrl}
            file={file}
            fileName={file.name}
            mimeType={file.type}
          />
        </Box>
      )}
    </Box>
  );
};

// ─── Upload result display ────────────────────────────────────────────────────

const UploadResultDisplay: React.FC<{
  result: UploadResult;
  label?: string;
  fileName?: string;
  mimeType?: string;
}> = ({ result, label, fileName, mimeType }) => {
  const url = result?.result?.url || result?.url || "";
  const [showRaw, setShowRaw] = useState(false);
  return (
    <Box sx={{ mt: 3 }}>
      <Alert severity="success" icon={<CheckCircleOutlineIcon />} sx={{ mb: 1 }}>
        {label || "Upload successful!"}
      </Alert>
      {url && (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
          <Typography variant="body2" sx={{ wordBreak: "break-all" }}>
            <strong>URL: </strong>
            <a href={url} target="_blank" rel="noreferrer">
              {url}
            </a>
          </Typography>
          <Tooltip title="Copy URL">
            <IconButton
              size="small"
              onClick={() => navigator.clipboard.writeText(url)}
            >
              <ContentCopyIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        </Box>
      )}
      {url && (
        <Box sx={{ mt: 2 }}>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            Uploaded asset preview
          </Typography>
          <FilePreview src={url} fileName={fileName || url} mimeType={mimeType} />
        </Box>
      )}
      <Button size="small" sx={{ mt: 1 }} onClick={() => setShowRaw((v) => !v)}>
        {showRaw ? "Hide raw response" : "Show raw response"}
      </Button>
      {showRaw && (
        <Box
          component="pre"
          sx={{
            p: 1.5,
            background: "#f5f5f5",
            borderRadius: 1,
            fontSize: "0.75rem",
            overflowX: "auto",
          }}
        >
          {JSON.stringify(result, null, 2)}
        </Box>
      )}
    </Box>
  );
};// ═══════════════════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ═══════════════════════════════════════════════════════════════════════════════

export const OrgStoreUpload: React.FC = () => {
  const { checkPermissions, user } = useContext(AppContext) as appContextType;
  const { canWrite } = checkPermissions(MODULE_URL);
  // Bumped after every upload attempt so the asset library reloads.
  const [assetsRefreshKey, setAssetsRefreshKey] = useState(0);

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [description, setDescription] = useState("");
  const [existing, setExisting] = useState<OrgStoreAsset[]>([]);
  // Empty: upload to the user's own org.
  const [selectedOrg, setSelectedOrg] = useState<OrgOption | null>(null);

  // ── Snackbar ──
  const [snackbar, setSnackbar] = useState<{
    open: boolean;
    message: string;
    severity: "success" | "error" | "info";
  }>({ open: false, message: "", severity: "info" });

  const showSnackbar = (
    message: string,
    severity: "success" | "error" | "info" = "info"
  ) => setSnackbar({ open: true, message, severity });

  // ─── File helpers ─────────────────────────────────────────────────────────

  // Release each object URL once it is replaced or the page unmounts.
  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  // The file currently being checked, so a slow lookup for a file that has
  // since been replaced cannot overwrite the newer result.
  const latestCheck = useRef<File | null>(null);

  /** Looks the file up by content hash; a match means it was already uploaded. */
  const checkAlreadyUploaded = async (selected: File) => {
    latestCheck.current = selected;
    setExisting([]);
    try {
      const hash = await sha256OfFile(selected);
      if (!hash) return;
      const res = await orgStoreUploadService.findAssetsByHash(hash);
      if (latestCheck.current === selected) setExisting(res.data || []);
    } catch {
      // The duplicate check is a convenience; never block the upload on it.
    }
  };

  /** Rejects files over the limit before anything is sent. */
  const isWithinSizeLimit = (selected: File) => {
    if (selected.size <= MAX_UPLOAD_BYTES) return true;
    showSnackbar(
      `${selected.name} is ${(selected.size / (1024 * 1024)).toFixed(0)} MB. The maximum is ${
        MAX_UPLOAD_BYTES / (1024 * 1024)
      } MB.`,
      "error"
    );
    return false;
  };

  const handleFileSelect = (selected: File) => {
    if (!isWithinSizeLimit(selected)) return;
    setFile(selected);
    setPreview(URL.createObjectURL(selected));
    setResult(null);
    checkAlreadyUploaded(selected);
  };

  const clearFile = () => {
    setFile(null);
    setPreview(null);
    setResult(null);
    setExisting([]);
    latestCheck.current = null;
  };

  // ─── Upload ───────────────────────────────────────────────────────────────

  const handleUpload = async () => {
    if (!canWrite) {
      showSnackbar("You do not have write access to upload", "error");
      return;
    }
    if (!file) {
      showSnackbar("Please select a file first", "error");
      return;
    }
    if (!description.trim()) {
      showSnackbar("Please add a description", "error");
      return;
    }
    setUploading(true);
    setProgress(0);
    setResult(null);
    try {
      const uploaded = await orgStoreUploadService.upload(
        file,
        {
          description: description.trim(),
          orgId: selectedOrg?.identifier,
          orgName: selectedOrg?.orgName,
        },
        setProgress
      );
      setResult(uploaded);
      setDescription("");
      setExisting([]);
      if (uploaded?.warning) {
        showSnackbar(uploaded.warning, "error");
      } else {
        showSnackbar(
          selectedOrg
            ? `File uploaded successfully for ${selectedOrg.orgName}!`
            : "File uploaded successfully!",
          "success"
        );
      }
    } catch (err: any) {
      showSnackbar(
        err?.response?.data?.message || err?.message || "Upload failed",
        "error"
      );
    } finally {
      setUploading(false);
      setAssetsRefreshKey((k) => k + 1);
    }
  };

  // ─────────────────────────────────────────────────────────────────────────

  return (
    <Box sx={{ p: 3 }}>
      <Typography variant="h5" fontWeight={600} gutterBottom>
        Org Store Upload
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        {OTHER_ORG_UPLOAD_ENABLED
          ? "Upload assets to the organisation store, under your own organisation or under one you choose."
          : "Upload assets to the organisation store, under your own organisation."}
      </Typography>

      <AssetLibrary refreshKey={assetsRefreshKey} />

      <Card elevation={2}>
        <CardContent sx={{ p: 3 }}>
          <Typography variant="subtitle1" fontWeight={500} gutterBottom>
            Upload Asset
          </Typography>
          {OTHER_ORG_UPLOAD_ENABLED && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Leave the organisation empty to store the file under your own
              organisation. For another organisation, the file is uploaded on
              behalf of one of its active users, so it is stored
              under that organisation.
            </Typography>
          )}

          {!canWrite && (
            <Alert severity="info" sx={{ mb: 2 }}>
              You have read-only access to Org Store Upload. Ask an administrator
              for write access to upload files.
            </Alert>
          )}

          {canWrite && !OTHER_ORG_UPLOAD_ENABLED && (
            <Alert severity="info" sx={{ mb: 2 }}>
              Files are uploaded under the organisation of the logged-in user
              {user?.name ? ` (${user.name})` : ""}. The file link will contain
              that organisation's ID. Uploading for another organisation is not
              available yet.
            </Alert>
          )}

          {OTHER_ORG_UPLOAD_ENABLED && (
            <Box sx={{ mb: 2 }}>
              <OrgPicker
                value={selectedOrg}
                disabled={!canWrite || uploading}
                onChange={(org) => {
                  setSelectedOrg(org);
                  setResult(null);
                }}
                onError={(message) => showSnackbar(message, "error")}
              />
            </Box>
          )}

          <FilePicker
            file={file}
            previewUrl={preview}
            disabled={!canWrite || uploading}
            onFileSelect={handleFileSelect}
            onClear={clearFile}
          />

          <ExistingAssetNotice assets={existing} />

          <DescriptionField
            value={description}
            onChange={setDescription}
            disabled={!canWrite || uploading}
          />

          <Box sx={{ mt: 3, display: "flex", alignItems: "center", gap: 2 }}>
            <Button
              variant="contained"
              startIcon={
                uploading ? (
                  <CircularProgress size={18} color="inherit" />
                ) : (
                  <CloudUploadIcon />
                )
              }
              disabled={!canWrite || !file || !description.trim() || uploading}
              onClick={handleUpload}
            >
              {uploading ? "Uploading…" : "Upload"}
            </Button>
          </Box>

          {uploading && <UploadProgress percent={progress} />}

          {result && (
            <UploadResultDisplay
              result={result}
              fileName={file?.name}
              mimeType={file?.type}
            />
          )}
        </CardContent>
      </Card>

      {/* Snackbar */}
      <Snackbar
        open={snackbar.open}
        autoHideDuration={5000}
        onClose={() => setSnackbar((s) => ({ ...s, open: false }))}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
      >
        <Alert
          onClose={() => setSnackbar((s) => ({ ...s, open: false }))}
          severity={snackbar.severity}
          variant="filled"
          sx={{ width: "100%" }}
        >
          {snackbar.message}
        </Alert>
      </Snackbar>
    </Box>
  );
};

export default OrgStoreUpload;
