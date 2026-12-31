import React, { useState, useEffect } from 'react';
import { 
  Users, 
  CreditCard, 
  TrendingUp, 
  AlertTriangle, 
  Layers, 
  Activity,
  ArrowRight,
  Database,
  Calculator,
  Compass
} from 'lucide-react';
import axios from 'axios';
import { 
  AreaChart, 
  Area, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer 
} from 'recharts';
import StatCard from '../components/StatCard';
import SkeletonLoader from '../components/SkeletonLoader';
import { API_URL } from '../config';
import { dbTime } from '../utils/savedTime';

export default function Dashboard() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);


  useEffect(() => {
    fetchDashboardData();
  }, []);

  const fetchDashboardData = async () => {
    try {
      const token = localStorage.getItem('portal_token');
      const res = await axios.get(`${API_URL}/dashboard`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      setData(res.data);
      setLoading(false);
    } catch (err) {
      console.error(err);
      setError('Failed to load dashboard parameters. Please verify server status.');
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="py-4">
        <div className="d-flex justify-content-between align-items-center mb-4">
          <div className="skeleton-box" style={{ width: '200px', height: '32px' }}></div>
        </div>
        <SkeletonLoader count={4} />
        <div className="row mt-4">
          <div className="col-12 col-lg-8 mb-4">
            <div className="glass-card" style={{ height: '350px' }}>
              <div className="skeleton-box w-100 h-100"></div>
            </div>
          </div>
          <div className="col-12 col-lg-4 mb-4">
            <div className="glass-card" style={{ height: '350px' }}>
              <div className="skeleton-box w-100 h-100"></div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="alert alert-danger border-0 rounded-4 p-4 mt-4" role="alert">
        <h4 className="alert-heading fw-bold">Telemetry Error</h4>
        <p className="mb-0">{error}</p>
      </div>
    );
  }

  const { metrics, recent, charts } = data;

  return (
    <div className="py-2">
      {/* Welcome Row */}
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div>
          <h2 className="fw-extrabold" style={{ letterSpacing: '-0.8px' }}>Dashboard Overview</h2>
          <p className="text-muted" style={{ fontSize: '0.9rem' }}>Real-time platform subscriptions, quotas, and sales performance telemetry.</p>
        </div>
        <button className="btn btn-premium d-flex align-items-center gap-2" onClick={fetchDashboardData}>
          <Activity size={16} />
          <span>Refresh Telemetry</span>
        </button>
      </div>

      {/* Metrics Row 1 */}
      <div className="row">
        <div className="col-12 col-md-6 col-lg-3 mb-4">
          <StatCard 
            title="Total Revenue" 
            value={`₹${metrics.totalRevenue.toLocaleString('en-IN')}`} 
            icon={TrendingUp} 
            colorClass="success"
            description="Active billing volume"
          />
        </div>
        <div className="col-12 col-md-6 col-lg-3 mb-4">
          <StatCard 
            title="Monthly Recurring Revenue" 
            value={`₹${Math.round(metrics.mrr).toLocaleString('en-IN')}`} 
            icon={Calculator} 
            colorClass="primary"
            description="MRR normalization"
          />
        </div>
        <div className="col-12 col-md-6 col-lg-3 mb-4">
          <StatCard 
            title="Active Subscriptions" 
            value={metrics.activeSubscriptions} 
            icon={CreditCard} 
            colorClass="info"
            description={`${metrics.lifetimeSubscriptions} lifetime clients`}
          />
        </div>
        <div className="col-12 col-md-6 col-lg-3 mb-4">
          <StatCard 
            title="Expiring / Expired" 
            value={`${metrics.expiringSoonSubscriptions} / ${metrics.expiredSubscriptions}`} 
            icon={AlertTriangle} 
            colorClass={metrics.expiringSoonSubscriptions > 0 ? "warning" : "danger"}
            description="Renewal attention required"
          />
        </div>
      </div>

      {/* Metrics Row 2 */}
      <div className="row">
        <div className="col-12 col-md-6 col-lg-3 mb-4">
          <StatCard 
            title="Total Customers" 
            value={metrics.totalCustomers} 
            icon={Users} 
            colorClass="primary"
            description="Onboarded logistics firms"
          />
        </div>
        <div className="col-12 col-md-6 col-lg-3 mb-4">
          <StatCard 
            title="Addons Billing" 
            value={`₹${metrics.addonRevenue.toLocaleString('en-IN')}`} 
            icon={Layers} 
            colorClass="info"
            description="GST & E-Way quota upgrades"
          />
        </div>
        <div className="col-12 col-md-6 col-lg-3 mb-4">
          <StatCard 
            title="GST Fetches (Success)" 
            value={metrics.gstUsageSuccess} 
            icon={Database} 
            colorClass="success"
            description="Total verified filing requests"
          />
        </div>
        <div className="col-12 col-md-6 col-lg-3 mb-4">
          <StatCard 
            title="E-Way Fetches (Success)" 
            value={metrics.ewayUsageSuccess} 
            icon={Compass} 
            colorClass="info"
            description="Successful vehicle tracker requests"
          />
        </div>
      </div>

      {/* Charts and Tables */}
      <div className="row mt-2">
        {/* Sales Growth Chart */}
        <div className="col-12 col-lg-8 mb-4">
          <div className="glass-card h-100">
            <h5 className="fw-bold mb-4">Sales & Subscriptions Revenue Growth (6-Month trend)</h5>
            <div style={{ width: '100%', height: '280px' }}>
              <ResponsiveContainer>
                <AreaChart
                  data={charts.salesGrowth}
                  margin={{ top: 10, right: 30, left: 0, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="colorSales" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="var(--primary)" stopOpacity={0.4}/>
                      <stop offset="95%" stopColor="var(--primary)" stopOpacity={0.0}/>
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" />
                  <XAxis dataKey="month_name" stroke="var(--text-tertiary)" fontSize={12} />
                  <YAxis stroke="var(--text-tertiary)" fontSize={12} tickFormatter={(tick) => `₹${tick}`} />
                  <Tooltip 
                    contentStyle={{ 
                      backgroundColor: 'var(--bg-secondary)', 
                      borderColor: 'var(--border-color)', 
                      color: 'var(--text-primary)',
                      borderRadius: '10px'
                    }} 
                  />
                  <Area type="monotone" dataKey="sales_volume" name="Revenue" stroke="var(--primary)" strokeWidth={2} fillOpacity={1} fill="url(#colorSales)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        {/* Expiries & Actions */}
        <div className="col-12 col-lg-4 mb-4">
          <div className="glass-card h-100">
            <h5 className="fw-bold mb-3">Expiring Soon (Alerts)</h5>
            {recent.expiries.length === 0 ? (
              <div className="text-center text-muted py-5">
                <span style={{ fontSize: '0.85rem' }}>No subscriptions expiring within 15 days.</span>
              </div>
            ) : (
              <div className="d-flex flex-column gap-3">
                {recent.expiries.map(exp => (
                  <div key={exp.id} className="p-3 border rounded-3" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-tertiary)' }}>
                    <div className="d-flex justify-content-between align-items-center mb-1">
                      <span className="fw-bold text-truncate" style={{ fontSize: '0.85rem', maxWidth: '160px' }}>{exp.customer_name}</span>
                      <span className="badge-premium badge-premium-warning">7d Limit</span>
                    </div>
                    <div className="text-muted mb-2" style={{ fontSize: '0.75rem' }}>Plan: {exp.plan_name}</div>
                    <div className="text-danger fw-semibold" style={{ fontSize: '0.75rem' }}>
                      Expires: {new Date(exp.ends_at).toLocaleDateString('en-IN')}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="row">
        {/* Recent Purchases */}
        <div className="col-12 col-md-6 mb-4">
          <div className="glass-card">
            <h5 className="fw-bold mb-3">Recent Purchases</h5>
            <div className="table-responsive">
              <table className="table align-middle table-sm">
                <thead>
                  <tr className="text-muted" style={{ fontSize: '0.75rem' }}>
                    <th>Customer</th>
                    <th>Plan / Device</th>
                    <th>Amount</th>
                    <th>Date</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.purchases.map(p => (
                    <tr key={p.id} style={{ fontSize: '0.8rem' }}>
                      <td className="fw-bold" data-label="Customer">{p.customer_name}</td>
                      <td data-label="Item">{p.item_name}</td>
                      <td className="fw-semibold" data-label="Amount">₹{parseFloat(p.bought_price).toLocaleString('en-IN')}</td>
                      <td data-label="Date">{dbTime(p.purchased_at).toLocaleDateString('en-IN')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Recent Renewals */}
        <div className="col-12 col-md-6 mb-4">
          <div className="glass-card">
            <h5 className="fw-bold mb-3">Recent Renewals Log</h5>
            <div className="table-responsive">
              <table className="table align-middle table-sm">
                <thead>
                  <tr className="text-muted" style={{ fontSize: '0.75rem' }}>
                    <th>Customer</th>
                    <th>Plan</th>
                    <th>Price</th>
                    <th>Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.renewals.map((r, i) => (
                    <tr key={i} style={{ fontSize: '0.8rem' }}>
                      <td className="fw-bold" data-label="Customer">{r.customer_name}</td>
                      <td data-label="Plan">{r.planName}</td>
                      <td className="fw-semibold" data-label="Price">₹{parseFloat(r.renewalPrice).toLocaleString('en-IN')}</td>
                      <td data-label="Timestamp">{new Date(r.created_at).toLocaleString('en-IN')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
