import React from 'react';
import { ChevronLeft, ChevronRight, Inbox } from 'lucide-react';
import SkeletonLoader from './SkeletonLoader';

export default function ReusableTable({ 
  headers, 
  data = [], 
  loading = false, 
  columns = [], 
  actions, 
  pagination, 
  onPageChange,
  rowClassName 
}) {
  if (loading) {
    return <SkeletonLoader type="table" rows={pagination?.limit || 5} cols={headers.length} />;
  }

  return (
    <div className="glass-card p-0 overflow-hidden" style={{ border: '1px solid var(--border-color)' }}>
      <div className="table-responsive">
        <table className="table table-cards align-middle mb-0" style={{ color: 'var(--text-primary)' }}>
          <thead style={{ backgroundColor: 'var(--bg-tertiary)', borderBottom: '1px solid var(--border-color)' }}>
            <tr>
              {headers.map((h, i) => (
                <th 
                  key={i} 
                  className="px-4 py-3 text-muted fw-semibold text-uppercase" 
                  style={{ fontSize: '0.75rem', letterSpacing: '0.5px' }}
                >
                  {h}
                </th>
              ))}
              {actions && (
                <th 
                  className="px-4 py-3 text-muted fw-semibold text-end text-uppercase" 
                  style={{ fontSize: '0.75rem', letterSpacing: '0.5px' }}
                >
                  Actions
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {data.length === 0 ? (
              <tr>
                <td colSpan={headers.length + (actions ? 1 : 0)} className="table-empty-cell text-center py-5 text-muted">
                  <Inbox size={32} className="mb-2 text-secondary opacity-50" />
                  <div>No records found</div>
                </td>
              </tr>
            ) : (
              data.map((row, index) => {
                const customClass = rowClassName ? rowClassName(row) : '';
                return (
                  <tr 
                    key={row.id || index} 
                    style={{ borderBottom: '1px solid var(--border-color)', backgroundColor: 'transparent' }}
                    className={`hover-bg-fade ${customClass}`}
                  >
                    {columns.map((col, colIdx) => (
                      <td key={colIdx} className="px-4 py-3" style={{ fontSize: '0.9rem' }} data-label={headers[colIdx]}>
                        {typeof col === 'function' ? col(row) : row[col]}
                      </td>
                  ))}
                  {actions && (
                    <td className="px-4 py-3 text-end" data-label="Actions">
                      <div className="d-inline-flex gap-2 justify-content-end">
                        {actions(row)}
                      </div>
                    </td>
                  )}
                </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <TablePagination pagination={pagination} onPageChange={onPageChange} />
    </div>
  );
}

// Pagination footer, also used by tables that render their own rows
export function TablePagination({ pagination, onPageChange }) {
  if (!pagination || pagination.pages <= 1) return null;
  const navButtonStyle = { width: '36px', height: '36px', borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)', color: 'var(--text-secondary)' };
  return (
    <div
      className="d-flex align-items-center justify-content-between px-4 py-3 border-top"
      style={{ backgroundColor: 'var(--bg-secondary)', borderTopColor: 'var(--border-color)' }}
    >
      <span className="text-muted" style={{ fontSize: '0.85rem' }}>
        Showing page <span className="fw-semibold text-dark-mode-primary">{pagination.page}</span> of <span className="fw-semibold text-dark-mode-primary">{pagination.pages}</span> (Total {pagination.total} records)
      </span>
      <div className="d-flex gap-2">
        <button
          className="btn btn-sm p-2 rounded-3 border btn-secondary d-flex align-items-center justify-content-center hover-lift"
          style={navButtonStyle}
          disabled={pagination.page <= 1}
          onClick={() => onPageChange(pagination.page - 1)}
        >
          <ChevronLeft size={16} />
        </button>
        <button
          className="btn btn-sm p-2 rounded-3 border btn-secondary d-flex align-items-center justify-content-center hover-lift"
          style={navButtonStyle}
          disabled={pagination.page >= pagination.pages}
          onClick={() => onPageChange(pagination.page + 1)}
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );
}
