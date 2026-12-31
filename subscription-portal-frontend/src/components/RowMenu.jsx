import { createPortal } from 'react-dom';
import { Dropdown } from 'react-bootstrap';
import { MoreVertical } from 'lucide-react';

/** Three-dots menu of one table row. items: [{ label, icon, tone, run }]; empty entries are left out. */
export default function RowMenu({ label, items, busy }) {
  return (
    <Dropdown align="end">
      <Dropdown.Toggle as="button" type="button" bsPrefix="staff-dots" disabled={busy} aria-label={label}>
        {busy ? <span className="spinner-border spinner-border-sm" role="status" aria-label="Please wait" /> : <MoreVertical size={17} />}
      </Dropdown.Toggle>
      {createPortal( // outside the table, which would cut it off
        <Dropdown.Menu className="staff-actions">
          {items.filter(Boolean).map(({ label: name, icon: Icon, tone, run }) => (
            <Dropdown.Item key={name} as="button" type="button" className={tone} onClick={run}><Icon size={17} /> {name}</Dropdown.Item>
          ))}
        </Dropdown.Menu>,
        document.body
      )}
    </Dropdown>
  );
}
