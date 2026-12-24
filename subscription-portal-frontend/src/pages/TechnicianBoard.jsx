import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { API_URL } from '../config';
import { Link } from 'react-router-dom';
import { Wrench, Clock, AlertTriangle, CheckCircle, Truck, Search, ArrowRight } from 'lucide-react';
import SkeletonLoader from '../components/SkeletonLoader';

const COMPLETED_STATUSES = ['Completed', 'Approved'];

const PRIORITY_COLORS = { Critical: 'danger', High: 'warning', Medium: 'primary' };
const getPriorityColor = (priority) => PRIORITY_COLORS[priority] || 'secondary';

// Section heading shared by the active and completed lists
const SectionTitle = ({ icon: Icon, color, children }) => (
  <h6 className="fw-bold mb-2 d-flex align-items-center gap-2 text-dark">
    <Icon className={`text-${color}`} size={18} /> {children}
  </h6>
);

const EmptyState = ({ children }) => (
  <div className="text-center py-3 text-muted bg-light rounded-4 small">{children}</div>
);

export default function TechnicianBoard() {
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    fetchProjects();
  }, []);

  const fetchProjects = async () => {
    try {
      const res = await axios.get(`${API_URL}/projects`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      // Technician should only see projects assigned to them. Handled by backend.
      setProjects(res.data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const filteredProjects = projects.filter(p => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    const truckNum = (p.truck_number || p.truck_id || '').toLowerCase();
    return truckNum.includes(q);
  });

  const activeProjects = filteredProjects.filter(p => !COMPLETED_STATUSES.includes(p.status));
  const completedProjects = filteredProjects.filter(p => COMPLETED_STATUSES.includes(p.status));

  if (loading) {
    return <div className="container-fluid py-3" style={{ maxWidth: '800px', margin: '0 auto' }}><SkeletonLoader type="list" count={4} /></div>;
  }

  return (
    <div className="container-fluid compact-mobile-page" style={{ maxWidth: '1200px', margin: '0 auto' }}>
      <div className="mb-3 text-center">
        <h4 className="fw-bold text-primary mb-0 d-flex align-items-center justify-content-center gap-2">
          <Wrench size={20} /> My Installations
        </h4>
        <p className="text-muted small mb-0">View and manage your assigned installation jobs</p>
      </div>

      <div className="mb-3 position-relative mx-auto" style={{ maxWidth: '800px' }}>
        <Search className="position-absolute text-muted" size={16} style={{ left: '14px', top: '50%', transform: 'translateY(-50%)' }} />
        <input
          type="text"
          className="form-control form-control-premium ps-5 rounded-pill shadow-sm"
          placeholder="Search by Truck Number..."
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
        />
      </div>

      {/* Action Required and Recently Completed sit side by side from tablet width, stacked on phones */}
      <div className="row g-4">
      <div className="col-12 col-md-6">
      <SectionTitle icon={AlertTriangle} color="warning">Action Required ({activeProjects.length})</SectionTitle>
      <div className="d-flex flex-column gap-2">
        {activeProjects.length === 0 ? (
          <EmptyState>No active installations at the moment.</EmptyState>
        ) : (
          activeProjects.map(project => {
            const color = getPriorityColor(project.priority);
            return (
              <div key={project.id} className={`glass-card rounded-4 border p-3 mb-0 border-start border-4 border-${color}`}>
                <div className="d-flex justify-content-between align-items-start gap-2 mb-2">
                  <h6 className="fw-bold mb-0 text-dark text-break">{project.customer_name}</h6>
                  <span className={`badge bg-${color} bg-opacity-10 text-${color} flex-shrink-0`}>{project.priority}</span>
                </div>

                <div className="d-flex align-items-center flex-wrap gap-2 mb-1 small">
                  <span className="d-flex align-items-center gap-1 text-muted">
                    <Truck size={14} /> <strong className="text-dark">{project.truck_number || '—'}</strong>
                  </span>
                  <span className="badge bg-secondary-subtle text-secondary-emphasis border">{project.status}</span>
                </div>
                <div className="d-flex align-items-center gap-1 text-muted small mb-3">
                  <Clock size={14} /> ETA: <span className="text-dark fw-medium">{project.eta ? new Date(project.eta).toLocaleString() : '—'}</span>
                </div>

                <Link to={`/projects/${project.id}`} className="btn btn-primary btn-sm w-100 rounded-pill fw-semibold d-flex align-items-center justify-content-center gap-1">
                  Open Project <ArrowRight size={16} />
                </Link>
              </div>
            );
          })
        )}
      </div>
      </div>

      <div className="col-12 col-md-6">
      <SectionTitle icon={CheckCircle} color="success">Recently Completed</SectionTitle>
      <div className="d-flex flex-column gap-2">
        {completedProjects.slice(0, 5).map(project => (
          <div key={project.id} className="glass-card rounded-4 border px-3 py-2 mb-0 bg-light d-flex justify-content-between align-items-center gap-2">
            <div style={{ minWidth: 0 }}>
              <div className="fw-semibold small text-dark text-truncate">{project.customer_name}</div>
              <span className="text-muted" style={{ fontSize: '0.75rem' }}>
                Completed on {new Date(project.completed_at || project.approved_at || project.created_at).toLocaleDateString()}
              </span>
            </div>
            <Link to={`/projects/${project.id}`} className="btn btn-sm btn-outline-secondary rounded-pill flex-shrink-0">
              View
            </Link>
          </div>
        ))}
        {completedProjects.length === 0 && <EmptyState>No completed projects yet.</EmptyState>}
      </div>
      </div>
      </div>
    </div>
  );
}
