import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Autocomplete,
  Box,
  CircularProgress,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  TextField,
  Typography,
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import { organisationService } from "../../services/organisations.service";

export interface OrgOption {
  identifier: string;
  orgName: string;
}

type OrgSearchType = "name" | "id";

const toOrgOption = (o: any): OrgOption => ({
  identifier: o.identifier || o.id,
  orgName: o.orgName || o.name || o.identifier || o.id,
});

interface OrgPickerProps {
  value: OrgOption | null;
  onChange: (org: OrgOption | null) => void;
  disabled?: boolean;
  onError?: (message: string) => void;
}

/**
 * Organisation search by name or by ID (same request shapes as the
 * organisation list page). Leaving it empty means the user's own org.
 */
export const OrgPicker: React.FC<OrgPickerProps> = ({
  value,
  onChange,
  disabled,
  onError,
}) => {
  const [searchType, setSearchType] = useState<OrgSearchType>("name");
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<OrgOption[]>([]);
  const [loading, setLoading] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The search the latest request ran for, so a slow older response is ignored.
  const latestSearch = useRef("");
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const searchOrganisations = useCallback(
    (input: string, type: OrgSearchType) => {
      const query = input.trim();
      if (timer.current) clearTimeout(timer.current);
      if (query.length < (type === "name" ? 2 : 1)) {
        latestSearch.current = "";
        setOptions([]);
        setLoading(false);
        return;
      }
      const key = `${type}:${query}`;
      timer.current = setTimeout(async () => {
        latestSearch.current = key;
        setLoading(true);
        const filters: Record<string, unknown> =
          type === "id" ? { identifier: query } : { status: 1 };
        try {
          const res = await organisationService.fetchOrganisationsData({
            request: {
              filters,
              ...(type === "name" ? { query } : {}),
              limit: 20,
              offset: 0,
            },
          });
          if (latestSearch.current !== key) return;
          const content: any[] = res?.result?.response?.content || [];
          setOptions(content.map(toOrgOption).filter((o) => !!o.identifier));
        } catch (err) {
          if (latestSearch.current !== key) return;
          console.error("Organisation search failed:", err);
          setOptions([]);
          onErrorRef.current?.("Failed to search organisations");
        } finally {
          if (latestSearch.current === key) setLoading(false);
        }
      }, 400);
    },
    []
  );

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  return (
    <Box sx={{ display: "flex", gap: 1.5 }}>
      <FormControl size="small" sx={{ minWidth: 120 }}>
        <InputLabel id="org-search-type-label">Search By</InputLabel>
        <Select
          labelId="org-search-type-label"
          value={searchType}
          label="Search By"
          disabled={disabled}
          onChange={(e) => {
            const type = e.target.value as OrgSearchType;
            setSearchType(type);
            // Re-run the typed text in the new mode
            if (!value) searchOrganisations(search, type);
          }}
        >
          <MenuItem value="name">Name</MenuItem>
          <MenuItem value="id">ID</MenuItem>
        </Select>
      </FormControl>
      <Autocomplete
        sx={{ flex: 1 }}
        disabled={disabled}
        options={options}
        loading={loading}
        filterOptions={(x) => x}
        value={value}
        getOptionLabel={(o) => o.orgName}
        isOptionEqualToValue={(a, b) => a.identifier === b.identifier}
        noOptionsText={
          searchType === "id"
            ? search.trim()
              ? "No organisation with this ID"
              : "Enter the organisation ID"
            : search.trim().length < 2
            ? "Type at least 2 characters"
            : "No organisations found"
        }
        inputValue={search}
        onInputChange={(_, val, reason) => {
          setSearch(val);
          if (reason === "input") searchOrganisations(val, searchType);
        }}
        onChange={(_, val) => onChange(val)}
        renderOption={(props, o) => (
          <li {...props} key={o.identifier}>
            <Box>
              <Typography variant="body2">{o.orgName}</Typography>
              <Typography variant="caption" color="text.secondary">
                ID: {o.identifier}
              </Typography>
            </Box>
          </li>
        )}
        renderInput={(params) => (
          <TextField
            {...params}
            label={
              searchType === "name"
                ? "Organisation (leave empty for your own)"
                : "Organisation ID (leave empty for your own)"
            }
            size="small"
            InputProps={{
              ...params.InputProps,
              startAdornment: (
                <>
                  <SearchIcon
                    fontSize="small"
                    sx={{ mr: 0.5, color: "text.secondary" }}
                  />
                  {params.InputProps.startAdornment}
                </>
              ),
              endAdornment: (
                <>
                  {loading ? <CircularProgress size={16} /> : null}
                  {params.InputProps.endAdornment}
                </>
              ),
            }}
          />
        )}
      />
    </Box>
  );
};
