const fs = require('fs');
let code = fs.readFileSync('src/pages/Invoices.jsx', 'utf8');

// 1. Add Chat import
code = code.replace(/import { FileText(.*?)} from 'lucide-react';/, "import { FileText$1, MessageCircle } from 'lucide-react';\nimport AssignmentChat from '../components/AssignmentChat';");

// 2. Unify state
code = code.replace(/  \/\/ Assign Coordinator State\r?\n  const \[coordinators, setCoordinators\] = useState\(\[\]\);\r?\n  const \[showAssignModal, setShowAssignModal\] = useState\(false\);\r?\n  const \[assignData, setAssignData\] = useState\(\{ invoiceId: null, coordinatorId: '', eta: '' \}\);\r?\n  const \[assigningCoordinator, setAssigningCoordinator\] = useState\(false\);\r?\n\r?\n  \/\/ Assign Developer State\r?\n  const \[developers, setDevelopers\] = useState\(\[\]\);\r?\n  const \[showAssignDeveloperModal, setShowAssignDeveloperModal\] = useState\(false\);\r?\n  const \[assignDeveloperData, setAssignDeveloperData\] = useState\(\{ invoiceId: null, developerId: '', eta: '' \}\);\r?\n  const \[assigningDeveloper, setAssigningDeveloper\] = useState\(false\);/, 
  `  // Assign Roles State
  const [coordinators, setCoordinators] = useState([]);
  const [developers, setDevelopers] = useState([]);
  const [showAssignModal, setShowAssignModal] = useState(false);
  const [assigningRoles, setAssigningRoles] = useState(false);
  const [assignData, setAssignData] = useState({ invoiceId: null, coordinatorId: '', coordinatorEta: '', developerId: '', developerEta: '', has_device: 0, has_subscription: 0 });`
);

// Add Chat state
code = code.replace(/  \/\/ Transactions State/, "  const [activeChatInvoice, setActiveChatInvoice] = useState(null);\n\n  // Transactions State");

// 3. Replace handlers
const oldHandlers = /  const handleAssignCoordinator = async \(e\) => \{.*?setAssigningDeveloper\(false\);\r?\n    \}\r?\n  \};/s;
const newHandler = `  const handleAssignRoles = async (e) => {
    e.preventDefault();
    setAssigningRoles(true);
    try {
      const token = localStorage.getItem('portal_token');
      await axios.put(\`\${API_URL}/invoices/\${assignData.invoiceId}/assign-roles\`, {
        coordinator_id: assignData.coordinatorId,
        coordinator_eta: assignData.coordinatorEta,
        developer_id: assignData.developerId,
        developer_eta: assignData.developerEta
      }, {
        headers: { Authorization: \`Bearer \${token}\` }
      });
      setShowAssignModal(false);
      setAssignData({ invoiceId: null, coordinatorId: '', coordinatorEta: '', developerId: '', developerEta: '', has_device: 0, has_subscription: 0 });
      fetchInvoices();
      showModal('Success', 'Roles assigned and notified successfully');
    } catch (err) {
      showModal('Error', 'Failed to assign roles');
    } finally {
      setAssigningRoles(false);
    }
  };`;
code = code.replace(oldHandlers, newHandler);

// 4. Primary Button
code = code.replace(
  /) : \(!inv\.assigned_coordinator_id && inv\.status !== 'cancelled'\) \? \(\r?\n                          <button\r?\n                            className="btn btn-sm btn-primary rounded-pill px-3 shadow-sm d-flex align-items-center"\r?\n                            onClick=\{\(e\) => \{ e\.stopPropagation\(\); setAssignData\(prev => \(\{ \.\.\.prev, invoiceId: inv\.id \}\)\); setShowAssignModal\(true\); \}\}\r?\n                          >\r?\n                            Assign <ArrowRight size=\{14\} className="ms-1" \/>/,
  `) : (((!inv.assigned_coordinator_id && inv.has_device > 0) || (!inv.assigned_developer_id && inv.has_subscription > 0)) && inv.status !== 'cancelled') ? (
                          <button
                            className="btn btn-sm btn-primary rounded-pill px-3 shadow-sm d-flex align-items-center"
                            onClick={(e) => { 
                              e.stopPropagation(); 
                              setAssignData({ invoiceId: inv.id, coordinatorId: inv.assigned_coordinator_id || '', coordinatorEta: inv.estimated_completion_date || '', developerId: inv.assigned_developer_id || '', developerEta: inv.developer_estimated_completion_date || '', has_device: inv.has_device, has_subscription: inv.has_subscription }); 
                              setShowAssignModal(true); 
                            }}
                          >
                            Assign Roles <ArrowRight size={14} className="ms-1" />`
);

// 5. Dropdown items (Assign & Chat)
const oldDropdowns = /                            \{!inv\.assigned_coordinator_id && inv\.has_device > 0.*?Assign Developer\r?\n                                <\/button>\r?\n                              <\/li>\r?\n                            \}/s;
const newDropdowns = `                            {((!inv.assigned_coordinator_id && inv.has_device > 0) || (!inv.assigned_developer_id && inv.has_subscription > 0)) && inv.status !== 'cancelled' && (statusInfo.label === 'Partially Paid' || statusInfo.label === 'Paid' || inv.order_confirmation === 1) && (
                              <li>
                                <button className="dropdown-item py-2 text-primary d-flex align-items-center" onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenDropdownId(null);
                                  setAssignData({ invoiceId: inv.id, coordinatorId: inv.assigned_coordinator_id || '', coordinatorEta: inv.estimated_completion_date || '', developerId: inv.assigned_developer_id || '', developerEta: inv.developer_estimated_completion_date || '', has_device: inv.has_device, has_subscription: inv.has_subscription });
                                  setShowAssignModal(true);
                                }}>
                                  <UserPlus size={16} className="me-2" /> Assign Roles
                                </button>
                              </li>
                            )}

                            {(inv.assigned_coordinator_id || inv.assigned_developer_id) && (
                              <li>
                                <button className="dropdown-item py-2 text-info d-flex align-items-center" onClick={(e) => {
                                  e.stopPropagation();
                                  setOpenDropdownId(null);
                                  setActiveChatInvoice(inv.id);
                                }}>
                                  <MessageCircle size={16} className="me-2" /> Team Chat
                                </button>
                              </li>
                            )}`;
code = code.replace(oldDropdowns, newDropdowns);

// 6. Modals
const oldModals = /      \{\/\* Assign Coordinator Modal \*\/\}.*?Assign Developer Modal \*\/\}.*?<\/form>\r?\n              <\/div>\r?\n            <\/div>\r?\n          <\/div>\r?\n        <\/>,\r?\n        document\.body\r?\n      \}/s;

const newModals = `      {/* Assign Roles Modal */}
      {showAssignModal && createPortal(
        <>
          <div className="modal-backdrop fade show" style={{ zIndex: 1040, backgroundColor: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)' }}></div>
          <div className="modal fade show d-block" tabIndex="-1" style={{ zIndex: 1050 }}>
            <div className="modal-dialog modal-dialog-centered">
              <div className="modal-content border-0 shadow-lg">
                <form onSubmit={handleAssignRoles}>
                  <div className="modal-header border-0 bg-primary text-white">
                    <h5 className="modal-title fw-bold" style={{ color: 'white' }}>Assign Roles</h5>
                    <button type="button" className="btn-close btn-close-white" onClick={() => setShowAssignModal(false)}></button>
                  </div>
                  <div className="modal-body p-4">
                    {assignData.has_device > 0 && (
                      <div className="mb-4 pb-3 border-bottom border-light-subtle">
                        <h6 className="fw-bold mb-3 text-primary d-flex align-items-center gap-2">Project Coordinator (For Devices)</h6>
                        <div className="mb-3">
                          <label className="form-label fw-bold d-flex align-items-center gap-2"><User size={16} /> Select Coordinator</label>
                          <select
                            className="form-select form-control-premium"
                            value={assignData.coordinatorId}
                            onChange={(e) => setAssignData({ ...assignData, coordinatorId: e.target.value })}
                          >
                            <option value="">-- Choose Coordinator --</option>
                            {coordinators.map(c => (
                              <option key={c.id} value={c.id}>{c.name} ({c.email})</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="form-label fw-bold d-flex align-items-center gap-2"><Calendar size={16} /> Estimated Completion Date</label>
                          <input
                            type="datetime-local"
                            className="form-control form-control-premium"
                            value={assignData.coordinatorEta}
                            onChange={(e) => setAssignData({ ...assignData, coordinatorEta: e.target.value })}
                          />
                        </div>
                      </div>
                    )}
                    
                    {assignData.has_subscription > 0 && (
                      <div className="mb-2">
                        <h6 className="fw-bold mb-3 text-success d-flex align-items-center gap-2">Developer (For Subscriptions)</h6>
                        <div className="mb-3">
                          <label className="form-label fw-bold d-flex align-items-center gap-2"><User size={16} /> Select Developer</label>
                          <select
                            className="form-select form-control-premium"
                            value={assignData.developerId}
                            onChange={(e) => setAssignData({ ...assignData, developerId: e.target.value })}
                          >
                            <option value="">-- Choose Developer --</option>
                            {developers.map(d => (
                              <option key={d.id} value={d.id}>{d.name} ({d.email})</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="form-label fw-bold d-flex align-items-center gap-2"><Calendar size={16} /> Estimated Completion Date</label>
                          <input
                            type="datetime-local"
                            className="form-control form-control-premium"
                            value={assignData.developerEta}
                            onChange={(e) => setAssignData({ ...assignData, developerEta: e.target.value })}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="modal-footer border-0 p-4 pt-0">
                    <button type="button" className="btn btn-outline-secondary px-4 rounded-pill" onClick={() => setShowAssignModal(false)} disabled={assigningRoles}>Cancel</button>
                    <button type="submit" className="btn btn-primary px-4 rounded-pill d-flex align-items-center shadow-sm" disabled={assigningRoles || (!assignData.coordinatorId && !assignData.developerId)}>
                      {assigningRoles ? <Loader2 size={16} className="me-2 spin" /> : <UserPlus size={16} className="me-2" />}
                      Assign & Notify
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        </>,
        document.body
      )}
      
      {/* Assignment Chat Modal */}
      {activeChatInvoice && createPortal(
        <>
          <div className="modal-backdrop fade show" style={{ zIndex: 1040, backgroundColor: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)' }}></div>
          <div className="modal fade show d-block" tabIndex="-1" style={{ zIndex: 1050 }}>
            <div className="modal-dialog modal-dialog-centered modal-lg">
              <div className="modal-content border-0 bg-transparent shadow-none">
                <AssignmentChat invoiceId={activeChatInvoice} onClose={() => setActiveChatInvoice(null)} />
              </div>
            </div>
          </div>
        </>,
        document.body
      )}`;
code = code.replace(oldModals, newModals);

// 7. Add Status badges to invoiceColumns
const oldColumns = /    \{ key: 'assignments', label: 'Assignments', render: \(row\) => \(\r?\n      <div className="d-flex flex-column gap-1">\r?\n        \{row\.has_device > 0 && \(\r?\n          row\.assigned_coordinator_name \? \r?\n            <div className="d-flex flex-column"><span className="fw-bold" style=\{\{ fontSize: '0\.8rem' \}\}>C: \{row\.assigned_coordinator_name\}<\/span><span className="text-muted" style=\{\{ fontSize: '0\.7rem' \}\}>\{row\.estimated_completion_date \? 'ETA: ' \+ new Date\(row\.estimated_completion_date\)\.toLocaleDateString\(\) : 'No ETA'\}<\/span><\/div> \r?\n            : <span className="text-muted fst-italic" style=\{\{ fontSize: '0\.8rem' \}\}>C: Unassigned<\/span>\r?\n        \)\}\r?\n        \{row\.has_subscription > 0 && \(\r?\n          row\.assigned_developer_name \? \r?\n            <div className="d-flex flex-column mt-1"><span className="fw-bold text-success" style=\{\{ fontSize: '0\.8rem' \}\}>D: \{row\.assigned_developer_name\}<\/span><span className="text-muted" style=\{\{ fontSize: '0\.7rem' \}\}>\{row\.developer_estimated_completion_date \? 'ETA: ' \+ new Date\(row\.developer_estimated_completion_date\)\.toLocaleDateString\(\) : 'No ETA'\}<\/span><\/div> \r?\n            : <span className="text-muted fst-italic mt-1" style=\{\{ fontSize: '0\.8rem' \}\}>D: Unassigned<\/span>\r?\n        \)\}\r?\n      <\/div>\r?\n    \) \},/s;
const newColumns = `    { key: 'assignments', label: 'Assignments', render: (row) => (
      <div className="d-flex flex-column gap-1">
        {row.has_device > 0 && (
          row.assigned_coordinator_name ? 
            <div className="d-flex flex-column"><span className="fw-bold" style={{ fontSize: '0.8rem' }}>C: {row.assigned_coordinator_name}</span><span className="text-muted" style={{ fontSize: '0.7rem' }}>{row.estimated_completion_date ? 'ETA: ' + new Date(row.estimated_completion_date).toLocaleDateString() : 'No ETA'}</span><span style={{fontSize: '0.65rem'}} className={'badge ' + (row.coordinator_status==='completed'?'bg-success':'bg-warning text-dark')}>{row.coordinator_status}</span></div> 
            : <span className="text-muted fst-italic" style={{ fontSize: '0.8rem' }}>C: Unassigned</span>
        )}
        {row.has_subscription > 0 && (
          row.assigned_developer_name ? 
            <div className="d-flex flex-column mt-1"><span className="fw-bold text-success" style={{ fontSize: '0.8rem' }}>D: {row.assigned_developer_name}</span><span className="text-muted" style={{ fontSize: '0.7rem' }}>{row.developer_estimated_completion_date ? 'ETA: ' + new Date(row.developer_estimated_completion_date).toLocaleDateString() : 'No ETA'}</span><span style={{fontSize: '0.65rem'}} className={'badge ' + (row.developer_status==='completed'?'bg-success':'bg-warning text-dark')}>{row.developer_status}</span></div> 
            : <span className="text-muted fst-italic mt-1" style={{ fontSize: '0.8rem' }}>D: Unassigned</span>
        )}
      </div>
    ) },`;
code = code.replace(oldColumns, newColumns);

fs.writeFileSync('src/pages/Invoices.jsx', code);
console.log('Successfully updated Invoices.jsx');
