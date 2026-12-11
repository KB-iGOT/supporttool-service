import React, { useEffect, useState } from "react";
import { Box, Link, Typography } from "@mui/material";
import InsertDriveFileIcon from "@mui/icons-material/InsertDriveFile";

type PreviewKind =
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "html"
  | "text"
  | "other";

const TEXT_EXTENSIONS = [
  "txt", "csv", "json", "xml", "css", "js", "ts", "md", "log", "yaml", "yml",
];

/** Text bigger than this is not loaded into the page for preview. */
const MAX_TEXT_PREVIEW_BYTES = 512 * 1024;

const extensionOf = (name?: string) =>
  (name?.split("?")[0].split(".").pop() || "").toLowerCase();

export const getPreviewKind = (mimeType?: string, fileName?: string): PreviewKind => {
  const type = (mimeType || "").toLowerCase();
  const ext = extensionOf(fileName);

  if (type === "text/html" || ext === "html" || ext === "htm") return "html";
  if (type.startsWith("image/") || ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "ico"].includes(ext)) return "image";
  if (type.startsWith("video/") || ["mp4", "webm", "ogg", "mov"].includes(ext)) return "video";
  if (type.startsWith("audio/") || ["mp3", "wav", "m4a", "aac"].includes(ext)) return "audio";
  if (type === "application/pdf" || ext === "pdf") return "pdf";
  if (type.startsWith("text/") || type === "application/json" || TEXT_EXTENSIONS.includes(ext)) return "text";
  return "other";
};

interface FilePreviewProps {
  /** Object URL of a local file, or the uploaded asset's URL. */
  src: string;
  fileName?: string;
  mimeType?: string;
  /** The local file, when previewing before upload; used to read text/HTML. */
  file?: File | null;
  height?: number;
}

const frameSx = {
  width: "100%",
  border: "1px solid #e0e0e0",
  borderRadius: 1,
  display: "block",
  backgroundColor: "#fff",
};

/**
 * Renders a preview suited to the file type. HTML is shown in an iframe with an
 * empty `sandbox`, so it gets a unique origin and cannot run scripts, submit
 * forms or reach the support tool's session.
 */
export const FilePreview: React.FC<FilePreviewProps> = ({
  src,
  fileName,
  mimeType,
  file,
  height = 400,
}) => {
  const kind = getPreviewKind(mimeType, fileName);
  const [text, setText] = useState<string | null>(null);
  const [textTooLarge, setTextTooLarge] = useState(false);

  // Local text / HTML files are read so they can be shown inline (srcDoc / <pre>).
  useEffect(() => {
    setText(null);
    setTextTooLarge(false);
    if (!file || (kind !== "text" && kind !== "html")) return;
    if (file.size > MAX_TEXT_PREVIEW_BYTES) {
      setTextTooLarge(true);
      return;
    }
    let cancelled = false;
    file.text().then((t) => {
      if (!cancelled) setText(t);
    });
    return () => {
      cancelled = true;
    };
  }, [file, kind]);

  switch (kind) {
    case "image":
      return (
        <Box
          component="img"
          src={src}
          alt={fileName || "preview"}
          sx={{ ...frameSx, maxWidth: "100%", maxHeight: height, width: "auto" }}
        />
      );
    case "video":
      return (
        <Box component="video" src={src} controls sx={{ ...frameSx, maxHeight: height }} />
      );
    case "audio":
      return <Box component="audio" src={src} controls sx={{ width: "100%" }} />;
    case "pdf":
      return (
        <Box component="iframe" src={src} title={fileName || "PDF preview"} sx={{ ...frameSx, height }} />
      );
    case "html":
      // A local file is rendered from its text; an uploaded one from its URL.
      if (file && text !== null) {
        return (
          <Box component="iframe" sandbox="" srcDoc={text} title={fileName || "HTML preview"} sx={{ ...frameSx, height }} />
        );
      }
      if (!file) {
        return (
          <Box component="iframe" sandbox="" src={src} title={fileName || "HTML preview"} sx={{ ...frameSx, height }} />
        );
      }
      break;
    case "text":
      if (file && text !== null) {
        return (
          <Box
            component="pre"
            sx={{ ...frameSx, p: 1.5, m: 0, maxHeight: height, overflow: "auto", fontSize: "0.75rem", whiteSpace: "pre-wrap", wordBreak: "break-word" }}
          >
            {text}
          </Box>
        );
      }
      if (!file) {
        return (
          <Box component="iframe" sandbox="" src={src} title={fileName || "Text preview"} sx={{ ...frameSx, height }} />
        );
      }
      break;
  }

  // No inline preview: unknown type, or a text/HTML file too large to load.
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1, p: 2, border: "1px solid #e0e0e0", borderRadius: 1 }}>
      <InsertDriveFileIcon color="action" />
      <Box>
        <Typography variant="body2">{fileName}</Typography>
        <Typography variant="caption" color="text.secondary">
          {textTooLarge
            ? "File is too large to preview here."
            : "Preview is not available for this file type."}{" "}
          {!file && (
            <Link href={src} target="_blank" rel="noreferrer">
              Open file
            </Link>
          )}
        </Typography>
      </Box>
    </Box>
  );
};

export default FilePreview;
