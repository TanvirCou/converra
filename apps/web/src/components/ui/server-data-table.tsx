import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  type ColumnDef,
  flexRender,
  getCoreRowModel,
  type PaginationState,
  useReactTable,
} from "@tanstack/react-table";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { Fragment, type ReactNode, useEffect, useId, useState } from "react";
import { useIsMobile } from "@/hooks/ui/useMediaQuery";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { Input } from "./input";
import { Skeleton } from "./skeleton";
import { useTranslation } from "react-i18next";

export interface ServerTableSearch {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
  debounceMs?: number;
}

export interface ServerDataTableProps<TData> {
  columns: ColumnDef<TData>[];
  data: TData[];
  rowCount: number;
  pagination: PaginationState;
  onPaginationChange: (pagination: PaginationState) => void;
  search?: ServerTableSearch;
  toolbarLeading?: ReactNode;
  toolbarActions?: ReactNode;
  toolbarPanel?: ReactNode;
  isLoading?: boolean;
  isFetching?: boolean;
  error?: Error | null;
  /** Renders a retry button inside the error state when provided. */
  onRetry?: () => void;
  getRowId?: (row: TData) => string;
  renderSubRow?: (row: TData) => ReactNode;
  /** One row as a card, shown on phones in place of the table. */
  renderCard?: (row: TData) => ReactNode;
  tableLabel: string;
  emptyTitle?: string;
  emptyDescription?: string;
  /** Call-to-action rendered under the empty-state copy. */
  emptyAction?: ReactNode;
  className?: string;
  tableClassName?: string;
  pageSizeOptions?: number[];
  density?: "default" | "compact";
}

export function getVisibleRowRange(
  rowCount: number,
  pagination: PaginationState,
  visibleRows: number,
): { start: number; end: number } {
  if (rowCount === 0 || visibleRows === 0) return { start: 0, end: 0 };
  const start = pagination.pageIndex * pagination.pageSize + 1;
  return {
    start,
    end: Math.min(start + visibleRows - 1, rowCount),
  };
}

/**
 * Reusable server-driven dashboard table. Its toolbar, table viewport, and
 * pagination footer form one bounded block; only the row viewport scrolls.
 */
export function ServerDataTable<TData>({
  columns,
  data,
  rowCount,
  pagination,
  onPaginationChange,
  search,
  toolbarLeading,
  toolbarActions,
  toolbarPanel,
  isLoading = false,
  isFetching = false,
  error,
  onRetry,
  getRowId,
  renderSubRow,
  renderCard,
  tableLabel,
  emptyTitle,
  emptyDescription,
  emptyAction,
  className,
  tableClassName,
  pageSizeOptions = [10, 20, 50],
  density = "default",
}: ServerDataTableProps<TData>) {
  const { t } = useTranslation();

  const isMobile = useIsMobile();
  const searchId = useId();
  const [searchDraft, setSearchDraft] = useState(search?.value ?? "");
  const searchValue = search?.value ?? "";
  const onSearchChange = search?.onChange;
  const searchDebounceMs = search?.debounceMs ?? 300;
  const pageCount = Math.max(1, Math.ceil(rowCount / pagination.pageSize));
  const visibleRange = getVisibleRowRange(rowCount, pagination, data.length);

  useEffect(() => {
    setSearchDraft(searchValue);
  }, [searchValue]);

  useEffect(() => {
    if (!onSearchChange || searchDraft === searchValue) return;
    const timeout = window.setTimeout(
      () => onSearchChange(searchDraft),
      searchDebounceMs,
    );
    return () => window.clearTimeout(timeout);
  }, [onSearchChange, searchDebounceMs, searchDraft, searchValue]);

  // Clamp once a result is actually in hand: a deep-linked page must survive
  // the first fetch, but a page past the end (rows deleted, filter narrowed,
  // or an empty result) has to fall back instead of showing "Page 4 of 1".
  useEffect(() => {
    if (isLoading || error) return;
    if (pagination.pageIndex >= pageCount) {
      onPaginationChange({
        ...pagination,
        pageIndex: pageCount - 1,
      });
    }
  }, [error, isLoading, onPaginationChange, pageCount, pagination]);

  const table = useReactTable({
    data,
    columns,
    rowCount,
    pageCount,
    state: { pagination },
    manualPagination: true,
    getCoreRowModel: getCoreRowModel(),
    getRowId,
    onPaginationChange: (updater) => {
      onPaginationChange(
        typeof updater === "function" ? updater(pagination) : updater,
      );
    },
  });

  // Said in place of the rows, when there are none to show.
  const notice = error ? (
    <>
      <p className="text-sm font-semibold text-red-700 dark:text-red-300">
        Could not load {tableLabel.toLowerCase()}
      </p>
      <p className="mt-1 text-xs text-[#6f827e] dark:text-dark-text-secondary">
        {error.message}
      </p>
      {onRetry && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onRetry}
          className="mt-4 gap-2"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          {t("table.tryAgain", "Try again")}
        </Button>
      )}
    </>
  ) : (
    <>
      <p className="text-sm font-semibold text-[#263b36] dark:text-dark-text-primary">
        {emptyTitle ?? t("table.emptyTitle", "Nothing here yet")}
      </p>
      <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-[#6f827e] dark:text-dark-text-secondary">
        {emptyDescription ??
          t("table.emptyDescription", "Try adjusting your search or filters.")}
      </p>
      {emptyAction && (
        <div className="mt-4 flex justify-center">{emptyAction}</div>
      )}
    </>
  );
  const rows = table.getRowModel().rows;
  // A phone is narrower than the table, so a notice centred in the table would
  // sit off screen, and rows read better as cards.
  const showsNotice = isMobile && !isLoading && (!!error || !rows.length);
  const showsCards = isMobile && !!renderCard && !showsNotice;

  return (
    <section
      className={cn(
        "relative flex h-full min-h-[24rem] flex-col overflow-hidden rounded-2xl border glass-card",
        className,
      )}
      aria-busy={isFetching}
    >
      {isFetching && !isLoading && (
        <div className="absolute inset-x-0 top-0 z-30 h-0.5 overflow-hidden bg-[#dcefeb] dark:bg-brand-950">
          <div className="h-full w-1/3 animate-pulse bg-brand-600" />
        </div>
      )}

      {(search || toolbarLeading || toolbarActions) && (
        <div
          className={cn(
            "flex shrink-0 gap-2.5 border-b border-[#ddeeea] bg-[#fbfcfb] dark:border-dark-border dark:bg-dark-secondary/40",
            // Without a search box, title and actions share a row on phones too.
            search ? "flex-col sm:flex-row sm:items-center" : "items-center",
            density === "compact" ? "px-3 py-2.5" : "p-3",
          )}
        >
          {toolbarLeading}
          {search && (
            <label className="relative min-w-0 flex-1 sm:max-w-md">
              <span className="sr-only">
                {search.label ?? `Search ${tableLabel}`}
              </span>
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#6f827e]" />
              <Input
                id={searchId}
                value={searchDraft}
                onChange={(event) => setSearchDraft(event.target.value)}
                placeholder={search.placeholder ?? `Search ${tableLabel}…`}
                className="h-9 border-[#cfe8e2] bg-white pl-9 pr-9 shadow-none dark:border-dark-border dark:bg-dark-tertiary"
              />
              {searchDraft && (
                <button
                  type="button"
                  onClick={() => setSearchDraft("")}
                  className="absolute right-2 top-1.5 grid h-6 w-6 place-items-center rounded-md text-[#6f827e] hover:bg-[#eaf4f2] hover:text-[#10211d] dark:hover:bg-dark-border dark:hover:text-white"
                  aria-label={t("common.clearSearch", "Clear search")}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </label>
          )}
          {toolbarActions && (
            <div className="ml-auto flex shrink-0 items-center gap-2">
              {toolbarActions}
            </div>
          )}
        </div>
      )}

      {toolbarPanel && (
        <div className="shrink-0 border-b border-[#ddeeea] bg-white p-3 dark:border-dark-border dark:bg-dark-elevated">
          {toolbarPanel}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
        {showsNotice ? (
          <div className="flex min-h-full flex-col items-center justify-center px-6 py-10 text-center">
            {notice}
          </div>
        ) : showsCards ? (
          <ul aria-label={tableLabel} className="space-y-3 p-3">
            {isLoading
              ? Array.from({ length: 5 }).map((_, index) => (
                  <li
                    key={`loading-card-${index}`}
                    className="space-y-2.5 rounded-xl border border-[#d5eae5] bg-white p-4 dark:border-dark-border dark:bg-dark-elevated"
                  >
                    <Skeleton className="h-4 w-3/4 rounded" />
                    <Skeleton className="h-3 w-1/2 rounded" />
                  </li>
                ))
              : rows.map((row) => (
                  <li
                    key={row.id}
                    className="rounded-xl border border-[#d5eae5] bg-white shadow-xs dark:border-dark-border dark:bg-dark-elevated"
                  >
                    {renderCard(row.original)}
                  </li>
                ))}
          </ul>
        ) : (
          <table
            className={cn(
              "w-full min-w-[48rem] border-separate border-spacing-0 text-left",
              tableClassName,
            )}
          >
            <caption className="sr-only">{tableLabel}</caption>
            <thead className="sticky top-0 z-20">
              {table.getHeaderGroups().map((headerGroup) => (
                <tr key={headerGroup.id}>
                  {headerGroup.headers.map((header) => (
                    <th
                      key={header.id}
                      scope="col"
                      style={{ width: header.getSize() }}
                      className={cn(
                        "border-b border-[#cfe8e2] bg-[#eaf4f2]/95 px-4 text-[10px] font-bold uppercase tracking-[0.13em] text-[#5e6f6b] backdrop-blur dark:border-dark-border dark:bg-dark-tertiary/95 dark:text-dark-text-secondary",
                        density === "compact" ? "py-2.5" : "py-3",
                      )}
                    >
                      {header.isPlaceholder
                        ? null
                        : flexRender(
                            header.column.columnDef.header,
                            header.getContext(),
                          )}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {isLoading ? (
                Array.from({
                  length: Math.min(pagination.pageSize, 8),
                }).map((_, rowIndex) => (
                  <tr key={`loading-row-${rowIndex}`}>
                    {columns.map((_, columnIndex) => (
                      <td
                        key={`loading-cell-${rowIndex}-${columnIndex}`}
                        className={cn(
                          "border-b border-[#eaf4f2] px-4 dark:border-dark-border",
                          density === "compact" ? "py-2.5" : "py-3.5",
                        )}
                      >
                        <Skeleton
                          className={cn(
                            "h-4 rounded",
                            columnIndex === 0 ? "w-3/4" : "w-1/2",
                          )}
                        />
                      </td>
                    ))}
                  </tr>
                ))
              ) : error ? (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="h-56 px-6 text-center"
                  >
                    {notice}
                  </td>
                </tr>
              ) : rows.length ? (
                rows.map((row) => {
                  const subRow = renderSubRow?.(row.original);
                  return (
                    <Fragment key={row.id}>
                      <tr className="group transition-colors hover:bg-[#f4f9f8] dark:hover:bg-dark-tertiary/45">
                        {row.getVisibleCells().map((cell) => (
                          <td
                            key={cell.id}
                            className={cn(
                              "border-b border-[#eaf4f2] px-4 align-middle text-sm last:text-right dark:border-dark-border",
                              density === "compact" ? "py-2.5" : "py-3.5",
                            )}
                          >
                            {flexRender(
                              cell.column.columnDef.cell,
                              cell.getContext(),
                            )}
                          </td>
                        ))}
                      </tr>
                      {subRow && (
                        <tr>
                          <td
                            colSpan={row.getVisibleCells().length}
                            className="border-b border-[#cfe8e2] bg-[#f8faf8] px-4 py-4 text-left dark:border-dark-border dark:bg-dark-tertiary/35"
                          >
                            {subRow}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              ) : (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="h-64 px-6 text-center"
                  >
                    {notice}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      <footer className="flex shrink-0 flex-col gap-3 border-t border-[#cfe8e2] bg-[#fbfcfb] px-3 py-2.5 text-xs text-[#637571] sm:flex-row sm:items-center sm:justify-between dark:border-dark-border dark:bg-dark-secondary/40 dark:text-dark-text-secondary">
        <div className="flex items-center gap-2">
          <span>
            {visibleRange.start}–{visibleRange.end} of{" "}
            <strong className="font-semibold text-[#263b36] dark:text-dark-text-primary">
              {rowCount}
            </strong>
          </span>
          <span className="text-[#c1cbc9] dark:text-dark-border">•</span>
          <label className="flex items-center gap-1.5">
            Rows
            <Select
              value={String(pagination.pageSize)}
              onValueChange={(value) => {
                onPaginationChange({
                  pageIndex: 0,
                  pageSize: Number(value),
                });
              }}
            >
              <SelectTrigger
                aria-label={t("table.rowsPerPage", "Rows per page")}
                className="h-7"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pageSizeOptions.map((pageSize) => (
                  <SelectItem key={pageSize} value={String(pageSize)}>
                    {pageSize}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
        </div>

        <div className="flex items-center justify-between gap-2 sm:justify-end">
          <span className="min-w-20 text-center">
            Page {pagination.pageIndex + 1} of {pageCount}
          </span>
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("table.firstPage", "First page")}
              disabled={pagination.pageIndex === 0 || isFetching}
              onClick={() =>
                onPaginationChange({ ...pagination, pageIndex: 0 })
              }
              className="h-7 w-7"
            >
              <ChevronsLeft />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("table.previousPage", "Previous page")}
              disabled={pagination.pageIndex === 0 || isFetching}
              onClick={() =>
                onPaginationChange({
                  ...pagination,
                  pageIndex: Math.max(0, pagination.pageIndex - 1),
                })
              }
              className="h-7 w-7"
            >
              <ChevronLeft />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("table.nextPage", "Next page")}
              disabled={pagination.pageIndex >= pageCount - 1 || isFetching}
              onClick={() =>
                onPaginationChange({
                  ...pagination,
                  pageIndex: Math.min(pageCount - 1, pagination.pageIndex + 1),
                })
              }
              className="h-7 w-7"
            >
              <ChevronRight />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={t("table.lastPage", "Last page")}
              disabled={pagination.pageIndex >= pageCount - 1 || isFetching}
              onClick={() =>
                onPaginationChange({
                  ...pagination,
                  pageIndex: pageCount - 1,
                })
              }
              className="h-7 w-7"
            >
              <ChevronsRight />
            </Button>
          </div>
        </div>
      </footer>
    </section>
  );
}
