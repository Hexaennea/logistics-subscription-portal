import { useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Search } from 'lucide-react';
import exportCsv from '../utils/exportCsv';
import RowMenu from './RowMenu';
import SkeletonLoader from './SkeletonLoader';
import '../technician.css';

const PAGE_SIZE = 20;

/** Page buttons with gaps, e.g. [1, 2, 3, null, 9] */
const pageButtons = (current, pages) => {
  const numbers = Array.from({ length: pages }, (_, i) => i + 1).filter(n => n === 1 || n === pages || Math.abs(n - current) <= 1 || (current <= 2 && n <= 3) || (current >= pages - 1 && n >= pages - 2));
  return numbers.flatMap((n, i) => (i > 0 && n - numbers[i - 1] > 1 ? [null, n] : [n]));
};

/** The small round label in a Status column. tone: success, warning, danger, primary or none (grey) */
export const StatusLabel = ({ tone = '', children }) => <span className={`tech-status ${tone}`}>{children}</span>;

function Pager({ current, pages, onChange }) {
  return (
    <nav aria-label="Pages">
      <button type="button" disabled={current === 1} onClick={() => onChange(current - 1)} aria-label="Previous page"><ChevronLeft size={17} /></button>
      {pageButtons(current, pages).map((n, i) => (n === null ? <span key={`gap-${i}`}>…</span> : (
        <button key={n} type="button" className={n === current ? 'active' : ''} aria-current={n === current ? 'page' : undefined} onClick={() => onChange(n)}>{n}</button>
      )))}
      <button type="button" disabled={current === pages} onClick={() => onChange(current + 1)} aria-label="Next page"><ChevronRight size={17} /></button>
    </nav>
  );
}

function Rows({ rows, columns, rowKey, rowClass, menu, busyKey }) {
  return (
    <div className="table-responsive staff-list list-table">
      <table className="table align-middle mb-0">
        <thead>
          <tr>
            {columns.map(c => <th key={c.label} className={c.status ? 'staff-status' : undefined}>{c.label}</th>)}
            {menu && <th className="text-end">Actions</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={rowKey(row)} className={rowClass?.(row)}>
              {columns.map((c, i) => (i === 0
                ? <td key={c.label} className="staff-name"><strong>{c.cell(row)}</strong></td>
                : <td key={c.label} className={`list-line ${c.status ? 'staff-status' : ''} ${c.wrap ? 'list-wrap' : ''}`} data-label={c.short || c.label}>{c.cell(row)}</td>
              ))}
              {menu && <td className="staff-menu"><RowMenu label={`More actions for ${columns[0].cell(row)}`} items={menu(row)} busy={busyKey === rowKey(row)} /></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A list page: header band, one line with search, filters, totals and Export, then the table with pages.
 *   noun      what the rows are called, e.g. 'customers'
 *   notice    shown between the header band and the list
 *   search    { placeholder, fields: row => [values to search in] }
 *   filters   [{ name, label, wide, options: [{ value, label, match(row) }] }]; the first option is chosen at the start
 *   stats     found => [{ label, more, value, icon, tone }]; found: the rows left after search and filters
 *   columns   [{ label, short, cell(row), status, wrap }]; the first one is the row's name
 *   menu      row => items of its three-dots menu (see RowMenu); left out: no Actions column
 *   file      { name, columns } for Export (see exportCsv)
 */
export default function ListPage({
  icon: Icon, title, text, action, notice, noun, rows, loading, error, onRetry, search, filters, stats, columns, menu, file, rowClass, busyKey, rowKey = row => row.id
}) {
  const [term, setTerm] = useState('');
  const [chosen, setChosen] = useState({});
  const [page, setPage] = useState(1);

  // A chosen option can disappear when the rows change
  const optionOf = (filter) => filter.options.find(o => o.value === chosen[filter.name]) || filter.options[0];
  const words = term.trim().toLowerCase();
  const found = rows
    .filter(row => filters.every(filter => optionOf(filter).match?.(row) ?? true))
    .filter(row => !words || search.fields(row).some(value => String(value || '').toLowerCase().includes(words)));
  const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const start = (current - 1) * PAGE_SIZE;
  const shown = found.slice(start, start + PAGE_SIZE);

  const list = () => (
    <>
      <div className="list-bar">
        <div className="staff-tools">
          <div className="staff-search">
            <Search className="tech-search-icon" size={18} />
            <input className="form-control form-control-premium" placeholder={search.placeholder} aria-label={`Search ${noun}`} value={term} onChange={e => { setTerm(e.target.value); setPage(1); }} />
          </div>
          {filters.map(filter => (
            <select key={filter.name} className={`form-select form-control-premium ${filter.wide ? 'is-wide' : ''}`} aria-label={filter.label} value={optionOf(filter).value} onChange={e => { setChosen(prev => ({ ...prev, [filter.name]: e.target.value })); setPage(1); }}>
              {filter.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ))}
          <dl className="list-stats">
            {stats(found).map(({ label, more, value, icon: StatIcon, tone }) => (
              <div key={label} className={tone}><StatIcon size={20} /><div><dt>{label}{more && <span>{more}</span>}</dt><dd>{value.toLocaleString('en-IN')}</dd></div></div>
            ))}
          </dl>
          <button type="button" title="Export" aria-label="Export" className="btn staff-export" disabled={found.length === 0} onClick={() => exportCsv(file.name, file.columns, found)}><Download size={17} /> <span>Export</span></button>
        </div>
      </div>

      <div className="glass-card staff-card">
        {found.length === 0 ? (
          <div className="text-center py-5 text-muted">{rows.length === 0 ? `No ${noun} added yet` : `No ${noun} match`}</div>
        ) : (
          <>
            <Rows rows={shown} columns={columns} rowKey={rowKey} rowClass={rowClass} menu={menu} busyKey={busyKey} />
            <footer className="staff-foot">
              <span>Showing {start + 1} – {start + shown.length} of {found.length} records</span>
              <Pager current={current} pages={pages} onChange={setPage} />
            </footer>
          </>
        )}
      </div>
    </>
  );

  return (
    <div className="staff-page">
      <header className="staff-head list-head">
        <span className="staff-head-icon"><Icon size={26} /></span>
        <div><h2>{title}</h2><p>{text}</p></div>
        {action}
      </header>
      {notice}
      {loading ? <SkeletonLoader type="page" rows={6} cols={6} /> : error ? (
        <div className="glass-card text-center py-5" role="alert">
          <p className="text-danger">{error}</p>
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onRetry}>Try again</button>
        </div>
      ) : list()}
    </div>
  );
}
