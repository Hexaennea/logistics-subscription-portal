import React, { useState, useEffect } from 'react';
import { roleName } from '../utils/roles';
import { 
  History, 
  Search, 
  Calendar, 
  MapPin, 
  Globe, 
  User,
  Info
} from 'lucide-react';
import { API_URL } from '../config';
import axios from 'axios';
import { useLocation, useSearchParams } from 'react-router-dom';
import ReusableTable from '../components/ReusableTable';
import { showAlert } from '../utils/alerts';

export default function ActivityLogs() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit] = useState(20);
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  // Opened from a staff list: only that person's activity
  const [params, setParams] = useSearchParams();
  const userId = params.get('user') || '';
  const personName = useLocation().state?.name || 'one staff member';

  useEffect(() => {
    fetchLogs();
  }, [page, action, userId]);

  const fetchLogs = async (isSearchTrigger = false) => {
    setLoading(true);
    try {
      const token = localStorage.getItem('portal_token');
      const activePage = isSearchTrigger ? 1 : page;
      if (isSearchTrigger) setPage(1);

      const res = await axios.get(`${API_URL}/logs`, {
        headers: { Authorization: `Bearer ${token}` },
        params: {
          search,
          action,
          user: userId || undefined,
          page: activePage,
          limit
        }
      });
      setLogs(res.data.data);
      setTotal(res.data.pagination.total);
      setLoading(false);
    } catch (err) {
      console.error(err);
      showAlert('Failed to load activity logs.');
      setLoading(false);
    }
  };

  const handleSearchKeyPress = (e) => {
    if (e.key === 'Enter') {
      fetchLogs(true);
    }
  };

  const headers = ['Timestamp', 'Operator Email', 'Action Category', 'Metadata Details', 'IP Address'];
  
  const columns = [
    (row) => new Date(row.created_at).toLocaleString('en-IN'),
    'user_email',
    (row) => {
      let label = row.action;
      let theme = 'info';
      if (label.includes('delete') || label.includes('cancelled') || label.includes('deactivated')) theme = 'danger';
      if (label.includes('create') || label.includes('purchased') || label.includes('renewed')) theme = 'success';
      if (label.includes('edited') || label.includes('updated')) theme = 'warning';

      return (
        <span className={`badge-premium badge-premium-${theme} text-uppercase`} style={{ fontSize: '0.7rem' }}>
          {label.replace('_', ' ')}
        </span>
      );
    },
    (row) => {
      if (!row.details) return '-';
      // Format details nicely
      const d = row.details;
      let summaryText = "";
      try {
        if (d.planName) summaryText += `Plan: ${d.planName} `;
        if (d.companyName) summaryText += `Client: ${d.companyName} `;
        if (d.price) summaryText += `Price: ₹${d.price} `;
        if (d.invitee) summaryText += `Invited: ${d.invitee} `;
        if (d.newRole) summaryText += `New Role: ${roleName(d.newRole)} `;
        if (d.newEndsAt) summaryText += `Extended to: ${new Date(d.newEndsAt).toLocaleDateString('en-IN')} `;
        if (d.type) summaryText += `Addon: ${d.type} (Qty: ${d.quantity || 1}) `;
        if (d.ip) summaryText += `IP: ${d.ip}`;
        
        if (!summaryText) {
          summaryText = JSON.stringify(d);
        }
      } catch (_) {
        summaryText = String(d);
      }
      return <span className="text-muted text-truncate d-inline-block" style={{ maxWidth: '300px', fontSize: '0.85rem' }} title={JSON.stringify(d)}>{summaryText}</span>;
    },
    'ip_address'
  ];

  return (
    <div className="py-2">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div>
          <h2 className="fw-extrabold" style={{ letterSpacing: '-0.8px' }}>Security Audit Trail</h2>
          <p className="text-muted" style={{ fontSize: '0.9rem' }}>Comprehensive tracking of configuration updates, logins, catalog changes, and user roles updates.</p>
        </div>
      </div>

      {/* Filters */}
      <div className="glass-card mb-4 p-3 d-flex flex-column flex-md-row gap-3 justify-content-between align-items-center">
        <div className="position-relative w-100 style-search-container" style={{ maxWidth: '400px' }}>
          <Search 
            className="position-absolute text-muted" 
            size={18} 
            style={{ left: '12px', top: '50%', transform: 'translateY(-50%)' }} 
          />
          <input 
            type="text"
            className="form-control form-control-premium ps-5"
            placeholder="Search email... (Press Enter)"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyPress={handleSearchKeyPress}
          />
        </div>

        <div className="d-flex gap-3 w-100 justify-content-md-end style-filters-right" style={{ maxWidth: '400px' }}>
          <select 
            className="form-select form-control-premium"
            value={action}
            onChange={(e) => { setAction(e.target.value); setPage(1); }}
          >
            <option value="">All Action Types</option>
            <option value="login">Login</option>
            <option value="logout">Logout</option>
            <option value="plan_created">Plan Created</option>
            <option value="plan_edited">Plan Edited</option>
            <option value="plan_duplicated">Plan Duplicated</option>
            <option value="plan_deleted">Plan Deleted</option>
            <option value="subscription_purchased">Subscription Purchased</option>
            <option value="subscription_renewed">Subscription Renewed</option>
            <option value="subscription_cancelled">Subscription Cancelled</option>
            <option value="addon_assigned">Addon Assigned</option>
            <option value="user_invite">User Invited</option>
            <option value="user_role_updated">Role Configured</option>
          </select>
        </div>
      </div>

      {userId && (
        <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
          <span>Showing the activity of <strong>{personName}</strong></span>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => { setPage(1); setParams({}); }}>Show everyone</button>
        </div>
      )}

      {/* Table list */}
      <ReusableTable 
        headers={headers}
        data={logs}
        loading={loading}
        columns={columns}
        pagination={{
          total,
          page,
          limit,
          pages: Math.ceil(total / limit)
        }}
        onPageChange={setPage}
      />
    </div>
  );
}
