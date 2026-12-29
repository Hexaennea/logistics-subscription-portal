import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { API_URL } from '../config';
import { Link } from 'react-router-dom';
import { ClipboardList, ClipboardCheck, Clock, Search, Filter, MessageCircle, Trash2, CheckCircle, XCircle } from 'lucide-react';
import SkeletonLoader from '../components/SkeletonLoader';
import TicketPanel from '../components/TicketPanel';

const BELOW_LAPTOP_QUERY = '(max-width: 991.98px)';

// Text and look of the confirmation pop-up for each project action
const CONFIRM_ACTIONS = {
  Approved: {
    title: 'Approve Installation',
    message: 'Approve and accept the installation project for',
    icon: CheckCircle,
    tone: 'success',
    confirmLabel: 'Approve',
    busyLabel: 'Approving...'
  },
  'Changes Requested': {
    title: 'Request Changes',
    message: 'Decline and send the installation project back for changes for',
    icon: XCircle,
    tone: 'danger',
    confirmLabel: 'Decline',
    busyLabel: 'Declining...',
    needsReason: true
  },
  delete: {
    title: 'Delete Project',
    message: 'Delete the installation project for',
    note: 'This action cannot be undone.',
    icon: Trash2,
    tone: 'danger',
    confirmLabel: 'Delete',
    busyLabel: 'Deleting...'
  }
};

const ONGOING_STATUSES = ['Assigned', 'Accepted', 'In Progress', 'Changes Requested'];

// reviewOnly: the Tickets Review page, with only the jobs technicians submitted for approval.
// reviewPage (Super Admin, Project Coordinator): a submitted job opens on its Review page, where it is approved or sent back.
// withOngoing (the Project Coordinator's page): also lists the jobs technicians are still working on,
// below the submitted ones, and opens a job in the ticket panel
export default function ProjectManagement({ reviewOnly = false, reviewPage = false, withOngoing = false }) {
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [openTicket, setOpenTicket] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [deletingId, setDeletingId] = useState(null);
  const [updatingStatusId, setUpdatingStatusId] = useState(null);
  const [isBelowLaptop, setIsBelowLaptop] = useState(() => window.matchMedia(BELOW_LAPTOP_QUERY).matches);

  useEffect(() => {
    fetchProjects();
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia(BELOW_LAPTOP_QUERY);
    const handleChange = (e) => setIsBelowLaptop(e.matches);
    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  const fetchProjects = async () => {
    try {
      const res = await axios.get(`${API_URL}/projects`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      setProjects(res.data);
      setLoadError('');
    } catch (err) {
      console.error(err);
      setLoadError(err.response?.data?.error || 'Failed to load tickets');
    } finally {
      setLoading(false);
    }
  };

  // Confirmation pop-up: { type: 'Approved' | 'Changes Requested' | 'delete', project }
  const [confirmAction, setConfirmAction] = useState(null);
  const [declineReason, setDeclineReason] = useState('');
  const [actionError, setActionError] = useState('');

  const openConfirm = (type, project) => {
    setDeclineReason('');
    setActionError('');
    setConfirmAction({ type, project });
  };

  const isActionBusy = Boolean(confirmAction) && (updatingStatusId === confirmAction.project.id || deletingId === confirmAction.project.id);

  const closeConfirm = () => {
    if (!isActionBusy) setConfirmAction(null);
  };

  const handleConfirmAction = async () => {
    const { type, project } = confirmAction;
    const config = CONFIRM_ACTIONS[type];
    const headers = { Authorization: `Bearer ${localStorage.getItem('portal_token')}` };

    if (config.needsReason && !declineReason.trim()) {
      setActionError('Please enter the reason for declining / requesting changes.');
      return;
    }
    setActionError('');

    const setBusyId = type === 'delete' ? setDeletingId : setUpdatingStatusId;
    setBusyId(project.id);
    try {
      if (type === 'delete') {
        await axios.delete(`${API_URL}/projects/${project.id}`, { headers });
        setProjects(prev => prev.filter(p => p.id !== project.id));
      } else {
        const remarks = type === 'Approved' ? 'Looks good. Approved.' : declineReason.trim();
        await axios.put(`${API_URL}/projects/${project.id}/status`, { status: type, remarks }, { headers });
        fetchProjects();
      }
      setConfirmAction(null);
    } catch (err) {
      console.error(err);
      setActionError(err.response?.data?.error || (type === 'delete' ? 'Failed to delete installation project' : 'Failed to update project status'));
    } finally {
      setBusyId(null);
    }
  };

  const inReview = (p) => p.status === 'Waiting Approval';
  const filteredProjects = projects.filter(p => {
    const searchLower = searchTerm.toLowerCase();
    const matchSearch = p.customer_name?.toLowerCase().includes(searchLower) ||
      p.assignment_id?.toLowerCase().includes(searchLower) ||
      p.truck_number?.toLowerCase().includes(searchLower) ||
      p.technician_name?.toLowerCase().includes(searchLower) ||
      p.coordinator_name?.toLowerCase().includes(searchLower);
    const matchStatus = reviewOnly
      ? inReview(p) || (withOngoing && Boolean(p.technician_id) && ONGOING_STATUSES.includes(p.status))
      : (statusFilter === 'All' || p.status === statusFilter);
    return matchSearch && matchStatus;
  });
  // Submitted jobs first, then the oldest
  if (withOngoing) filteredProjects.sort((a, b) => inReview(b) - inReview(a) || new Date(a.created_at) - new Date(b.created_at));

  const getStatusBadge = (status) => {
    switch (status) {
      case 'Assigned': return <span className="badge bg-secondary-subtle text-secondary border border-secondary-subtle px-2.5 py-1 rounded-pill fw-semibold text-nowrap" style={{ fontSize: '0.78rem' }}>Assigned</span>;
      case 'In Progress': return <span className="badge bg-primary-subtle text-primary border border-primary-subtle px-2.5 py-1 rounded-pill fw-semibold text-nowrap" style={{ fontSize: '0.78rem' }}>In Progress</span>;
      case 'Waiting Approval': return <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle px-2.5 py-1 rounded-pill fw-semibold text-nowrap" style={{ fontSize: '0.78rem' }}>Waiting Approval</span>;
      case 'Approved': return <span className="badge bg-success-subtle text-success border border-success-subtle px-2.5 py-1 rounded-pill fw-semibold text-nowrap" style={{ fontSize: '0.78rem' }}>Approved</span>;
      case 'Completed': return <span className="badge bg-success-subtle text-success border border-success-subtle px-2.5 py-1 rounded-pill fw-semibold text-nowrap" style={{ fontSize: '0.78rem' }}>Completed</span>;
      default: return <span className="badge bg-light text-dark border px-2.5 py-1 rounded-pill fw-semibold text-nowrap" style={{ fontSize: '0.78rem' }}>{status}</span>;
    }
  };

  const getPriorityBadge = (priority) => {
    switch (priority) {
      case 'Critical':
        return (
          <span className="badge bg-danger-subtle text-danger border border-danger-subtle px-2.5 py-1 rounded-pill fw-semibold text-nowrap" style={{ fontSize: '0.78rem' }}>
            Critical
          </span>
        );
      case 'High':
        return (
          <span className="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle px-2.5 py-1 rounded-pill fw-semibold text-nowrap" style={{ fontSize: '0.78rem' }}>
            High
          </span>
        );
      case 'Medium':
        return (
          <span className="badge bg-primary-subtle text-primary border border-primary-subtle px-2.5 py-1 rounded-pill fw-semibold text-nowrap" style={{ fontSize: '0.78rem' }}>
            Medium
          </span>
        );
      default:
        return (
          <span className="badge bg-secondary-subtle text-secondary border border-secondary-subtle px-2.5 py-1 rounded-pill fw-semibold text-nowrap" style={{ fontSize: '0.78rem' }}>
            {priority || 'Low'}
          </span>
        );
    }
  };

  // Columns are described once and used by both the table and the small-screen cards
  const PROJECT_COLUMNS = [
    {
      label: 'Invoice / Truck',
      width: '18%',
      minWidth: '150px',
      render: project => (
        <>
          <div className="text-primary fw-medium text-break">{project.assignment_id || 'N/A'}</div>
          <div className="small text-muted">{project.truck_number ? 'Truck: ' + project.truck_number : 'No truck assigned'}</div>
        </>
      )
    },
    {
      label: 'Technician',
      width: '13%',
      minWidth: '120px',
      render: project => project.technician_name
        ? <span className="text-dark">{project.technician_name}</span>
        : <span className="badge bg-danger-subtle text-danger border border-danger-subtle rounded-pill">Needs technician</span>
    },
    {
      label: 'Admin',
      width: '13%',
      minWidth: '120px',
      render: project => <span className="text-dark">{project.coordinator_name || 'Unassigned'}</span>
    },
    {
      label: 'Priority',
      width: '10%',
      minWidth: '95px',
      render: project => getPriorityBadge(project.priority)
    },
    {
      label: 'ETA',
      width: '14%',
      minWidth: '140px',
      render: project => (
        <span className="small text-muted text-nowrap">
          {project.eta ? new Date(project.eta).toLocaleString() : 'N/A'}
        </span>
      )
    },
    {
      label: 'Status',
      width: '11%',
      minWidth: '110px',
      render: project => getStatusBadge(project.status)
    }
  ];

  const renderCustomerCell = (project) => (
    <div className="d-flex align-items-center gap-2">
      <span className="text-break">{project.customer_name}</span>
      {project.unread_count > 0 && (
        <span className="badge bg-danger rounded-pill d-flex align-items-center gap-1 shadow-sm flex-shrink-0" title={`${project.unread_count} unread messages`}>
          <MessageCircle size={12} /> {project.unread_count}
        </span>
      )}
    </div>
  );

  const renderActions = (project) => (
    <div className="project-actions d-inline-flex flex-wrap justify-content-end align-items-center gap-1.5">
      {/* With reviewPage, jobs are approved or sent back there, not here */}
      {!reviewPage && inReview(project) && (
        <>
          <button
            onClick={() => openConfirm('Approved', project)}
            disabled={updatingStatusId === project.id}
            className="btn btn-sm btn-success fw-semibold rounded-pill px-2 py-1 d-inline-flex align-items-center justify-content-center gap-1 shadow-sm text-nowrap"
            style={{ width: '110px' }}
            title="Accept / Approve Installation"
          >
            {updatingStatusId === project.id ? <span className="spinner-border spinner-border-sm" /> : <CheckCircle size={14} />} Approve
          </button>
          <button
            onClick={() => openConfirm('Changes Requested', project)}
            disabled={updatingStatusId === project.id}
            className="btn btn-sm btn-outline-danger fw-semibold rounded-pill px-2 py-1 d-inline-flex align-items-center justify-content-center gap-1 shadow-sm text-nowrap"
            style={{ width: '110px' }}
            title="Decline / Request Changes"
          >
            {updatingStatusId === project.id ? <span className="spinner-border spinner-border-sm" /> : <XCircle size={14} />} Decline
          </button>
        </>
      )}
      <Link
        // A submitted job is reviewed on its own page, with the live device data
        to={reviewPage && inReview(project) ? `/tickets-review/${project.id}` : `/projects/${project.id}`}
        className="btn btn-sm btn-outline-primary fw-semibold rounded-pill px-2 py-1 d-inline-flex align-items-center justify-content-center text-nowrap shadow-sm"
        style={{ width: '110px' }}
        onClick={withOngoing && !inReview(project) ? (e) => { e.preventDefault(); setOpenTicket(project.id); } : undefined}
      >
        {reviewPage && inReview(project) ? 'Review' : 'View Details'}
      </Link>
    </div>
  );

  if (loading) {
    return <SkeletonLoader type="page" rows={6} cols={6} />;
  }

  return (
    <div className="container-fluid py-4">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div>
          <h2 className="fw-extrabold text-primary mb-1 d-flex align-items-center gap-2">
            {reviewOnly ? <><ClipboardCheck size={28} /> Tickets Review</> : <><ClipboardList size={28} /> Installation Projects</>}
          </h2>
          <p className="text-muted mb-0">{withOngoing ? 'Assigned jobs and jobs submitted by technicians for review' : reviewOnly ? 'Approve or decline the installations submitted by technicians' : 'Manage device installations and technician assignments'}</p>
        </div>
      </div>

      <div className="glass-card rounded-4 border p-4">
        {/* Nothing to search on an empty review list; stays while a search has no matches */}
        {!(reviewOnly && !searchTerm && filteredProjects.length === 0) && (
        <div className="d-flex flex-wrap gap-3 mb-4">
          <div className="flex-grow-1 position-relative" style={{ maxWidth: '400px' }}>
            <Search className="position-absolute top-50 translate-middle-y text-muted" size={18} style={{ left: '15px' }} />
            <input
              type="text"
              className="form-control form-control-premium ps-5"
              placeholder="Search by customer, truck, technician or admin..."
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
            />
          </div>
          {!reviewOnly && (
            <select className="form-select form-control-premium" style={{ width: '100%', maxWidth: '200px' }} value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
              <option value="All">All Status</option>
              <option value="Assigned">Assigned</option>
              <option value="In Progress">In Progress</option>
              <option value="Waiting Approval">Waiting Approval</option>
              <option value="Approved">Approved</option>
              <option value="Completed">Completed</option>
            </select>
          )}
        </div>
        )}

        {loadError && projects.length === 0 ? (
          <div className="text-center py-4" role="alert">
            <p className="text-danger mb-2">{loadError}</p>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={fetchProjects}>Try again</button>
          </div>
        ) : filteredProjects.length === 0 ? (
          <div className="text-center py-4 text-muted">{reviewOnly && !searchTerm ? (withOngoing ? 'No assigned tickets or jobs waiting for review' : 'No tickets waiting for review') : 'No tickets found'}</div>
        ) : isBelowLaptop ? (
          // Below laptop width: one card per project, customer on top, "LABEL: value" lines below
          <div className="d-flex flex-column gap-2">
            {filteredProjects.map(project => (
              <div key={project.id} className="bg-white border rounded-3 overflow-hidden shadow-sm">
                <div className="px-3 py-2 border-bottom bg-light fw-bold" style={{ fontSize: '0.9rem' }}>{renderCustomerCell(project)}</div>
                <div className="px-3 py-2">
                  {PROJECT_COLUMNS.map(({ label, render }) => (
                    <div key={label} className="d-flex justify-content-between align-items-center gap-3 py-1.5 border-bottom border-light" style={{ fontSize: '0.82rem' }}>
                      <span className="text-muted fw-semibold text-uppercase flex-shrink-0" style={{ fontSize: '0.7rem' }}>{label}:</span>
                      <span className="text-end">{render(project)}</span>
                    </div>
                  ))}
                </div>
                <div className="px-3 py-2 border-top bg-light bg-opacity-50">{renderActions(project)}</div>
              </div>
            ))}
          </div>
        ) : (
          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0 w-100">
              <thead className="table-light">
                <tr>
                  <th className="py-3 px-3 fw-semibold text-secondary" style={{ width: '20%', minWidth: '160px' }}>Customer</th>
                  {PROJECT_COLUMNS.map(({ label, width, minWidth }) => (
                    <th key={label} className="py-3 px-3 fw-semibold text-secondary" style={{ width, minWidth }}>{label}</th>
                  ))}
                  <th className="py-3 px-3 text-end fw-semibold text-secondary" style={{ width: '1%', minWidth: '130px', whiteSpace: 'nowrap' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredProjects.map(project => (
                  <tr key={project.id}>
                    <td className="fw-semibold px-3 py-3" style={{ width: '20%', minWidth: '160px' }}>{renderCustomerCell(project)}</td>
                    {PROJECT_COLUMNS.map(({ label, width, minWidth, render }) => (
                      <td key={label} className="px-3 py-3" style={{ width, minWidth }}>{render(project)}</td>
                    ))}
                    <td className="text-end px-3 py-3" style={{ width: '1%', minWidth: '130px', whiteSpace: 'nowrap' }}>{renderActions(project)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {withOngoing && <TicketPanel ticketId={openTicket} onClose={() => setOpenTicket(null)} onChanged={fetchProjects} />}

      {confirmAction && (() => {
        const config = CONFIRM_ACTIONS[confirmAction.type];
        const Icon = config.icon;
        return createPortal(
          <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }} onClick={closeConfirm}>
            <div className="modal-dialog modal-dialog-centered" onClick={e => e.stopPropagation()}>
              <div className="modal-content border-0 rounded-4 shadow modal-content-premium">
                <div className="modal-body p-4 text-center">
                  <div className="mb-3 d-flex justify-content-center">
                    <div className={`bg-${config.tone} bg-opacity-10 text-${config.tone} p-3 rounded-circle`}>
                      <Icon size={32} />
                    </div>
                  </div>
                  <h4 className="fw-bold mb-2">{config.title}</h4>
                  <p className="text-muted mb-3">
                    {config.message} <strong className="text-body">{confirmAction.project.customer_name}</strong>
                    {confirmAction.project.assignment_id && <> ({confirmAction.project.assignment_id})</>}?
                    {config.note && <><br />{config.note}</>}
                  </p>
                  {config.needsReason && (
                    <textarea
                      className="form-control form-control-premium mb-3 text-start"
                      rows={3}
                      placeholder="Reason for declining / requesting changes..."
                      value={declineReason}
                      onChange={e => { setDeclineReason(e.target.value); setActionError(''); }}
                      disabled={isActionBusy}
                      autoFocus
                    />
                  )}
                  {actionError && <div className="alert alert-danger border-0 rounded-3 py-2 px-3 mb-3 small text-start">{actionError}</div>}
                  <div className="d-flex justify-content-center gap-3">
                    <button type="button" className="btn btn-light px-4" onClick={closeConfirm} disabled={isActionBusy}>
                      Cancel
                    </button>
                    <button type="button" className={`btn btn-${config.tone} px-4`} onClick={handleConfirmAction} disabled={isActionBusy}>
                      {isActionBusy
                        ? <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true" />{config.busyLabel}</>
                        : config.confirmLabel}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        );
      })()}
    </div>
  );
}

