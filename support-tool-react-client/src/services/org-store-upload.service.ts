import apiClient from "./apiClient";

/** Details sent with an upload; recorded in the audit log and asset library. */
export interface OrgStoreUploadTarget {
  /** What the file is; required, and what the asset library is searched by. */
  description: string;
  /**
   * Org to upload for. Omit for the logged-in user's own org. With an org,
   * the server uploads as an active user of that org (token exchange),
   * so the file is stored under that org.
   */
  orgId?: string;
  /** Name of orgId, for the audit log only. */
  orgName?: string;
}

/** Optional asset-library filters; they combine with AND. */
export interface OrgStoreAssetFilters {
  /** Matches description, file name or org name. */
  q?: string;
  /** Org id contains this text. */
  orgId?: string;
  /** Org name contains this text. */
  orgName?: string;
}

/** A successful upload, as returned by the asset search (org_store_uploads). */
export interface OrgStoreAsset {
  id: number;
  org_id: string | null;
  org_name: string | null;
  description: string;
  file_name: string | null;
  mime_type: string | null;
  /** BIGINT columns arrive from pg as strings. */
  file_size: number | string | null;
  url: string;
  uploaded_by: string;
  uploaded_by_name?: string;
  created_at: string;
}

export interface OrgStorePagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export const orgStoreUploadService = {
  /**
   * Upload asset to the org store: under target.orgId when given, otherwise
   * under the logged-in user's organisation.
   */
  upload: async (
    file: File,
    target: OrgStoreUploadTarget,
    /** Called with 0–100 as the file is sent to the support-tool server. */
    onProgress?: (percent: number) => void
  ): Promise<any> => {
    const formData = new FormData();
    // Text fields go before the file so multer has parsed them by the time
    // the file arrives.
    formData.append("description", target.description);
    if (target.orgId) {
      formData.append("orgId", target.orgId);
      if (target.orgName) formData.append("orgName", target.orgName);
    }
    formData.append("file", file);
    const response = await apiClient.post("/org-store-upload/upload", formData, {
      headers: { "Content-Type": "multipart/form-data" },
      onUploadProgress: (e) => {
        if (onProgress && e.total) onProgress(Math.round((e.loaded / e.total) * 100));
      },
    });
    return response.data;
  },

  /**
   * Search the asset library. Each filter is optional.
   */
  searchAssets: async (
    filters: OrgStoreAssetFilters,
    page: number = 1,
    limit: number = 10
  ): Promise<{ data: OrgStoreAsset[]; pagination: OrgStorePagination }> => {
    const response = await apiClient.get("/org-store-upload/assets", {
      params: {
        q: filters.q || undefined,
        orgId: filters.orgId || undefined,
        orgName: filters.orgName || undefined,
        page,
        limit,
      },
    });
    return response.data;
  },

  /**
   * Assets already uploaded with exactly this file content (SHA-256 hex).
   */
  findAssetsByHash: async (hash: string): Promise<{ data: OrgStoreAsset[] }> => {
    const response = await apiClient.get(
      `/org-store-upload/assets/by-hash/${hash}`
    );
    return response.data;
  },
};
