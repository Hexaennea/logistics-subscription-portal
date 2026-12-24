const Box = ({ w = '100%', h = 16, className = '', style = {} }) => (
  <div className={`skeleton-box ${className}`} style={{ width: w, height: h, ...style }}></div>
);

// Placeholder lines for a small section (side panel, modal body, tab content)
function SkeletonLines({ rows }) {
  const widths = ['90%', '75%', '60%', '85%', '70%', '50%'];
  return (
    <div className="d-flex flex-column gap-3 py-3" role="status" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <Box key={i} w={widths[i % widths.length]} h={14} />
      ))}
    </div>
  );
}

// Stacked card rows (board / grouped list views)
function SkeletonList({ count }) {
  return (
    <div className="d-flex flex-column gap-3" role="status" aria-label="Loading">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="glass-card p-3" style={{ border: '1px solid var(--border-color)' }}>
          <div className="d-flex justify-content-between align-items-center mb-3">
            <Box w="40%" h={18} />
            <Box w={80} h={22} style={{ borderRadius: 12 }} />
          </div>
          <Box w="70%" h={14} className="mb-2" />
          <Box w="55%" h={14} />
        </div>
      ))}
    </div>
  );
}

// Info card with label / value rows, used by the detail skeleton
function SkeletonInfoCard({ rows }) {
  return (
    <div className="glass-card p-4 mb-4" style={{ border: '1px solid var(--border-color)' }}>
      <Box w="35%" h={18} className="mb-4" />
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="d-flex justify-content-between mb-3">
          <Box w="30%" h={14} />
          <Box w="45%" h={14} />
        </div>
      ))}
    </div>
  );
}

// Detail page: title bar + two columns of info cards
function SkeletonDetail() {
  return (
    <div className="container-fluid py-4" role="status" aria-label="Loading">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div className="w-50">
          <Box w="60%" h={26} className="mb-2" />
          <Box w="40%" h={14} />
        </div>
        <Box w={120} h={36} />
      </div>
      <div className="row">
        <div className="col-12 col-lg-8"><SkeletonInfoCard rows={6} /><SkeletonInfoCard rows={4} /></div>
        <div className="col-12 col-lg-4"><SkeletonInfoCard rows={4} /><SkeletonInfoCard rows={3} /></div>
      </div>
    </div>
  );
}

// Form page: title bar + section cards of label / input pairs in two columns
function SkeletonForm({ count }) {
  const fieldsPerCard = [4, 6, 4];
  return (
    <div className="container-fluid py-4" role="status" aria-label="Loading">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div className="w-50">
          <Box w="45%" h={26} className="mb-2" />
          <Box w="60%" h={14} />
        </div>
        <Box w={100} h={36} />
      </div>
      {Array.from({ length: count }).map((_, c) => (
        <div key={c} className="glass-card rounded-4 p-4 mb-4" style={{ border: '1px solid var(--border-color)' }}>
          <Box w="25%" h={18} className="mb-4" />
          <div className="row g-3">
            {Array.from({ length: fieldsPerCard[c % fieldsPerCard.length] }).map((__, f) => (
              <div key={f} className="col-md-6">
                <Box w="35%" h={12} className="mb-2" />
                <Box h={40} style={{ borderRadius: 8 }} />
              </div>
            ))}
          </div>
        </div>
      ))}
      <Box h={52} style={{ borderRadius: 8 }} />
    </div>
  );
}

// Full list page: title bar + stat cards + table
function SkeletonPage({ rows, cols, cards }) {
  return (
    <div className="container-fluid py-4" role="status" aria-label="Loading">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div className="w-50">
          <Box w="50%" h={26} className="mb-2" />
          <Box w="35%" h={14} />
        </div>
        <Box w={140} h={36} />
      </div>
      {cards > 0 && <SkeletonLoader type="card" count={cards} />}
      <SkeletonLoader type="table" rows={rows} cols={cols} />
    </div>
  );
}

export default function SkeletonLoader({ type = 'card', count = 1, rows = 5, cols = 4, cards = 0 }) {
  if (type === 'lines') return <SkeletonLines rows={rows} />;
  if (type === 'list') return <SkeletonList count={count} />;
  if (type === 'detail') return <SkeletonDetail />;
  if (type === 'form') return <SkeletonForm count={count} />;
  if (type === 'page') return <SkeletonPage rows={rows} cols={cols} cards={cards} />;

  if (type === 'table') {
    return (
      <div className="glass-card p-0 overflow-hidden" style={{ border: '1px solid var(--border-color)' }}>
        <div className="p-3 d-flex justify-content-between align-items-center border-bottom" style={{ backgroundColor: 'var(--bg-secondary)' }}>
          <div className="skeleton-box" style={{ width: '150px', height: '24px' }}></div>
          <div className="skeleton-box" style={{ width: '100px', height: '24px' }}></div>
        </div>
        <div className="table-responsive">
          <table className="table mb-0">
            <thead>
              <tr>
                {Array.from({ length: cols }).map((_, i) => (
                  <th key={i} className="px-4 py-3">
                    <div className="skeleton-box" style={{ width: '80%', height: '16px' }}></div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: rows }).map((_, idx) => (
                <tr key={idx}>
                  {Array.from({ length: cols }).map((_, cIdx) => (
                    <td key={cIdx} className="px-4 py-3">
                      <div className="skeleton-box" style={{ width: cIdx === 0 ? '50%' : '80%', height: '16px' }}></div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // Card Skeleton Loader
  return (
    <div className="row">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="col-12 col-md-6 col-lg-3 mb-4">
          <div className="glass-card">
            <div className="d-flex justify-content-between align-items-center mb-3">
              <div className="skeleton-box" style={{ width: '100px', height: '16px' }}></div>
              <div className="skeleton-box rounded-3" style={{ width: '40px', height: '40px' }}></div>
            </div>
            <div className="skeleton-box" style={{ width: '80px', height: '32px', marginBottom: '12px' }}></div>
            <div className="skeleton-box" style={{ width: '120px', height: '14px' }}></div>
          </div>
        </div>
      ))}
    </div>
  );
}
