import React, { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Box,
  Card,
  CardContent,
  IconButton,
  InputAdornment,
  LinearProgress,
  Link,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import InsertDriveFileIcon from "@mui/icons-material/InsertDriveFile";
import {
  orgStoreUploadService,
  OrgStoreAsset,
} from "../../services/org-store-upload.service";
import { useDebounce } from "../../hooks/useDebounce";
import { getPreviewKind } from "./FilePreview";

const formatSize = (value: number | string | null) => {
  if (value === null || value === undefined || value === "") return "-";
  const bytes = Number(value);
  return bytes < 1024 * 1024
    ? `${(bytes / 1024).toFixed(1)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/**
 * Web Crypto can only hash a file it has read fully into memory, so the
 * duplicate check is skipped above this size to keep the browser responsive.
 */
const MAX_HASH_BYTES = 200 * 1024 * 1024;

/**
 * SHA-256 of a file as lowercase hex; null where Web Crypto is unavailable
 * (non-HTTPS) or the file is too large to hash in the browser.
 */
export const sha256OfFile = async (file: File): Promise<string | null> => {
  if (!window.crypto?.subtle || file.size > MAX_HASH_BYTES) return null;
  const digest = await window.crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
};

const CopyUrlButton: React.FC<{ url: string }> = ({ url }) => {
  const [copied, setCopied] = useState(false);
  return (
    <Tooltip title={copied ? "Copied!" : "Copy URL"}>
      <IconButton
        size="small"
        onClick={() => {
          navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        <ContentCopyIcon fontSize="inherit" />
      </IconButton>
    </Tooltip>
  );
};

/** Small thumbnail for images; a file icon for everything else. */
const AssetThumb: React.FC<{ asset: OrgStoreAsset }> = ({ asset }) =>
  getPreviewKind(asset.mime_type || undefined, asset.file_name || asset.url) === "image" ? (
    <Box
      component="img"
      src={asset.url}
      alt={asset.description}
      loading="lazy"
      sx={{ width: 48, height: 48, objectFit: "cover", borderRadius: 1, border: "1px solid #e0e0e0" }}
    />
  ) : (
    <Box sx={{ width: 48, height: 48, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 1, border: "1px solid #e0e0e0" }}>
      <InsertDriveFileIcon color="action" />
    </Box>
  );

const UrlCell: React.FC<{ url: string }> = ({ url }) => (
  <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
    <Link href={url} target="_blank" rel="noreferrer" sx={{ wordBreak: "break-all", fontSize: "0.8rem" }}>
      {url}
    </Link>
    <CopyUrlButton url={url} />
  </Box>
);

/**
 * Shown after a file is picked when the exact same file content is already in
 * the library, so the existing URL can be reused instead of uploading again.
 */
export const ExistingAssetNotice: React.FC<{ assets: OrgStoreAsset[] }> = ({ assets }) => {
  if (assets.length === 0) return null;
  return (
    <Alert severity="info" sx={{ mt: 2 }}>
      <Typography variant="body2" fontWeight={500} gutterBottom>
        This file has already been uploaded. You can reuse its URL instead of uploading it again.
      </Typography>
      {assets.map((a) => (
        <Box key={a.id} sx={{ mt: 1 }}>
          <Typography variant="caption" color="text.secondary" component="div">
            "{a.description}" · {a.org_name || a.org_id || "Unknown org"} ·{" "}
            {new Date(a.created_at).toLocaleString()}
          </Typography>
          <UrlCell url={a.url} />
        </Box>
      ))}
    </Alert>
  );
};

/**
 * Search previously uploaded assets by description, file name or org name, and
 * copy the URL of one that already exists.
 */
export const AssetLibrary: React.FC<{ refreshKey?: number }> = ({ refreshKey }) => {
  const [query, setQuery] = useState("");
  const [orgIdFilter, setOrgIdFilter] = useState("");
  const [orgNameFilter, setOrgNameFilter] = useState("");
  const debouncedQuery = useDebounce(query.trim(), 400);
  const debouncedOrgId = useDebounce(orgIdFilter.trim(), 400);
  const debouncedOrgName = useDebounce(orgNameFilter.trim(), 400);
  const [rows, setRows] = useState<OrgStoreAsset[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasFilters = Boolean(debouncedQuery || debouncedOrgId || debouncedOrgName);

  // A new search starts from the first page.
  useEffect(() => setPage(0), [debouncedQuery, debouncedOrgId, debouncedOrgName]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await orgStoreUploadService.searchAssets(
        { q: debouncedQuery, orgId: debouncedOrgId, orgName: debouncedOrgName },
        page + 1,
        rowsPerPage
      );
      setRows(res.data || []);
      setTotal(res.pagination?.total || 0);
    } catch (err: any) {
      setError(err?.response?.data?.message || "Failed to search assets");
    } finally {
      setLoading(false);
    }
  }, [debouncedQuery, debouncedOrgId, debouncedOrgName, page, rowsPerPage]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  return (
    <Card elevation={2} sx={{ mb: 3 }}>
      <CardContent>
        <Typography variant="subtitle1" fontWeight={500}>
          Search Uploaded Assets
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Check whether an asset is already in the org store before uploading it again. Search by
          description or file name, filter by organisation ID or name, then copy the URL.
        </Typography>

        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1.5, mb: 1 }}>
          <TextField
            size="small"
            placeholder="e.g. independence day banner, logo, certificate template…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchIcon fontSize="small" />
                </InputAdornment>
              ),
            }}
            sx={{ flex: "2 1 280px" }}
          />
          <TextField
            size="small"
            label="Org ID"
            value={orgIdFilter}
            onChange={(e) => setOrgIdFilter(e.target.value)}
            sx={{ flex: "1 1 180px" }}
          />
          <TextField
            size="small"
            label="Org name"
            value={orgNameFilter}
            onChange={(e) => setOrgNameFilter(e.target.value)}
            sx={{ flex: "1 1 180px" }}
          />
        </Box>

        {loading && <LinearProgress sx={{ mb: 1 }} />}
        {error && <Alert severity="error" sx={{ mb: 1 }}>{error}</Alert>}

        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell />
                <TableCell>Description</TableCell>
                <TableCell>File</TableCell>
                <TableCell>Organisation</TableCell>
                <TableCell>Uploaded</TableCell>
                <TableCell>URL</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {!loading && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} align="center">
                    <Typography variant="body2" color="text.secondary">
                      {hasFilters ? "No assets match these filters." : "No assets uploaded yet."}
                    </Typography>
                  </TableCell>
                </TableRow>
              )}
              {rows.map((a) => (
                <TableRow key={a.id} hover>
                  <TableCell sx={{ width: 64 }}>
                    <AssetThumb asset={a} />
                  </TableCell>
                  <TableCell sx={{ maxWidth: 280 }}>
                    <Typography variant="body2" sx={{ wordBreak: "break-word" }}>{a.description}</Typography>
                  </TableCell>
                  <TableCell sx={{ maxWidth: 200 }}>
                    <Typography variant="body2" sx={{ wordBreak: "break-all" }}>{a.file_name || "-"}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {a.mime_type || "-"} · {formatSize(a.file_size)}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2">{a.org_name || "-"}</Typography>
                    {a.org_id && (
                      <Typography variant="caption" color="text.secondary">{a.org_id}</Typography>
                    )}
                  </TableCell>
                  <TableCell sx={{ whiteSpace: "nowrap" }}>
                    <Typography variant="body2">{new Date(a.created_at).toLocaleDateString()}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {a.uploaded_by_name || a.uploaded_by}
                    </Typography>
                  </TableCell>
                  <TableCell sx={{ maxWidth: 300 }}>
                    <Box sx={{ display: "flex", alignItems: "center" }}>
                      <UrlCell url={a.url} />
                      <Tooltip title="Open">
                        <IconButton size="small" href={a.url} target="_blank" rel="noreferrer">
                          <OpenInNewIcon fontSize="inherit" />
                        </IconButton>
                      </Tooltip>
                    </Box>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>

        <TablePagination
          component="div"
          count={total}
          page={page}
          onPageChange={(_, p) => setPage(p)}
          rowsPerPage={rowsPerPage}
          onRowsPerPageChange={(e) => {
            setRowsPerPage(parseInt(e.target.value, 10));
            setPage(0);
          }}
          rowsPerPageOptions={[10, 25, 50]}
        />
      </CardContent>
    </Card>
  );
};

export default AssetLibrary;
