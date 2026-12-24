import React, { useState, useEffect } from 'react';
import {
  BarChart3,
  Download,
  Calendar,
  TrendingUp,
  PlusCircle,
  Database,
  RefreshCw
} from 'lucide-react';
import axios from 'axios';
import { useAuth } from '../App';
import ReusableTable from '../components/ReusableTable';
import { API_URL } from '../config';
import { showAlert } from '../utils/alerts';

export default function Reports() {
  const { checkPermission } = useAuth();
  const [reportType, setReportType] = useState('sales'); // sales, addons, usage
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reportData, setReportData] = useState([]);
  const [loading, setLoading] = useState(true);


  useEffect(() => {
    fetchReport();
  }, [reportType]);

  const fetchReport = async () => {
    setLoading(true);
    try {
      const token = localStorage.getItem('portal_token');
      const endpoint = `${API_URL}/reports/${reportType}`;

      const res = await axios.get(endpoint, {
        headers: { Authorization: `Bearer ${token}` },
        params: {
          startDate,
          endDate
        }
      });

      setReportData(res.data);
      setLoading(false);
    } catch (err) {
      console.error(err);
      showAlert('Failed to load report data.');
      setLoading(false);
    }
  };

  // Convert JSON to CSV and trigger browser download
  const handleExportCSV = () => {
    if (reportData.length === 0) {
      showAlert("No data available to export.", 'warning');
      return;
    }

    let headers = [];
    let csvContent = "";

    if (reportType === 'sales') {
      headers = ["Date", "Customer Name", "Plan Name", "Bought Price (INR)", "Status"];
      csvContent = [
        headers.join(","),
        ...reportData.map(row => [
          new Date(row.date).toLocaleDateString('en-IN'),
          `"${row.customer_name}"`,
          `"${row.plan_name}"`,
          row.bought_price,
          row.status
        ].join(","))
      ].join("\n");
    } else if (reportType === 'addons') {
      headers = ["Date", "Customer Name", "Addon Type", "Quantity Added", "Amount Paid (INR)", "Status"];
      csvContent = [
        headers.join(","),
        ...reportData.map(row => [
          new Date(row.date).toLocaleDateString('en-IN'),
          `"${row.customer_name}"`,
          row.addon_type,
          row.quantity,
          row.price,
          row.status
        ].join(","))
      ].join("\n");
    } else if (reportType === 'usage') {
      headers = ["Customer Name", "Plan Name", "Sub Status", "E-Way Limit", "E-Way Used", "E-Way Balance", "GST Limit", "GST Used", "GST Balance", "Active Trucks"];
      csvContent = [
        headers.join(","),
        ...reportData.map(row => [
          `"${row.customer_name}"`,
          `"${row.plan_name}"`,
          row.subscription_status,
          row.eway_total_limit,
          row.eway_used,
          row.eway_balance,
          row.gst_total_limit,
          row.gst_used,
          row.gst_balance,
          row.truck_count
        ].join(","))
      ].join("\n");
    }

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `Hexago_Report_${reportType}_${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const getTableConfig = () => {
    if (reportType === 'sales') {
      return {
        headers: ['Purchase Date', 'Customer Name', 'Plan Name', 'Bought Price', 'Billing Status'],
        columns: [
          (row) => new Date(row.date || row.purchased_at).toLocaleDateString('en-IN'),
          'customer_name',
          'plan_name',
          (row) => `₹${parseFloat(row.bought_price).toLocaleString('en-IN')}`,
          (row) => <span className={`badge-premium badge-premium-${row.status === 'active' ? 'success' : 'danger'}`}>{row.status}</span>
        ]
      };
    } else if (reportType === 'addons') {
      return {
        headers: ['Upgrade Date', 'Customer Name', 'Addon Type', 'Quantity Added', 'Billing Price', 'Billing Status'],
        columns: [
          (row) => new Date(row.date || row.purchased_at).toLocaleDateString('en-IN'),
          'customer_name',
          (row) => <span className="text-capitalize">{row.addon_type}</span>,
          'quantity',
          (row) => `₹${parseFloat(row.price).toLocaleString('en-IN')}`,
          (row) => <span className={`badge-premium badge-premium-${row.status === 'active' || row.status === 'consumed' ? 'success' : 'danger'}`}>{row.status}</span>
        ]
      };
    } else {
      return {
        headers: ['Customer Name', 'Plan Name', 'E-Way Balance', 'GST Balance', 'Vehicles Active'],
        columns: [
          'customer_name',
          'plan_name',
          (row) => `${row.eway_used} / ${row.eway_total_limit} (Bal: ${row.eway_balance})`,
          (row) => `${row.gst_used} / ${row.gst_total_limit} (Bal: ${row.gst_balance})`,
          (row) => `${row.truck_count} Trucks`
        ]
      };
    }
  };

  const config = getTableConfig();

  return (
    <div className="py-2">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div>
          <h2 className="fw-extrabold" style={{ letterSpacing: '-0.8px' }}>Analytics & Reports</h2>
          <p className="text-muted" style={{ fontSize: '0.9rem' }}>Aggregate client metrics, check financial revenues, and export CSV worksheets.</p>
        </div>
        {checkPermission('reports.export') && (
          <button className="btn btn-premium d-flex align-items-center gap-2" onClick={handleExportCSV}>
            <Download size={16} />
            <span>Export CSV</span>
          </button>
        )}
      </div>

      {/* Date filters and Selector */}
      <div className="glass-card mb-4 p-3 d-flex flex-column flex-md-row gap-3 justify-content-between align-items-center">
        <div className="d-flex gap-2 w-100 style-selector-container" style={{ maxWidth: '300px' }}>
          <button
            className={`btn btn-sm ${reportType === 'sales' ? 'btn-premium' : 'btn-outline-secondary'}`}
            onClick={() => setReportType('sales')}
            style={{ borderRadius: '10px' }}
          >
            Sales
          </button>
          <button
            className={`btn btn-sm ${reportType === 'addons' ? 'btn-premium' : 'btn-outline-secondary'}`}
            onClick={() => setReportType('addons')}
            style={{ borderRadius: '10px' }}
          >
            Addons
          </button>
          <button
            className={`btn btn-sm ${reportType === 'usage' ? 'btn-premium' : 'btn-outline-secondary'}`}
            onClick={() => setReportType('usage')}
            style={{ borderRadius: '10px' }}
          >
            Usages
          </button>
        </div>

        {reportType !== 'usage' && (
          <div className="d-flex gap-2 align-items-center w-100 justify-content-md-end style-date-range-container" style={{ maxWidth: '600px' }}>
            <div className="position-relative style-date-input">
              <input
                type="date"
                className="form-control form-control-premium py-1 px-3"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                style={{ fontSize: '0.85rem' }}
              />
            </div>
            <span className="text-muted" style={{ fontSize: '0.85rem' }}>to</span>
            <div className="position-relative style-date-input">
              <input
                type="date"
                className="form-control form-control-premium py-1 px-3"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                style={{ fontSize: '0.85rem' }}
              />
            </div>
            <button className="btn btn-premium d-flex align-items-center gap-1 py-1 px-3" onClick={fetchReport} style={{ fontSize: '0.85rem' }}>
              <RefreshCw size={14} />
              <span>Refresh</span>
            </button>
          </div>
        )}
      </div>

      {/* Reports Table */}
      <ReusableTable
        headers={config.headers}
        data={reportData}
        loading={loading}
        columns={config.columns}
      />
    </div>
  );
}
