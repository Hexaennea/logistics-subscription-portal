import axios from 'axios';
import { API_URL } from '../config';

// Invoice HTML filled by the backend from the current invoice data (no PDF is generated on the server)
export const fetchInvoiceHtml = async (invoiceId) => {
  const token = localStorage.getItem('portal_token');
  const response = await axios.get(`${API_URL}/invoices/${invoiceId}/html`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    responseType: 'text'
  });
  return response.data;
};
