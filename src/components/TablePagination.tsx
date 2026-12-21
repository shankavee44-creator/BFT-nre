import React from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import {
  calculatePaginationMetrics,
  calculatePaginationRange,
} from '../utils/paginationHelper';

export interface TablePaginationProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (newPage: number) => void;
  onPageSizeChange?: (newSize: number) => void;
  pageSizeOptions?: number[];
  itemLabel?: string;
  className?: string;
  testIdPrefix?: string;
}

export const TablePagination: React.FC<TablePaginationProps> = ({
  currentPage,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 15, 25, 50],
  itemLabel = 'items',
  className = '',
  testIdPrefix = 'table-pagination',
}) => {
  const metrics = calculatePaginationMetrics(totalItems, currentPage, pageSize);
  const pageRange = calculatePaginationRange(metrics.currentPage, metrics.totalPages, 5);

  if (totalItems <= 0) {
    return null;
  }

  return (
    <div
      data-testid={`${testIdPrefix}-container`}
      className={`flex flex-col sm:flex-row items-center justify-between gap-2.5 pt-3 mt-3 border-t border-white/[0.08] text-[11px] font-mono tabular-nums select-none ${className}`}
    >
      {/* Left: Summary & Compact Page Size Selector */}
      <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5 text-[#8E96A4] w-full sm:w-auto">
        <span className="whitespace-nowrap">
          Showing{' '}
          <strong className="text-[#F5F7FA] font-semibold">
            {metrics.fromItem}–{metrics.toItem}
          </strong>{' '}
          of <strong className="text-[#F5F7FA] font-semibold">{metrics.totalItems}</strong> {itemLabel}
        </span>

        {onPageSizeChange && pageSizeOptions.length > 1 && (
          <div className="flex items-center gap-1.5 pl-2.5 border-l border-white/10">
            <span className="text-[#6B7280] text-[10.5px] hidden xs:inline">Rows</span>
            <div className="inline-flex items-center p-0.5 rounded-md bg-[#090b0f] border border-white/10 gap-0.5">
              {pageSizeOptions.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  data-testid={`${testIdPrefix}-size-btn-${opt}`}
                  onClick={() => {
                    if (opt !== pageSize) {
                      onPageSizeChange(opt);
                      onPageChange(1);
                    }
                  }}
                  className={`min-w-[26px] h-6 px-1.5 rounded text-[10.5px] font-medium transition-[transform,opacity,background-color,color,border-color] duration-150 active:scale-[0.96] cursor-pointer ${
                    opt === pageSize
                      ? 'bg-[#22C55E]/15 text-[#22C55E] border border-[#22C55E]/35 font-semibold'
                      : 'text-[#8E96A4] hover:text-white hover:bg-white/[0.05] border border-transparent'
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Right: Compact Navigation Controls */}
      <div className="flex items-center justify-center gap-1 w-full sm:w-auto">
        {/* Mobile Page Indicator (xs viewports) */}
        <div className="flex sm:hidden items-center text-[11px] text-[#8E96A4] mr-1.5 whitespace-nowrap">
          <span>
            <strong className="text-[#F5F7FA]">{metrics.currentPage}</strong> /{' '}
            <strong className="text-[#F5F7FA]">{metrics.totalPages}</strong>
          </span>
        </div>

        {/* First Page Button (optional on larger screens) */}
        {metrics.totalPages > 4 && (
          <button
            type="button"
            data-testid={`${testIdPrefix}-first-btn`}
            disabled={!metrics.hasPrev}
            onClick={() => onPageChange(1)}
            aria-label="First Page"
            className="hidden md:flex items-center justify-center w-7 h-7 rounded-md bg-[#090b0f] text-[#8E96A4] hover:text-white hover:bg-white/[0.06] border border-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-[transform,opacity,background-color,color] duration-150 active:scale-[0.96] cursor-pointer"
          >
            <ChevronsLeft className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Previous Button */}
        <button
          type="button"
          data-testid={`${testIdPrefix}-prev-btn`}
          disabled={!metrics.hasPrev}
          onClick={() => onPageChange(metrics.currentPage - 1)}
          aria-label="Previous Page"
          className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-[#090b0f] text-[#B8C0CC] hover:text-white hover:bg-white/[0.06] border border-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-[transform,opacity,background-color,color] duration-150 active:scale-[0.96] text-[11px] font-medium cursor-pointer whitespace-nowrap"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Prev</span>
        </button>

        {/* Numeric Page Buttons (Desktop & Tablet) */}
        <div className="hidden sm:flex items-center gap-1">
          {pageRange.map((page, index) => {
            if (page === 'ellipsis') {
              return (
                <span
                  key={`ellipsis-${index}`}
                  className="px-1 text-[#6B7280] font-medium tracking-widest text-[10px]"
                >
                  …
                </span>
              );
            }

            const isCurrent = page === metrics.currentPage;
            return (
              <button
                key={page}
                type="button"
                data-testid={`${testIdPrefix}-page-btn-${page}`}
                onClick={() => onPageChange(page)}
                aria-current={isCurrent ? 'page' : undefined}
                className={`min-w-7 h-7 px-2 rounded-md text-[11px] font-medium transition-[transform,opacity,background-color,color,border-color] duration-150 active:scale-[0.96] cursor-pointer flex items-center justify-center border ${
                  isCurrent
                    ? 'bg-[#22C55E]/15 text-[#22C55E] border-[#22C55E]/35 font-semibold'
                    : 'bg-[#090b0f] text-[#9BA3AF] hover:text-white hover:bg-white/[0.06] border-white/10'
                }`}
              >
                {page}
              </button>
            );
          })}
        </div>

        {/* Next Button */}
        <button
          type="button"
          data-testid={`${testIdPrefix}-next-btn`}
          disabled={!metrics.hasNext}
          onClick={() => onPageChange(metrics.currentPage + 1)}
          aria-label="Next Page"
          className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-[#090b0f] text-[#B8C0CC] hover:text-white hover:bg-white/[0.06] border border-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-[transform,opacity,background-color,color] duration-150 active:scale-[0.96] text-[11px] font-medium cursor-pointer whitespace-nowrap"
        >
          <span className="hidden sm:inline">Next</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>

        {/* Last Page Button */}
        {metrics.totalPages > 4 && (
          <button
            type="button"
            data-testid={`${testIdPrefix}-last-btn`}
            disabled={!metrics.hasNext}
            onClick={() => onPageChange(metrics.totalPages)}
            aria-label="Last Page"
            className="hidden md:flex items-center justify-center w-7 h-7 rounded-md bg-[#090b0f] text-[#8E96A4] hover:text-white hover:bg-white/[0.06] border border-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-[transform,opacity,background-color,color] duration-150 active:scale-[0.96] cursor-pointer"
          >
            <ChevronsRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};
