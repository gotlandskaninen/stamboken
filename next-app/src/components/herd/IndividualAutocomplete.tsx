"use client";

import React, { useEffect, useState } from "react";
import {
  Autocomplete,
  Box,
  Chip,
  CircularProgress,
  TextField,
} from "@mui/material";
import {
  useFetchIndividualsQuery,
  type PaginatedIndividualItem,
} from "@/redux/api/apiSlice";
import { useDebounce } from "@/hooks/useDebounce";

export type IndividualSearch = (
  text: string,
) => Promise<PaginatedIndividualItem[]>;

interface IndividualAutocompleteProps {
  id?: string; // the input's id, for a label outside the field
  label: string;
  /** Left out only with `search`, which decides for itself. */
  sex?: "male" | "female";
  genebankId?: number | null;
  herdId?: string;
  /**
   * With `herdId`: restrict to individuals that have ever been in that herd
   * (true), or search the whole genebank and merely list the herd's own first
   * (false). Defaults to the long-standing behaviour: true for females.
   */
  includeHistorical?: boolean;
  value: PaginatedIndividualItem | string | null;
  onChange: (value: PaginatedIndividualItem | null) => void;
  search?: IndividualSearch;
  minChars?: number;
  optionKey?: (item: PaginatedIndividualItem) => string;
  emphasizedStatus?: string;
  formatOptionLabel?: (item: PaginatedIndividualItem) => string;
  freeSolo?: boolean;
  /** What was typed. A returned string is what the field shows instead. */
  onInputChange?: (text: string, deleting: boolean) => string | void;
  noOptionsText?: string;
  readOnly?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
  error?: boolean;
  helperText?: React.ReactNode;
  required?: boolean;
  /** Attributes for the input itself, for a field in a table with its own label and form. */
  htmlInput?: React.InputHTMLAttributes<HTMLInputElement>;
}

const statusColors: Record<
  string,
  "success" | "default" | "error" | "warning"
> = {
  active: "success",
  inactive: "warning",
  död: "error",
  slaktad: "error",
  avlivad: "error",
  försvunnen: "error",
};
const statusLabels: Record<string, string> = {
  active: "Aktiv",
  inactive: "Inaktiv",
};

/**
 * Async Autocomplete for selecting individuals from the paginated API.
 * Searches server-side with debounce and shows status badges; the server sorts.
 */
export function IndividualAutocomplete({
  id,
  label,
  sex,
  genebankId,
  herdId,
  includeHistorical = sex === "female",
  value,
  onChange,
  search,
  minChars = 3,
  optionKey = (item) => item.number,
  emphasizedStatus,
  formatOptionLabel,
  freeSolo,
  onInputChange,
  noOptionsText,
  readOnly,
  inputRef,
  error,
  helperText,
  required,
  htmlInput,
}: IndividualAutocompleteProps) {
  const [inputValue, setInputValue] = useState(
    typeof value === "string" ? value : "",
  );
  const getOptionLabel = (option: PaginatedIndividualItem | string) => {
    if (typeof option === "string") return option;
    if (formatOptionLabel) return formatOptionLabel(option);
    return freeSolo || !option.name
      ? option.number
      : `${option.number} – ${option.name}`;
  };
  const query =
    (!search || minChars === 0) && // the one chosen is no search: opened again, the whole list is there
    value &&
    typeof value !== "string" &&
    inputValue === getOptionLabel(value)
      ? ""
      : inputValue;
  const debouncedSearch = useDebounce(query, 300);
  const [open, setOpen] = useState(false);
  const [reply, setReply] = useState<{
    search: typeof search;
    text: string;
    items: PaginatedIndividualItem[];
    failed?: boolean;
  } | null>(null);
  const result =
    reply?.text === query && reply.search === search ? reply : null;
  const canSearch =
    open && !readOnly && (!search || query.trim().length >= minChars);
  useEffect(() => {
    if (!search || !canSearch || query !== debouncedSearch) return;
    let current = true;
    search(debouncedSearch.trim()).then(
      (items) => {
        if (current) setReply({ search, text: query, items });
      },
      () => {
        if (current) setReply({ search, text: query, items: [], failed: true });
      },
    );
    return () => {
      current = false;
    };
  }, [search, canSearch, query, debouncedSearch]);

  // currentData, not data: that keeps the last answer's rabbits while the next is fetched, or fails
  const {
    currentData,
    isFetching: fetchingIndividuals,
    isError,
  } = useFetchIndividualsQuery(
    {
      sex,
      search: debouncedSearch,
      genebank_id: genebankId,
      herd_id: herdId,
      include_historical: includeHistorical,
      parents: true, // the server puts the herd's active ones first, and leaves out the old until searched for
      per_page: 200,
      sort: "name",
      order: "asc",
    },
    { skip: !!search || !genebankId },
  );

  const typing = query !== debouncedSearch;
  const options =
    (search ? result?.items : typing ? null : currentData?.items) ?? [];

  const isFetching = search
    ? canSearch && !result
    : typing || fetchingIndividuals;
  const emptyText = (search ? result?.failed : isError)
    ? "Sökningen misslyckades. Försök igen."
    : noOptionsText;
  // MUI suppresses noOptionsText in freeSolo mode. Show it as field help when the search finishes.
  const showEmptyHelp = freeSolo && canSearch && !isFetching && !options.length;

  return (
    <Autocomplete<PaginatedIndividualItem, false, false, boolean>
      id={id}
      freeSolo={freeSolo}
      readOnly={readOnly}
      options={options}
      getOptionKey={(option) =>
        typeof option === "string" ? option : optionKey(option)
      }
      getOptionLabel={getOptionLabel}
      value={value}
      onChange={(_, newValue) => {
        if (typeof newValue === "string") onInputChange?.(newValue, false);
        else onChange(newValue);
      }}
      openOnFocus
      onOpen={() => setOpen(true)}
      onClose={() => setOpen(false)}
      onKeyDown={(event) => {
        // half a search is no answer: Enter would send the form with the one chosen before
        if (event.key === "Enter" && !freeSolo && query) event.preventDefault();
      }}
      inputValue={inputValue}
      onInputChange={(event, text, reason) => {
        const typed = reason === "input" || reason === "clear";
        const native = event?.nativeEvent as InputEvent | undefined;
        const deleting = !!native?.inputType?.startsWith("delete");
        const shown = typed ? onInputChange?.(text, deleting) : undefined;
        setInputValue(shown ?? text);
      }}
      loading={isFetching}
      loadingText={search ? "Söker..." : undefined}
      noOptionsText={
        isFetching ? "Söker..." : (emptyText ?? "Skriv för att söka")
      }
      filterOptions={(x) => x} // Server-side filtering, don't filter client-side
      isOptionEqualToValue={(opt, val) =>
        optionKey(opt) === (typeof val === "string" ? val : optionKey(val))
      }
      renderOption={(props, option) => {
        const { key, ...rest } = props;
        const emphasized = option.status === emphasizedStatus;
        const isOwnHerd = herdId && option.herd === herdId;
        const left =
          !search &&
          currentData?.herd_list &&
          !isOwnHerd &&
          ["active", "inactive"].includes(option.status ?? "");
        return (
          <Box
            component="li"
            key={key}
            {...rest}
            sx={{ display: "flex", justifyContent: "space-between", gap: 1 }}
          >
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Box
                component="span"
                sx={{
                  fontWeight: isOwnHerd ? "bold" : "normal",
                  opacity:
                    left ||
                    (option.status && option.status !== "active" && !emphasized)
                      ? 0.6
                      : 1,
                }}
              >
                {formatOptionLabel
                  ? formatOptionLabel(option)
                  : option.name || option.number}
              </Box>
              <Box
                component="span"
                sx={{ ml: 1, color: "text.secondary", fontSize: "0.8em" }}
              >
                {!formatOptionLabel && option.number}
                {!isOwnHerd && option.herd ? ` · ${option.herd}` : ""}
              </Box>
            </Box>
            {option.status && (
              <Chip
                label={
                  left
                    ? "Flyttad"
                    : (statusLabels[option.status] ?? option.status)
                }
                size="small"
                color={
                  left ? "default" : statusColors[option.status] || "default"
                }
                variant={isOwnHerd ? "filled" : "outlined"}
                sx={{
                  fontSize: emphasized ? "var(--sb-fs-xs)" : "0.7em",
                  height: 20,
                }}
              />
            )}
          </Box>
        );
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          inputRef={inputRef}
          error={error}
          helperText={(showEmptyHelp && emptyText) || helperText}
          required={required}
          slotProps={{
            ...params.slotProps,
            htmlInput: { ...params.slotProps.htmlInput, ...htmlInput },

            input: {
              ...params.slotProps.input,
              endAdornment: (
                <>
                  {isFetching ? (
                    <CircularProgress color="inherit" size={20} />
                  ) : null}
                  {params.slotProps.input.endAdornment}
                </>
              ),
            },
          }}
        />
      )}
    />
  );
}
