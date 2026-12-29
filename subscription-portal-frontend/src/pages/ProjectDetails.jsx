import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { API_URL } from '../config';
import { technicianLabel } from '../utils/technicians';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../App';
import { CheckSquare, UploadCloud, MessageSquare, Clock, User, CheckCircle, AlertCircle, X, Download, Image as ImageIcon, Wrench, ArrowLeft, Trash2, Paperclip, Search, Settings, ChevronDown, ChevronUp, Lock } from 'lucide-react';
import { showAlert, showConfirm, showToast } from '../utils/alerts';
import * as XLSX from 'xlsx';
import Select from '../components/AppSelect';
import PhotoInput, { UploadedFileButton } from '../components/PhotoInput';
import { compressImage } from '../utils/compressImage';
import { etaError, todayInputMin } from '../utils/validation';
import { parseCalibrationFile, CALIBRATION_FILE_ACCEPT } from '../utils/parseCalibrationFile';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import SkeletonLoader from '../components/SkeletonLoader';
import { Photos, Steps } from '../components/TicketPanel';
import { buildSteps } from './technician/jobHelpers';

// Chat attachment helpers. Stored files are named "<uuid>_<original name>"; signed URLs add a query string.
const CHAT_MAX_FILE_MB = 10;
const chatFileName = (url) => {
  try {
    const last = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    return last.replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}_/i, '') || 'Attachment';
  } catch {
    return 'Attachment';
  }
};
const isChatImage = (url) => /\.(jpe?g|png|gif|webp|bmp|svg)$/i.test(chatFileName(url));

// Chat text with every web address (http://, https:// or www.) turned into a link that opens in a new tab.
// Trailing punctuation such as "." or ")" stays as text, so "see https://x.com." links only https://x.com
const CHAT_URL_RE = /((?:https?:\/\/|www\.)[^\s<]+)/gi;
const ChatText = ({ text, isMine }) => (
  <div className="chat-text">
    {String(text).split(CHAT_URL_RE).map((part, i) => {
      if (i % 2 === 0) return part; // split with a capture group puts the URLs at odd indexes
      const url = part.replace(/[.,!?;:'")\]]+$/, '');
      const rest = part.slice(url.length);
      return (
        <React.Fragment key={i}>
          <a
            href={/^https?:\/\//i.test(url) ? url : `https://${url}`}
            target="_blank"
            rel="noopener noreferrer"
            className={`text-decoration-underline ${isMine ? 'text-white' : 'link-primary'}`}
          >
            {url}
          </a>
          {rest}
        </React.Fragment>
      );
    })}
  </div>
);

// One chat attachment: images show as a thumbnail that opens in the page viewer (onOpenImage);
// other files, or an image that fails to load, show as a file button that opens in a new tab
const ChatAttachment = ({ url: latestUrl, isMine, onOpenImage }) => {
  // The 15s background refresh returns a freshly signed URL each time (valid 12h). The thumbnail
  // keeps the URL it loaded with, so it doesn't re-download and flicker on every refresh.
  const [imageUrl, setImageUrl] = useState(latestUrl);
  // URL that failed to load. If a newer URL arrives later (e.g. the first one was unsigned or
  // expired), the thumbnail retries with it instead of staying on the file-name button.
  const [failedUrl, setFailedUrl] = useState(null);
  const name = chatFileName(latestUrl);
  const previewUrl = failedUrl === imageUrl && latestUrl !== imageUrl ? latestUrl : imageUrl;
  const showPreview = isChatImage(latestUrl) && failedUrl !== previewUrl;

  if (showPreview) {
    return (
      <button type="button" className="chat-image-btn d-block mt-2 p-0 border-0 bg-transparent" onClick={() => onOpenImage({ url: previewUrl, name })} title={`View ${name}`}>
        <img
          src={previewUrl}
          alt={name}
          className="chat-image rounded-3 border"
          onLoad={() => { if (previewUrl !== imageUrl) setImageUrl(previewUrl); }}
          onError={() => { setImageUrl(previewUrl); setFailedUrl(previewUrl); }}
        />
      </button>
    );
  }
  return (
    <a href={latestUrl} target="_blank" rel="noreferrer" className={`chat-file btn btn-sm mt-2 ${isMine ? 'btn-light text-primary' : 'btn-outline-primary'} d-flex align-items-center gap-2`} title={name}>
      <Download size={14} className="flex-shrink-0" />
      <span className="text-truncate">{name}</span>
    </a>
  );
};

// Full-size image shown over the page; closes on the backdrop, the X button or Escape
const ChatImageViewer = ({ image, onClose }) => {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div className="chat-image-viewer" role="dialog" aria-modal="true" aria-label={image.name} onClick={onClose}>
      <div className="chat-image-viewer-bar d-flex align-items-center gap-2" onClick={e => e.stopPropagation()}>
        <span className="text-truncate flex-grow-1" title={image.name}>{image.name}</span>
        <a href={image.url} target="_blank" rel="noreferrer" className="btn btn-sm btn-light d-flex align-items-center gap-1 flex-shrink-0">
          <Download size={14} /> <span className="d-none d-sm-inline">Open original</span>
        </a>
        <button type="button" className="btn btn-sm btn-light flex-shrink-0" onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>
      </div>
      <img src={image.url} alt={image.name} className="chat-image-viewer-img" onClick={e => e.stopPropagation()} />
    </div>,
    document.body
  );
};

// Uploads from phones on weak networks: allow time, and retry once if the connection dropped
const UPLOAD_TIMEOUT_MS = 120000;
const putWithRetry = async (url, data, config) => {
  try {
    return await axios.put(url, data, { timeout: UPLOAD_TIMEOUT_MS, ...config });
  } catch (err) {
    if (err.response) throw err; // server answered; a retry won't help
    return axios.put(url, data, { timeout: UPLOAD_TIMEOUT_MS, ...config });
  }
};

export default function ProjectDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, checkPermission } = useAuth();
  const [project, setProject] = useState(null);
  const [history, setHistory] = useState([]);
  const [availableDevices, setAvailableDevices] = useState([]);
  const [availableSims, setAvailableSims] = useState([]);
  const [selectedInventory, setSelectedInventory] = useState({});
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('overview'); // overview, checklist, proofs, chat, timeline
  const [deviceSearchQuery, setDeviceSearchQuery] = useState('');
  const [openAccordion, setOpenAccordion] = useState(null);
  const [expandedDevices, setExpandedDevices] = useState({});

  const toggleDevice = (id) => {
    setExpandedDevices(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleAccordion = (id) => {
    setOpenAccordion(prev => prev === id ? null : id);
  };

  const [filesToUpload, setFilesToUpload] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [chatMessage, setChatMessage] = useState('');
  const [chatAttachment, setChatAttachment] = useState(null);
  const chatFileInputRef = useRef(null);
  const [chatViewerImage, setChatViewerImage] = useState(null); // { url, name } shown in the page viewer
  const closeChatViewer = React.useCallback(() => setChatViewerImage(null), []);
  const [sendingMsg, setSendingMsg] = useState(false);
  const [updatingItem, setUpdatingItem] = useState(null);
  // Photos picked for checklist items, keyed by step/device/SIM id, waiting for "Mark as Completed"
  const [pendingFiles, setPendingFiles] = useState({});
  const setPendingFile = (key, file) => setPendingFiles(prev => ({ ...prev, [key]: file }));

  const [calibrationData, setCalibrationData] = useState([]);
  const [calibrationFile, setCalibrationFile] = useState(null);
  const [calibrationError, setCalibrationError] = useState('');
  const [isUploadingCalibration, setIsUploadingCalibration] = useState(false);
  const [showCalibrationModal, setShowCalibrationModal] = useState(false);
  const [odometer, setOdometer] = useState('');
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  // Assignment Edit State
  const [portalUsers, setPortalUsers] = useState([]);
  const [editMode, setEditMode] = useState(false);
  const [editData, setEditData] = useState({
    coordinator_id: '',
    technician_id: '',
    priority: 'Medium',
    eta: ''
  });

  // Reassign technician (only while status is 'Assigned', i.e. before the technician accepts)
  const [showReassignModal, setShowReassignModal] = useState(false);
  const [reassignForm, setReassignForm] = useState({ technician_id: '', remarks: '' });
  const [reassignLoading, setReassignLoading] = useState(false);

  const { guard: guardEdit, markClean: markEditClean } = useUnsavedChanges(editData, editMode);
  const { guard: guardReassign } = useUnsavedChanges(reassignForm, showReassignModal);

  const lastMessageCountRef = useRef(0);
  const [unreadCount, setUnreadCount] = useState(0);
  const activeTabRef = useRef(activeTab);

  const markMessagesAsRead = async () => {
    try {
      await axios.put(`${API_URL}/projects/${id}/messages/read`, {}, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      setProject(prev => {
        if (!prev) return prev;
        return {
          ...prev,
          messages: prev.messages.map(m => m.sender_id !== user.id && !m.read_at ? { ...m, read_at: new Date().toISOString() } : m)
        };
      });
    } catch (err) {
      console.error('Failed to mark messages as read', err);
    }
  };

  useEffect(() => {
    activeTabRef.current = activeTab;
    if (activeTab === 'chat') {
      if (unreadCount > 0) {
        markMessagesAsRead();
      }
      setUnreadCount(0);
    }
  }, [activeTab, unreadCount]);

  useEffect(() => {
    if (Notification.permission !== 'granted' && Notification.permission !== 'denied') {
      Notification.requestPermission();
    }

    if (!checkPermission('projects.view') && !checkPermission('projects.technician')) {
      navigate('/');
      return;
    }
    fetchProjectDetails();
    fetchAvailableInventory();

    // Background refresh for chat/status updates; skipped while the tab is hidden
    const interval = setInterval(() => {
      if (document.hidden) return;
      fetchProjectDetails(true);
    }, 15000);

    return () => clearInterval(interval);
  }, [id]);

  const fetchAvailableInventory = async () => {
    try {
      const [devRes, simRes] = await Promise.all([
        axios.get(`${API_URL}/inventory/available`, {
          headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
        }),
        axios.get(`${API_URL}/inventory/available-sims`, {
          headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
        })
      ]);
      setAvailableDevices(devRes.data);
      setAvailableSims(simRes.data);
    } catch (err) {
      console.error('Failed to fetch available inventory', err);
    }
  };

  const fetchProjectDetails = async (isSilent = false) => {
    try {
      if (!isSilent) setLoading(true);
      const token = localStorage.getItem('portal_token');
      const [projRes, usersRes] = await Promise.all([
        axios.get(`${API_URL}/projects/${id}`, { headers: { Authorization: `Bearer ${token}` } }),
        axios.get(`${API_URL}/auth/users/assignable`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => ({ data: [] }))
      ]);
      setProject(projRes.data);
      if (projRes.data?.existingCalibration && Array.isArray(projRes.data.existingCalibration) && projRes.data.existingCalibration.length > 0) {
        setCalibrationData(prev => prev.length > 0 ? prev : projRes.data.existingCalibration);
      }

      if (!isSilent) {
        setPortalUsers(usersRes.data || []);
        setEditData({
          coordinator_id: projRes.data.coordinator_id || '',
          technician_id: projRes.data.technician_id || '',
          priority: projRes.data.priority || 'Medium',
          eta: projRes.data.eta ? new Date(projRes.data.eta).toISOString().slice(0, 16) : ''
        });
        markEditClean();
        lastMessageCountRef.current = projRes.data.messages?.length || 0;
        const initialUnread = (projRes.data.messages || []).filter(m => m.sender_id !== user.id && !m.read_at).length;
        setUnreadCount(initialUnread);
      } else {
        const currentCount = projRes.data.messages?.length || 0;
        if (currentCount > lastMessageCountRef.current) {
          const newMsgs = projRes.data.messages.slice(lastMessageCountRef.current);
          const hasOthersMsg = newMsgs.some(m => m.sender_id !== user.id);

          if (hasOthersMsg) {
            if (activeTabRef.current !== 'chat') {
              setUnreadCount(prev => prev + newMsgs.filter(m => m.sender_id !== user.id).length);
            }
            const lastMsg = newMsgs.filter(m => m.sender_id !== user.id).pop();
            if (lastMsg) {
              if (activeTabRef.current !== 'chat') {
                showToast(`New message from ${lastMsg.sender_name}`, lastMsg.message ? (lastMsg.message.length > 30 ? lastMsg.message.substring(0, 30) + '...' : lastMsg.message) : 'Sent an attachment', 'info');
              }
              if (Notification.permission === 'granted') {
                new Notification(`New message from ${lastMsg.sender_name}`, { body: lastMsg.message || 'Sent an attachment' });
              }
            }
          }
          lastMessageCountRef.current = currentCount;
        }
      }
    } catch (err) {
      console.error(err);
      if (err.response?.status === 404) navigate('/projects');
      // Moved to another Project Coordinator (e.g. the invoice's coordinator was changed)
      if (err.response?.status === 403) {
        showAlert(err.response?.data?.error || 'This project is assigned to another Project Coordinator.');
        navigate('/projects');
      }
    } finally {
      if (!isSilent) setLoading(false);
    }
  };

  const saveAssignment = async () => {
    if (editData.technician_id && !editData.eta) return showAlert('ETA is required when a technician is assigned.');
    const dateError = etaError(editData.eta, project?.eta ? new Date(project.eta).toISOString().slice(0, 16) : '');
    if (dateError) return showAlert(dateError);
    try {
      setLoading(true);
      await axios.put(`${API_URL}/projects/${id}`, editData, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      setEditMode(false);
      await fetchProjectDetails();
    } catch (err) {
      console.error(err);
      showAlert('Failed to save assignment details');
      setLoading(false);
    }
  };

  const openReassignModal = () => {
    setReassignForm({ technician_id: '', remarks: '' });
    setShowReassignModal(true);
  };

  const handleReassign = async (e) => {
    e.preventDefault();
    if (!reassignForm.technician_id) return showAlert('Select a technician');
    setReassignLoading(true);
    try {
      const res = await axios.put(`${API_URL}/projects/${id}/reassign-technician`, { technician_id: reassignForm.technician_id, remarks: reassignForm.remarks.trim() }, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      setShowReassignModal(false);
      showToast('Success', res.data?.message || 'Technician reassigned', 'success');
      await fetchProjectDetails();
    } catch (err) {
      showAlert(err.response?.data?.message || 'Failed to reassign technician');
    } finally {
      setReassignLoading(false);
    }
  };

  const updateStatus = async (newStatus, remarks = '') => {
    if (newStatus !== 'Changes Requested') {
      const confirmResult = await showConfirm(`Are you sure you want to change the status to '${newStatus}'?`);
      if (!confirmResult.isConfirmed) return;
    }
    try {
      setLoading(true);
      await axios.put(`${API_URL}/projects/${id}/status`, { status: newStatus, remarks }, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      await fetchProjectDetails();
    } catch (err) {
      console.error(err);
      showAlert(err.response?.data?.message || 'Failed to update status');
      setLoading(false);
    }
  };

  const updateDeviceFlow = async (deviceId, stepId, file, currentCompleted, remarks, isReplacing = false) => {
    try {
      setUpdatingItem(stepId);
      const formData = new FormData();
      formData.append('completed', isReplacing ? true : !currentCompleted);
      if (file) formData.append('file', file);
      if (remarks) formData.append('remarks', remarks);

      const res = await putWithRetry(`${API_URL}/projects/${id}/devices/${deviceId}/flow/${stepId}`, formData, {
        headers: {
          Authorization: `Bearer ${localStorage.getItem('portal_token')}`
        }
      });

      const fileUrl = res.data.file_url;
      setPendingFile(stepId, null);
      
      setProject(prev => {
        const newDevicesToFit = prev.devicesToFit.map(d => {
          if (d.id === deviceId) {
            return {
              ...d,
              flow_steps: d.flow_steps.map(s => {
                if (s.id === stepId) {
                  return { ...s, completed: isReplacing ? 1 : (!currentCompleted ? 1 : 0), uploaded_file_url: fileUrl || s.uploaded_file_url };
                }
                return s;
              })
            };
          }
          return d;
        });
        
        newDevicesToFit.forEach(d => {
          if (d.id === deviceId) {
            const allComplete = d.flow_steps.every(s => s.completed === 1);
            d.status = allComplete ? 'Completed' : 'Pending';
          }
        });
        
        return { ...prev, devicesToFit: newDevicesToFit };
      });

      if (isReplacing) {
        showToast('Success', 'File replaced successfully', 'success');
      }
    } catch (err) {
      console.error(err);
      showAlert(err.response?.data?.error || 'Failed to update flow step');
    } finally {
      setUpdatingItem(null);
    }
  };

  const deleteStepFile = async (deviceId, stepId) => {
    const confirmDelete = await showConfirm('Delete File', 'Are you sure you want to delete this uploaded file?');
    if (!confirmDelete) return;

    try {
      setUpdatingItem(stepId);
      await axios.put(`${API_URL}/projects/${id}/devices/${deviceId}/flow/${stepId}`, { clearFile: true }, {
        headers: { 
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('portal_token')}` 
        }
      });

      setProject(prev => {
        const newDevicesToFit = prev.devicesToFit.map(d => {
          if (d.id === deviceId) {
            return {
              ...d,
              uploaded_file_url: null,
              flow_steps: d.flow_steps.map(s => {
                if (s.id === stepId) {
                  return { ...s, uploaded_file_url: null };
                }
                return s;
              })
            };
          }
          return d;
        });
        return { ...prev, devicesToFit: newDevicesToFit };
      });
      showToast('Success', 'File deleted successfully', 'success');
      await fetchProjectDetails(true);
    } catch (err) {
      console.error(err);
      showAlert(err.response?.data?.error || 'Failed to delete file');
    } finally {
      setUpdatingItem(null);
    }
  };

  const saveDeviceInfo = async (deviceId, imei, macId, inventoryId) => {
    try {
      setUpdatingItem(`info-${deviceId}`);
      await axios.put(`${API_URL}/projects/${id}/devices/${deviceId}/info`, {
        imei,
        mac_id: macId,
        inventory_id: inventoryId
      }, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      
      setProject(prev => {
        const newDevicesToFit = prev.devicesToFit.map(d => {
          if (d.id === deviceId) {
            return { ...d, imei, mac_id: macId, inventory_id: inventoryId };
          }
          return d;
        });
        return { ...prev, devicesToFit: newDevicesToFit };
      });
      
      Swal.fire({
        icon: 'success',
        title: 'Saved!',
        text: 'Device identifiers saved successfully.',
        timer: 1500,
        showConfirmButton: false
      });
    } catch (err) {
      console.error(err);
      showAlert(err.response?.data?.error || 'Failed to save device information.');
    } finally {
      setUpdatingItem(null);
    }
  };

  const updateDeviceComplete = async (deviceId, file, currentCompleted, remarks, simNumber = null, inventoryId = null) => {
    try {
      setUpdatingItem(deviceId);
      const formData = new FormData();
      formData.append('completed', !currentCompleted);
      if (file) formData.append('file', file);
      if (remarks) formData.append('remarks', remarks);
      if (simNumber) formData.append('sim_number', simNumber);
      if (inventoryId) formData.append('inventory_id', inventoryId);

      const res = await putWithRetry(`${API_URL}/projects/${id}/devices/${deviceId}/complete`, formData, {
        headers: {
          Authorization: `Bearer ${localStorage.getItem('portal_token')}`
        }
      });

      const fileUrl = res.data.file_url;
      setPendingFile(deviceId, null);
      
      setProject(prev => {
        const newDevicesToFit = prev.devicesToFit.map(d => {
          if (d.id === deviceId) {
            return {
              ...d,
              status: !currentCompleted ? 'Completed' : 'Pending',
              uploaded_file_url: fileUrl || d.uploaded_file_url,
              remarks: remarks !== undefined ? remarks : d.remarks,
              sim_number: simNumber !== null ? simNumber : d.sim_number,
              inventory_id: inventoryId !== null ? inventoryId : d.inventory_id
            };
          }
          return d;
        });
        
        return { ...prev, devicesToFit: newDevicesToFit };
      });
    } catch (err) {
      console.error(err);
      showAlert('Failed to update device status');
    } finally {
      setUpdatingItem(null);
    }
  };

  const toggleChecklist = async (itemId, currentStatus) => {
    try {
      setUpdatingItem(itemId);
      await axios.put(`${API_URL}/projects/${id}/checklist/${itemId}`, { completed: !currentStatus }, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      setProject(prev => ({
        ...prev,
        checklist: prev.checklist.map(c => c.id === itemId ? { ...c, completed: !currentStatus ? 1 : 0 } : c)
      }));
    } catch (err) {
      console.error(err);
      showAlert('Failed to update checklist item');
    } finally {
      setUpdatingItem(null);
    }
  };

  const handleUploadProofs = async () => {
    if (filesToUpload.length === 0) return;
    setUploading(true);
    const formData = new FormData();
    const preparedFiles = await Promise.all(filesToUpload.map(compressImage));
    for (const file of preparedFiles) {
      formData.append('files', file);
    }

    try {
      await axios.post(`${API_URL}/projects/${id}/files`, formData, {
        timeout: UPLOAD_TIMEOUT_MS,
        headers: {
          Authorization: `Bearer ${localStorage.getItem('portal_token')}`
        }
      });
      setFilesToUpload([]);
      await fetchProjectDetails();
    } catch (err) {
      console.error(err);
      showAlert(err.response?.data?.error || 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteProof = async (fileId) => {
    const confirmDelete = await showConfirm('Delete Proof', 'Are you sure you want to delete this file?');
    if (!confirmDelete) return;

    try {
      await axios.delete(`${API_URL}/projects/${id}/files/${fileId}`, {
        headers: {
          Authorization: `Bearer ${localStorage.getItem('portal_token')}`
        }
      });
      showToast('File deleted successfully', 'success');
      await fetchProjectDetails();
    } catch (err) {
      console.error(err);
      showAlert('Failed to delete file');
    }
  };

  // Clearing the input's value lets the same file be picked again after it was removed or sent
  const clearChatAttachment = () => {
    setChatAttachment(null);
    if (chatFileInputRef.current) chatFileInputRef.current.value = '';
  };

  const handleChatFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > CHAT_MAX_FILE_MB * 1024 * 1024) {
      showAlert(`File is too large. Maximum size is ${CHAT_MAX_FILE_MB} MB.`);
      e.target.value = '';
      return;
    }
    setChatAttachment(file);
  };

  const handleSendMessage = async (e) => {
    e.preventDefault();
    const text = chatMessage.trim();
    if (!text && !chatAttachment) return;
    setSendingMsg(true);

    const formData = new FormData();
    if (text) formData.append('message', text);
    if (chatAttachment) formData.append('attachment', chatAttachment);

    try {
      await axios.post(`${API_URL}/projects/${id}/messages`, formData, {
        timeout: UPLOAD_TIMEOUT_MS,
        headers: {
          Authorization: `Bearer ${localStorage.getItem('portal_token')}`
        }
      });
      setChatMessage('');
      clearChatAttachment();
      await fetchProjectDetails(true);
    } catch (err) {
      console.error(err);
      showAlert(err.response?.data?.error || err.response?.data?.message || 'Failed to send message. Please try again.');
    } finally {
      setSendingMsg(false);
    }
  };

  const handleDownloadTemplate = () => {
    const data = [];
    for (let i = 0; i <= 500; i += 10) {
      data.push({ liters: i, sensor: '' });
    }
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Fuel Calibration");
    XLSX.writeFile(wb, "Fuel_Calibration_Template.xlsx");
  };

  const handleUploadCalibration = (e) => {
    const file = e.target.files[0];
    // Always reset the input so re-picking the same (corrected) file fires onChange again;
    // the File object itself is kept in state for the step upload
    e.target.value = null;
    if (!file) return;

    setCalibrationError('');
    parseCalibrationFile(file)
      .then(data => {
        setCalibrationFile(file);
        setCalibrationData(data);
      })
      .catch(err => {
        // Drop any earlier parse so an invalid file can't be submitted with stale data
        setCalibrationFile(null);
        setCalibrationData([]);
        setCalibrationError(err.message);
      });
  };

  const submitCalibration = async () => {
    if (calibrationData.length === 0) return;
    setIsUploadingCalibration(true);
    try {
      await axios.post(`${API_URL}/projects/${id}/calibration`, { calibration: calibrationData, odometer }, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      showToast('Success', 'Fuel calibration uploaded successfully', 'success');
      setCalibrationData([]);
    } catch (err) {
      console.error(err);
      showAlert(err.response?.data?.error || 'Failed to upload calibration');
    } finally {
      setIsUploadingCalibration(false);
    }
  };

  if (loading && !project) return <SkeletonLoader type="detail" />;
  if (!project) return null;

  const isTechnician = user?.id == project?.technician_id || user?.role?.toLowerCase() === 'technician';
  const isCoordinator = user?.id == project?.coordinator_id || 
                        user?.role?.toLowerCase() === 'project coordinator' || 
                        user?.role?.toLowerCase() === 'coordinator';
  const canApprove = checkPermission('projects.view') && (
    isCoordinator ||
    !project.coordinator_id ||
    user?.role === 'Admin' ||
    user?.role === 'Super Admin' ||
    user?.role === 'Sales Admin' ||
    user?.role === 'Project Coordinator'
  );

  const canReassign = project.status === 'Assigned' && (
    user?.role === 'Project Coordinator' || ['Admin', 'Super Admin'].includes(user?.role) || String(user?.id) === String(project.coordinator_id)
  );
  const technicianOptions = portalUsers
    .filter(u => u.role === 'Technician' && String(u.id) !== String(project.technician_id))
    .map(u => ({ value: u.id, label: technicianLabel(u) }));

  const allMainDevices = (project?.devicesToFit || []).filter(d => d.device_type !== 'sim');
  const allSims = (project?.devicesToFit || []).filter(d => d.device_type === 'sim');
  const simsPerDevice = allMainDevices.length > 0 ? Math.ceil(allSims.length / allMainDevices.length) : 0;

  const devicesWithSims = allMainDevices.length > 0 
    ? allMainDevices.map((device, index) => {
        const assignedSims = allSims.slice(index * simsPerDevice, (index + 1) * simsPerDevice);
        return { ...device, assignedSims };
      })
    : allSims.map(sim => ({ ...sim, assignedSims: [] })); // Fallback if only SIMs exist

  const filteredDevicesWithSims = devicesWithSims.filter(d => 
    d.device_name.toLowerCase().includes(deviceSearchQuery.toLowerCase())
  );

  const allChecklistCompleted = project.devicesToFit && project.devicesToFit.length > 0 
    ? project.devicesToFit.every(d => d.flow_steps.length > 0 ? d.flow_steps.every(s => s.completed === 1) : d.status === 'Completed')
    : (project.checklist && project.checklist.length > 0 
        ? project.checklist.every(item => item.completed === 1) 
        : true);

  const getStatusBadgeClass = (status) => {
    switch (status) {
      case 'Changes Requested': return 'bg-danger text-white';
      case 'Waiting Approval': return 'bg-warning text-dark';
      case 'Approved':
      case 'Completed': return 'bg-success text-white';
      case 'In Progress': return 'bg-primary text-white';
      case 'Accepted': return 'bg-info text-dark';
      default: return 'bg-secondary text-white';
    }
  };

  // Checklist and proof uploads unlock only once the job is accepted and the installation started
  const installationNotStarted = ['Assigned', 'Accepted'].includes(project.status);
  const renderNotStartedNotice = (what) => (
    <div className="alert alert-warning py-2 px-3 mb-4 d-flex align-items-center gap-2 shadow-sm border-warning">
      <AlertCircle size={18} className="text-warning flex-shrink-0" />
      <span className="fw-medium text-dark small">Please <strong>Accept Job</strong> and click <strong>Start Installation</strong> to unlock {what}.</span>
    </div>
  );

  const changesRequestedHistory = project.history?.slice().reverse().find(h => h.status === 'Changes Requested');
  const rejectionReason = changesRequestedHistory ? changesRequestedHistory.remarks : null;

  return (
    <div className="container-fluid compact-mobile-page" style={{ maxWidth: '1000px', margin: '0 auto' }}>
      {/* Header section (a plain block on phones, a card from md up) */}
      <div className="glass-card rounded-4 border p-4 mb-4 mobile-flat">
        {/* Row 1: back arrow + customer name (left) · people (right) */}
        <div className="d-flex align-items-center gap-2">
          <button type="button" className="btn btn-link text-reset p-0 d-flex align-items-center flex-shrink-0 project-back-btn" onClick={() => navigate(-1)} title="Back" aria-label="Back">
            <ArrowLeft size={20} />
          </button>
          <h3 className="fw-extrabold text-primary mb-0 text-break flex-grow-1" style={{ minWidth: 0 }}>{project.customer_name}</h3>
          <div className="d-flex flex-wrap justify-content-end column-gap-3 row-gap-1 text-muted small fw-medium flex-shrink-0">
            <span className="d-none d-md-flex align-items-center gap-1"><User size={16} /> Coordinator: {project.coordinator_name}</span>
            <span className="d-flex align-items-center gap-1"><Wrench size={16} /> Tech: {project.technician_name || 'Unassigned'}</span>
          </div>
        </div>

        {/* Row 2: status + truck (left) · ETA (right) */}
        <div className="d-flex align-items-center justify-content-between flex-nowrap gap-2 mt-2">
          <div className="d-flex align-items-center gap-2 flex-wrap" style={{ minWidth: 0 }}>
            <span className={`badge ${getStatusBadgeClass(project.status)} px-2 py-1`}>{project.status}</span>
            <span className="badge bg-light text-dark border">Truck: {project.truck_number || '—'}</span>
          </div>
          <span className="text-muted small text-end">
            ETA: {project.eta ? new Date(project.eta).toLocaleString() : '—'}
          </span>
        </div>

        {(canApprove && user.role === 'Sales Admin') || canReassign ? (
          <div className="d-flex flex-wrap justify-content-md-end gap-2">
            {canApprove && user.role === 'Sales Admin' && (
              <button className="btn btn-sm btn-outline-primary mt-2" onClick={() => guardEdit(() => setEditMode(!editMode))}>
                {editMode ? 'Cancel Edit' : 'Edit Assignment'}
              </button>
            )}
            {canReassign && (
              <button className="btn btn-sm btn-outline-primary mt-2 d-inline-flex align-items-center gap-1" onClick={openReassignModal}>
                <Wrench size={14} /> Reassign Technician
              </button>
            )}
          </div>
        ) : null}

        {project.status === 'Changes Requested' && rejectionReason && (
          <div className="alert mt-3 mb-0 d-flex align-items-start gap-2 py-3 px-3 rounded-3" style={{ backgroundColor: 'var(--surface-danger, #fff5f5)', border: '1px solid var(--border-danger, #ffcaca)' }}>
            <AlertCircle size={20} className="mt-1 flex-shrink-0 text-danger" />
            <div>
              <span className="fw-bold text-danger d-block mb-1 fs-6">Changes Requested</span>
              <span className="text-dark">{rejectionReason}</span>
            </div>
          </div>
        )}

        {showReassignModal && createPortal(
          <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
            <div className="modal-dialog modal-dialog-centered">
              <form className="modal-content border-0 rounded-4 shadow-lg modal-content-premium" onSubmit={handleReassign}>
                <div className="modal-header border-bottom p-4">
                  <h5 className="modal-title fw-extrabold d-flex align-items-center gap-2">
                    <Wrench size={20} className="text-primary" /> Reassign Technician
                  </h5>
                  <button type="button" className="btn-close" onClick={() => guardReassign(() => setShowReassignModal(false))}></button>
                </div>
                <div className="modal-body p-4">
                  <p className="text-muted small mb-3">
                    Current technician: <strong className="text-dark">{project.technician_name || 'Unassigned'}</strong>. The project can be reassigned until the technician accepts it.
                  </p>
                  <label className="form-label small fw-semibold mb-1">New Technician <span className="text-danger">*</span></label>
                  <Select
                    options={technicianOptions}
                    value={technicianOptions.find(o => o.value === reassignForm.technician_id) || null}
                    onChange={opt => setReassignForm(prev => ({ ...prev, technician_id: opt ? opt.value : '' }))}
                    placeholder="Select Technician..."
                    isClearable
                    menuPortalTarget={document.body}
                    styles={{ menuPortal: base => ({ ...base, zIndex: 9999 }) }}
                  />
                  <label className="form-label small fw-semibold mb-1 mt-3">Remarks <span className="text-muted fw-normal">(optional)</span></label>
                  <textarea
                    className="form-control form-control-premium"
                    rows="2"
                    placeholder="Reason for reassignment..."
                    value={reassignForm.remarks}
                    onChange={e => setReassignForm(prev => ({ ...prev, remarks: e.target.value }))}
                  />
                </div>
                <div className="modal-footer border-top p-4 bg-light rounded-bottom-4">
                  <button type="button" className="btn btn-secondary px-4 fw-semibold" onClick={() => guardReassign(() => setShowReassignModal(false))} disabled={reassignLoading}>Cancel</button>
                  <button type="submit" className="btn btn-primary px-4 fw-bold d-flex align-items-center gap-2" disabled={reassignLoading || !reassignForm.technician_id}>
                    {reassignLoading && <span className="spinner-border spinner-border-sm"></span>}
                    <span>Reassign</span>
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

        {editMode && (
          <div className="mt-4 pt-3 border-top bg-light p-3 rounded-4">
            <h6 className="fw-bold mb-3">Update Assignment Details</h6>
            <div className="row g-3">
              <div className="col-md-6">
                <label className="form-label small text-muted mb-1">Coordinator</label>
                <select className="form-select form-control-premium" value={editData.coordinator_id} onChange={e => setEditData({ ...editData, coordinator_id: e.target.value })}>
                  <option value="">Select Coordinator...</option>
                  {portalUsers.filter(u => u.role === 'Project Coordinator').map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </div>
              <div className="col-md-6">
                <label className="form-label small text-muted mb-1">Technician</label>
                <select className="form-select form-control-premium" value={editData.technician_id} onChange={e => setEditData({ ...editData, technician_id: e.target.value })}>
                  <option value="">Select Technician...</option>
                  {portalUsers.filter(u => u.role === 'Technician').map(u => <option key={u.id} value={u.id}>{technicianLabel(u)}</option>)}
                </select>
              </div>
              <div className="col-md-6">
                <label className="form-label small text-muted mb-1">Priority</label>
                <select className="form-select form-control-premium" value={editData.priority} onChange={e => setEditData({ ...editData, priority: e.target.value })}>
                  <option value="Low">Low</option>
                  <option value="Medium">Medium</option>
                  <option value="High">High</option>
                  <option value="Critical">Critical</option>
                </select>
              </div>
              <div className="col-md-6">
                <label className="form-label small text-muted mb-1">ETA {editData.technician_id && <span className="text-danger">*</span>}</label>
                <input type="datetime-local" className="form-control form-control-premium" min={todayInputMin()} value={editData.eta} onChange={e => setEditData({ ...editData, eta: e.target.value })} />
              </div>
              <div className="col-12 mt-3 text-end">
                <button className="btn btn-primary px-4 fw-semibold" onClick={saveAssignment}>Save Details</button>
              </div>
            </div>
          </div>
        )}

        {/* Action Buttons based on status and role */}
        <div className="mt-3 mt-md-4 pt-3 border-top d-flex gap-2 flex-wrap project-status-actions">
          {isTechnician && project.status === 'Assigned' && (
            <button className="btn btn-primary fw-semibold d-flex align-items-center justify-content-center gap-2" disabled={loading} onClick={() => updateStatus('Accepted')}>
              {loading ? <span className="spinner-border spinner-border-sm" /> : <CheckCircle size={18} />} Accept Job
            </button>
          )}
          {isTechnician && project.status === 'Accepted' && (
            <button className="btn btn-warning fw-semibold text-dark d-flex align-items-center justify-content-center gap-2" disabled={loading} onClick={() => updateStatus('In Progress')}>
              {loading ? <span className="spinner-border spinner-border-sm" /> : <Wrench size={18} />} Start Installation
            </button>
          )}
          {/* The step-by-step checklist is filled in and submitted on the job's own screen */}
          {isTechnician && project.step_checklist && ['In Progress', 'Changes Requested'].includes(project.status) && (
            <Link className="btn btn-primary fw-semibold" to={`/my-tickets?ticket=${project.id}`}>Open the checklist</Link>
          )}
          {isTechnician && !project.step_checklist && ['In Progress', 'Changes Requested'].includes(project.status) && (
            <div className="d-flex flex-column flex-md-row align-items-stretch align-items-md-center gap-2 gap-md-3 w-100">
              {(() => {
                const hasProofs = project.files?.length > 0;
                const blockReason = !allChecklistCompleted
                  ? 'Please complete all checklist items to unlock submission.'
                  : (!hasProofs ? 'Please upload at least one installation proof to unlock submission.' : '');
                return (
                  <>
                    <button
                      className="btn btn-success fw-semibold"
                      disabled={loading || !!blockReason}
                      onClick={() => updateStatus('Waiting Approval')}
                      title={blockReason}
                    >
                      {loading ? <span className="spinner-border spinner-border-sm me-2" /> : null} Submit for Approval
                    </button>
                    {blockReason && (
                      <span className="text-danger small fw-medium d-flex align-items-center gap-1">
                        <AlertCircle size={16} />
                        {blockReason}
                      </span>
                    )}
                  </>
                );
              })()}
            </div>
          )}

          {canApprove && project.status === 'Waiting Approval' && (
            <>
              <button className="btn btn-success fw-semibold d-flex align-items-center gap-2" disabled={loading} onClick={() => updateStatus('Approved', 'Looks good. Approved.')}>
                {loading ? <span className="spinner-border spinner-border-sm" /> : <CheckCircle size={18} />} Approve Installation
              </button>
              <button className="btn btn-danger fw-semibold d-flex align-items-center gap-2" disabled={loading} onClick={() => setShowRejectModal(true)}>
                {loading ? <span className="spinner-border spinner-border-sm" /> : <X size={18} />} Request Changes
              </button>
            </>
          )}
        </div>
      </div>

      {/* Tabs */}
      {/* One row on small screens: the tabs share the width equally instead of wrapping or scrolling */}
      <ul className="nav nav-pills mb-3 mb-md-4 gap-1 gap-md-2 flex-nowrap project-tabs" style={{ backgroundColor: 'var(--bg-secondary)', padding: '0.4rem', borderRadius: '1rem' }}>
        {['overview', 'checklist', 'proofs', 'chat', 'timeline'].map(tab => (
          <li className="nav-item" key={tab}>
            <button
              className={`nav-link rounded-pill fw-semibold text-capitalize text-nowrap px-3 px-md-4 d-flex align-items-center gap-2 ${activeTab === tab ? 'active shadow-sm' : 'text-muted hover-bg-light'}`}
              onClick={() => setActiveTab(tab)}
            >
              {tab}
              {tab === 'chat' && unreadCount > 0 && (
                <span className="badge bg-danger rounded-pill shadow-sm">{unreadCount}</span>
              )}
            </button>
          </li>
        ))}
      </ul>

      {/* Tab Content */}
      <div className="glass-card rounded-4 border p-4 bg-white project-tab-content mobile-flat">

        {/* OVERVIEW */}
        {activeTab === 'overview' && (
          <div>
            <h5 className="fw-bold mb-4">Project Overview</h5>
            {/* Tiles from md up; a plain label / value list on phones (info-tile) */}
            <div className="row g-4">
              {[
                { label: 'Priority', value: project.priority, col: 'col-md-6', bold: true },
                { label: 'Invoice / Assignment ID', value: project.assignment_id || '—', col: 'col-md-6', bold: true },
                { label: 'Initial Remarks', value: project.remarks || 'No initial remarks provided.', col: 'col-12' }
              ].map(({ label, value, col, bold }) => (
                <div className={col} key={label}>
                  <div className="p-3 bg-light rounded-3 border info-tile">
                    <div className="text-muted small mb-1">{label}</div>
                    <div className={`text-dark ${bold ? 'fw-bold' : ''}`}>{value}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* CHECKLIST */}
        {activeTab === 'checklist' && project.step_checklist && (
          <div className="d-grid gap-3"><Steps job={project} steps={buildSteps(project)} /><Photos job={project} steps={buildSteps(project)} /></div>
        )}
        {activeTab === 'checklist' && !project.step_checklist && (
          <div>
            <h5 className="fw-bold mb-4">Installation Checklist</h5>
            {installationNotStarted && renderNotStartedNotice('the checklist')}
            
            {project.devicesToFit && project.devicesToFit.length > 0 && (
              <div className="mb-4">
                <div className="input-group shadow-sm">
                  <span className="input-group-text bg-white text-muted border-end-0">
                    <Search size={18} />
                  </span>
                  <input
                    type="text"
                    className="form-control border-start-0 ps-0 focus-ring"
                    placeholder="Search devices by name..."
                    value={deviceSearchQuery}
                    onChange={e => setDeviceSearchQuery(e.target.value)}
                  />
                </div>
              </div>
            )}

            <div className="pe-md-2 pb-1 custom-scrollbar" style={{ maxHeight: '60vh', overflowY: 'auto' }}>
              {project.devicesToFit && project.devicesToFit.length > 0 ? (
                <div className="d-flex flex-column gap-3">
                  {filteredDevicesWithSims.map((device, dIndex) => {
                    const isFullyCompleted = device.status === 'Completed' && (!device.assignedSims || device.assignedSims.every(sim => sim.status === 'Completed'));
                    return (
                    <div className="card border-0 rounded-4 shadow-sm overflow-hidden device-block" key={device.id}>
                      <div 
                        className="card-header bg-white border-bottom py-3 d-flex justify-content-between align-items-center"
                        style={{ cursor: 'pointer' }}
                        onClick={() => toggleDevice(device.id)}
                      >
                        {/* Name side shrinks/wraps; badge + arrow never get pushed past the card edge */}
                        <div className="d-flex align-items-center gap-2 gap-md-3" style={{ minWidth: 0 }}>
                          <div className={`p-2 rounded-circle flex-shrink-0 ${isFullyCompleted ? 'bg-success bg-opacity-10 text-success' : 'bg-primary bg-opacity-10 text-primary'}`}>
                            {isFullyCompleted ? <CheckCircle size={20} /> : <Settings size={20} />}
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <span className="d-block text-dark fw-bold text-break">{device.device_name} <span className="text-muted fw-normal">({device.device_type})</span></span>
                          </div>
                        </div>
                        <div className="d-flex align-items-center gap-2 gap-md-3 flex-shrink-0">
                          {isFullyCompleted ? (
                            <span className="badge bg-success rounded-pill px-3 py-2">Completed</span>
                          ) : (
                            <span className="badge bg-warning text-dark rounded-pill px-3 py-2">Pending</span>
                          )}
                          {expandedDevices[device.id] ? <ChevronUp size={20} className="text-muted" /> : <ChevronDown size={20} className="text-muted" />}
                        </div>
                      </div>
                      {expandedDevices[device.id] && (
                        <div className="card-body bg-light bg-opacity-50 p-4">
                          {/* Device Information Card */}
                          <div className="card border-0 shadow-sm mb-4 border-start border-4 border-secondary sub-block">
                            <div className="card-header bg-white border-bottom-0 pt-3 pb-0">
                              <h6 className="fw-bold mb-0 text-secondary">Device Identifiers</h6>
                            </div>
                            <div className="card-body">
                              <div className="row g-3">
                                {device.imei && (
                                  <div className="col-md-6">
                                    <div className="p-2 bg-light rounded-3 border info-tile">
                                      <div className="small text-muted mb-1">IMEI Number</div>
                                      <div className="fw-semibold text-dark font-monospace">{device.imei}</div>
                                    </div>
                                  </div>
                                )}
                                {device.mac_id && (
                                  <div className="col-md-6">
                                    <div className="p-2 bg-light rounded-3 border info-tile">
                                      <div className="small text-muted mb-1">MAC ID</div>
                                      <div className="fw-semibold text-dark font-monospace">{device.mac_id}</div>
                                    </div>
                                  </div>
                                )}
                                {device.sim_number && (
                                  <div className="col-md-6">
                                    <div className="p-2 bg-light rounded-3 border info-tile">
                                      <div className="small text-muted mb-1">SIM Number</div>
                                      <div className="fw-semibold text-dark font-monospace">{device.sim_number}</div>
                                    </div>
                                  </div>
                                )}
                                {device.sim_provider && (
                                  <div className="col-md-6">
                                    <div className="p-2 bg-light rounded-3 border info-tile">
                                      <div className="small text-muted mb-1">SIM Provider</div>
                                      <div className="fw-semibold text-dark">{device.sim_provider}</div>
                                    </div>
                                  </div>
                                )}
                                {!device.imei && !device.mac_id && !device.sim_number && (
                                  <div className="col-12">
                                    <div className="alert alert-warning py-2 px-3 mb-0 d-flex align-items-center gap-2">
                                      <AlertCircle size={16} />
                                      <span className="small">No device allocated from inventory yet.</span>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>

                          {device.flow_steps.length === 0 ? (
                            <div className="card border-0 shadow-sm sub-block">
                              <div className="card-body p-3">
                                <div className="mb-3 p-3 bg-white rounded-3 border">
                                  <p className="small text-muted mb-2"><strong className="text-dark">Required Upload:</strong> Photo or File</p>
                                  {device.uploaded_file_url ? (
                                    <div className="d-flex align-items-center gap-2">
                                      <UploadedFileButton url={device.uploaded_file_url} />
                                    </div>
                                  ) : device.status === 'Completed' ? (
                                    <p className="small text-muted mb-0">No file was uploaded for this device.</p>
                                  ) : (
                                    <PhotoInput
                                      value={pendingFiles[device.id] || null}
                                      onChange={(file) => setPendingFile(device.id, file)}
                                      allowDocuments
                                      disabled={(!isTechnician && !canApprove) || ['Assigned', 'Accepted', 'Approved', 'Completed'].includes(project.status)}
                                    />
                                  )}
                                </div>
                                <div className="mb-3">
                                  <input type="text" className="form-control form-control-sm" placeholder="Remarks (optional)" id={`remarks-${device.id}`} defaultValue={device.remarks || ''} disabled={device.status === 'Completed' || (!isTechnician && !canApprove) || ['Assigned', 'Accepted', 'Approved', 'Completed'].includes(project.status)} />
                                </div>
                                {device.status !== 'Completed' ? (
                                  <button 
                                    className="btn btn-primary btn-sm px-4 d-flex align-items-center gap-2"
                                    disabled={updatingItem === device.id || (!isTechnician && !canApprove) || ['Assigned', 'Accepted', 'Approved', 'Completed'].includes(project.status)}
                                    onClick={() => {
                                      const file = pendingFiles[device.id] || null;
                                      if (!file) {
                                        showAlert('A file upload is required for this device.');
                                        return;
                                      }
                                      const remarks = document.getElementById(`remarks-${device.id}`).value;
                                      updateDeviceComplete(device.id, file, false, remarks);
                                    }}
                                  >
                                    {updatingItem === device.id ? <span className="spinner-border spinner-border-sm" /> : <CheckCircle size={16} />}
                                    Mark as Completed
                                  </button>
                                ) : (
                                  <button 
                                    className="btn btn-outline-danger btn-sm px-3 d-flex align-items-center gap-1"
                                    disabled={updatingItem === device.id || (!isTechnician && !canApprove) || ['Assigned', 'Accepted', 'Approved', 'Completed'].includes(project.status)}
                                    onClick={() => updateDeviceComplete(device.id, null, true, '')}
                                  >
                                    {updatingItem === device.id ? <span className="spinner-border spinner-border-sm" /> : <Trash2 size={14} />}
                                    Undo
                                  </button>
                                )}
                              </div>
                            </div>
                          ) : (
                            device.flow_steps.map((step, sIndex) => {
                              const firstIncompleteIndex = device.flow_steps.findIndex(s => s.completed !== 1);
                              const isStepLocked = firstIncompleteIndex !== -1 && sIndex > firstIncompleteIndex;
                              const blockingStepNumber = firstIncompleteIndex !== -1 ? firstIncompleteIndex + 1 : sIndex;
                              const isFuelStep = Boolean(step.is_fuel_calibration == 1 || step.is_fuel_calibration === true);

                              return (
                                <div key={step.id} className={`card border-0 shadow-sm mb-3 position-relative overflow-hidden sub-block ${isStepLocked ? 'bg-light bg-opacity-50' : ''}`}>
                                  <div className="card-body p-3">
                                    {/* Header - Always visible */}
                                    {/* Title takes the free width; the status badge stays at the right; the
                                        "complete step N first" hint sits on its own line under the title */}
                                    <div className="d-flex justify-content-between align-items-start gap-2 mb-2">
                                      <div style={{ minWidth: 0 }}>
                                        <h6 className="fw-bold mb-0 text-dark text-break">Step {sIndex + 1}: {step.step_name}</h6>
                                        {isStepLocked && (
                                          <span className="badge bg-secondary opacity-75 d-inline-flex align-items-center gap-1 fw-normal mt-1">
                                            <Lock size={12} /> Complete Step {blockingStepNumber} First
                                          </span>
                                        )}
                                      </div>
                                      {step.completed === 1 ? (
                                        <span className="badge bg-success flex-shrink-0 d-inline-flex align-items-center"><CheckCircle size={12} className="me-1"/>Completed</span>
                                      ) : (
                                        <span className="badge bg-secondary flex-shrink-0">{isStepLocked ? 'Locked' : 'Pending'}</span>
                                      )}
                                    </div>
                                    
                                    {/* Requirement Description - Always visible */}
                                    {(step.requires_file == 1 || isFuelStep) && (
                                      <div className="mb-2">
                                        <p className="small text-muted mb-0"><strong className="text-dark">Requirement:</strong> {step.file_description || (isFuelStep ? 'Fuel Calibration File (.xlsx)' : 'Photo / File')}</p>
                                      </div>
                                    )}

                                    {/* Locked Banner or Interactive Controls */}
                                    {isStepLocked ? (
                                      <div className="p-3 bg-white rounded-3 border text-muted mt-2 d-flex align-items-start gap-2">
                                        <Lock size={16} className="text-secondary flex-shrink-0 mt-1" />
                                        <span className="small fw-medium">Locked until Step {blockingStepNumber} ({device.flow_steps[firstIncompleteIndex]?.step_name}) is completed</span>
                                      </div>
                                    ) : (
                                      <div className="transition-all mt-2">
                                        {isFuelStep ? (
                                          <div className="mb-3 p-3 bg-light rounded-3 border">
                                            <div className="d-flex justify-content-between align-items-center mb-3">
                                              <h6 className="fw-bold mb-0 text-primary d-flex align-items-center gap-2">
                                                Fuel Calibration
                                              </h6>
                                              {step.uploaded_file_url && (
                                                <UploadedFileButton url={step.uploaded_file_url} />
                                              )}
                                            </div>

                                            <div className="d-flex flex-wrap align-items-center gap-3 mb-3">
                                              <button type="button" className="btn btn-outline-primary d-flex align-items-center gap-2" onClick={handleDownloadTemplate}>
                                                <Download size={16} />
                                                <span>Download Template</span>
                                              </button>

                                              <label className="btn btn-primary d-flex align-items-center gap-2 mb-0" style={{ cursor: 'pointer' }}>
                                                <UploadCloud size={16} />
                                                <span>Upload Filled Excel</span>
                                                <input 
                                                  type="file" 
                                                  accept={CALIBRATION_FILE_ACCEPT}
                                                  style={{ display: 'none' }} 
                                                  disabled={(!isTechnician && !canApprove) || ['Assigned', 'Accepted', 'Approved', 'Completed'].includes(project.status)} 
                                                  onChange={handleUploadCalibration}
                                                />
                                              </label>
                                            </div>

                                            {calibrationError && (
                                              <div className="alert alert-danger py-2 px-3 mb-3 d-flex align-items-center gap-2">
                                                <AlertCircle size={18} />
                                                <span style={{ fontSize: '14px' }}>{calibrationError}</span>
                                              </div>
                                            )}

                                            {calibrationData.length > 0 && (
                                              <div className="bg-white p-3 rounded-3 border">
                                                <div className="d-flex justify-content-between align-items-center mb-3">
                                                  <span className="fw-semibold text-success d-flex align-items-center gap-1">
                                                    ✓ {calibrationData.length} records parsed successfully
                                                  </span>
                                                  <div className="d-flex gap-2">
                                                    <button type="button" className="btn btn-sm btn-outline-primary py-1 px-3 rounded-3 fw-semibold" onClick={() => setShowCalibrationModal(true)}>Full Preview & Edit</button>
                                                    <button type="button" className="btn btn-sm btn-outline-danger py-1 px-3 rounded-3" onClick={() => { setCalibrationData([]); setCalibrationFile(null); setCalibrationError(''); }}>Clear</button>
                                                  </div>
                                                </div>
                                                <div className="table-responsive border rounded-3" style={{ maxHeight: '200px' }}>
                                                  <table className="table table-sm bg-white mb-0 text-center">
                                                    <thead className="table-light" style={{ position: 'sticky', top: 0, zIndex: 1, boxShadow: '0 1px 2px rgba(0,0,0,0.05)' }}>
                                                      <tr>
                                                        <th className="py-2 text-muted fw-semibold" style={{ fontSize: '13px' }}>Liters</th>
                                                        <th className="py-2 text-muted fw-semibold" style={{ fontSize: '13px' }}>Sensor Value</th>
                                                      </tr>
                                                    </thead>
                                                    <tbody>
                                                      {calibrationData.slice(0, 5).map((row, i) => (
                                                        <tr key={i}>
                                                          <td className="py-2 fw-medium">{row.liters}</td>
                                                          <td className="py-2">{row.sensor}</td>
                                                        </tr>
                                                      ))}
                                                      {calibrationData.length > 5 && (
                                                        <tr>
                                                          <td colSpan="2" className="py-2 text-muted fst-italic" style={{ fontSize: '13px', background: '#f8f9fa' }}>
                                                            ... and {calibrationData.length - 5} more rows
                                                          </td>
                                                        </tr>
                                                      )}
                                                    </tbody>
                                                  </table>
                                                </div>
                                              </div>
                                            )}
                                          </div>
                                        ) : step.requires_file === 1 ? (
                                          <div className="mb-3 p-3 bg-light rounded-3 border">
                                            <div className="d-flex justify-content-between align-items-center mb-2">
                                              <span className="small text-muted fw-medium">Upload Attachment</span>
                                            </div>
                                            {step.completed === 1 ? (
                                              /* COMPLETED STEP: Cannot delete, but can replace */
                                              <div className="d-flex flex-wrap align-items-center gap-2">
                                                {step.uploaded_file_url && (
                                                  <UploadedFileButton url={step.uploaded_file_url} />
                                                )}
                                                {updatingItem === step.id ? (
                                                  <span className="small text-muted d-flex align-items-center gap-2">
                                                    <span className="spinner-border spinner-border-sm" /> Uploading...
                                                  </span>
                                                ) : (
                                                  <PhotoInput
                                                    takeLabel="Retake Photo"
                                                    disabled={(!isTechnician && !canApprove) || ['Assigned', 'Accepted', 'Approved', 'Completed'].includes(project.status)}
                                                    onSelectImmediate={(file) => {
                                                      const remarks = document.getElementById(`remarks-${step.id}`)?.value || '';
                                                      updateDeviceFlow(device.id, step.id, file, true, remarks, true);
                                                    }}
                                                  />
                                                )}
                                              </div>
                                            ) : (
                                              /* PENDING STEP: Can delete uploaded photo or select new */
                                              <div>
                                                {step.uploaded_file_url ? (
                                                  <div className="d-flex align-items-center gap-2">
                                                    <UploadedFileButton url={step.uploaded_file_url} />
                                                    <button 
                                                      type="button" 
                                                      className="btn btn-sm btn-outline-danger d-flex align-items-center gap-1"
                                                      disabled={updatingItem === step.id || (!isTechnician && !canApprove) || ['Assigned', 'Accepted', 'Approved', 'Completed'].includes(project.status)}
                                                      onClick={() => deleteStepFile(device.id, step.id)}
                                                    >
                                                      {updatingItem === step.id ? <span className="spinner-border spinner-border-sm" /> : <Trash2 size={14} />}
                                                      Delete File
                                                    </button>
                                                  </div>
                                                ) : (
                                                  <PhotoInput
                                                    value={pendingFiles[step.id] || null}
                                                    onChange={(file) => setPendingFile(step.id, file)}
                                                    allowDocuments
                                                    disabled={(!isTechnician && !canApprove) || ['Assigned', 'Accepted', 'Approved', 'Completed'].includes(project.status)}
                                                  />
                                                )}
                                              </div>
                                            )}
                                          </div>
                                        ) : null}

                                        <div className="mb-3">
                                          <input 
                                            type="text" 
                                            className="form-control form-control-sm" 
                                            placeholder="Remarks (optional)" 
                                            id={`remarks-${step.id}`} 
                                            defaultValue={step.remarks || ''} 
                                            disabled={step.completed === 1 || (!isTechnician && !canApprove) || ['Assigned', 'Accepted', 'Approved', 'Completed'].includes(project.status)} 
                                          />
                                        </div>

                                        {!step.completed ? (
                                          <button 
                                            type="button"
                                            className="btn btn-primary btn-sm px-4 d-flex align-items-center gap-2"
                                            disabled={updatingItem === step.id || (!isTechnician && !canApprove) || ['Assigned', 'Accepted', 'Approved', 'Completed'].includes(project.status)}
                                            onClick={() => {
                                              const normalFile = pendingFiles[step.id] || null;
                                              const fileToUpload = isFuelStep ? calibrationFile : normalFile;

                                              if (step.requires_file == 1 && !isFuelStep && !step.uploaded_file_url && !normalFile) {
                                                showAlert(`File is required: ${step.file_description}`);
                                                return;
                                              }
                                              if (isFuelStep) {
                                                if (calibrationData.length === 0) {
                                                  showAlert("Valid fuel calibration data is required.");
                                                  return;
                                                }
                                                submitCalibration();
                                              }
                                              const remarks = document.getElementById(`remarks-${step.id}`)?.value || '';
                                              updateDeviceFlow(device.id, step.id, fileToUpload, step.completed, remarks);
                                            }}
                                          >
                                            {updatingItem === step.id ? <span className="spinner-border spinner-border-sm" /> : <CheckCircle size={16} />}
                                            Mark as Completed
                                          </button>
                                        ) : (
                                          <button 
                                            type="button"
                                            className="btn btn-outline-danger btn-sm px-3 d-flex align-items-center gap-1"
                                            disabled={updatingItem === step.id || (!isTechnician && !canApprove) || ['Assigned', 'Accepted', 'Approved', 'Completed'].includes(project.status)}
                                            onClick={() => updateDeviceFlow(device.id, step.id, null, step.completed, '')}
                                          >
                                            {updatingItem === step.id ? <span className="spinner-border spinner-border-sm" /> : <Trash2 size={14} />}
                                            Undo
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              );
                            })
                          )}
                          
                          {device.assignedSims && device.assignedSims.length > 0 && device.assignedSims.map((sim, simIndex) => (
                              <div key={sim.id} className="card border-0 shadow-sm mb-3 mt-4 border-start border-4 border-info sub-block">
                                <div className="card-body p-3">
                                  <div className="d-flex justify-content-between align-items-start gap-2 mb-2">
                                    <h6 className="fw-bold mb-0 text-info-emphasis text-break" style={{ minWidth: 0 }}>SIM Configuration: {sim.device_name}</h6>
                                    {sim.status === 'Completed' ? (
                                      <span className="badge bg-success flex-shrink-0 d-inline-flex align-items-center"><CheckCircle size={12} className="me-1"/>Completed</span>
                                    ) : (
                                      <span className="badge bg-secondary flex-shrink-0">Pending</span>
                                    )}
                                  </div>
                                  
                                  <div className="mb-3 p-3 bg-light rounded-3 border">
                                    <p className="small text-muted mb-2"><strong className="text-dark">Optional Upload:</strong> SIM Photo</p>
                                    {sim.uploaded_file_url ? (
                                      <div className="d-flex align-items-center gap-2">
                                        <UploadedFileButton url={sim.uploaded_file_url} />
                                      </div>
                                    ) : (
                                      <PhotoInput
                                        value={pendingFiles[sim.id] || null}
                                        onChange={(file) => setPendingFile(sim.id, file)}
                                        disabled={sim.status === 'Completed' || (!isTechnician && !canApprove) || ['Assigned', 'Accepted', 'Approved', 'Completed'].includes(project.status)}
                                      />
                                    )}
                                  </div>

                                   <div className="mb-3">
                                     <div className="row g-2">
                                       {sim.sim_number ? (
                                         <div className="col-md-6">
                                           <div className="p-2 bg-light rounded-3 border info-tile">
                                             <div className="small text-muted mb-1">SIM Number</div>
                                             <div className="fw-semibold text-dark font-monospace">{sim.sim_number}</div>
                                           </div>
                                         </div>
                                       ) : (
                                         <div className="col-12">
                                           <div className="alert alert-warning py-2 px-3 mb-0 d-flex align-items-center gap-2">
                                             <AlertCircle size={16} />
                                             <span className="small">No SIM allocated from inventory yet.</span>
                                           </div>
                                         </div>
                                       )}
                                       {sim.sim_provider && (
                                         <div className="col-md-6">
                                           <div className="p-2 bg-light rounded-3 border info-tile">
                                             <div className="small text-muted mb-1">SIM Provider</div>
                                             <div className="fw-semibold text-dark">{sim.sim_provider}</div>
                                           </div>
                                         </div>
                                       )}
                                     </div>
                                     <div className="mt-2">
                                       <input type="text" className="form-control form-control-sm" placeholder="Remarks (optional)" id={`remarks-${sim.id}`} defaultValue={sim.remarks || ''} disabled={sim.status === 'Completed' || (!isTechnician && !canApprove) || ['Assigned', 'Accepted', 'Approved', 'Completed'].includes(project.status)} />
                                     </div>
                                   </div>

                                  {sim.status !== 'Completed' ? (
                                    <button 
                                      className="btn btn-primary btn-sm px-4 d-flex align-items-center gap-2"
                                      disabled={!sim.sim_number || updatingItem === sim.id || (!isTechnician && !canApprove) || ['Assigned', 'Accepted', 'Approved', 'Completed'].includes(project.status)}
                                      onClick={() => {
                                        if (!sim.sim_number) {
                                          showAlert('No SIM allocated for this slot yet.');
                                          return;
                                        }
                                        const file = pendingFiles[sim.id] || null;
                                        const remarks = document.getElementById(`remarks-${sim.id}`).value;
                                        updateDeviceComplete(sim.id, file, false, remarks, sim.sim_number, sim.inventory_id);
                                      }}
                                    >
                                      {updatingItem === sim.id ? <span className="spinner-border spinner-border-sm" /> : <CheckCircle size={16} />}
                                      Mark as Completed
                                    </button>
                                  ) : (
                                    <button 
                                      className="btn btn-outline-danger btn-sm px-3 d-flex align-items-center gap-1"
                                      disabled={updatingItem === sim.id || (!isTechnician && !canApprove) || ['Assigned', 'Accepted', 'Approved', 'Completed'].includes(project.status)}
                                      onClick={() => updateDeviceComplete(sim.id, null, true, '')}
                                    >
                                      {updatingItem === sim.id ? <span className="spinner-border spinner-border-sm" /> : <Trash2 size={14} />}
                                      Undo
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}

                    </div>
                  )}
                  </div>
                );
              })}
                </div>
              ) : (
                <div className="d-flex flex-column gap-3 mb-4">
                  {project.checklist && project.checklist.length > 0 ? (
                    project.checklist.map(item => (
                      <div key={item.id} className="card border-0 shadow-sm">
                        <div className="card-body p-3 d-flex justify-content-between align-items-center">
                          <div className="d-flex align-items-center gap-3">
                            <div className={`p-2 rounded-circle ${item.completed === 1 ? 'bg-success bg-opacity-10 text-success' : 'bg-primary bg-opacity-10 text-primary'}`}>
                              {item.completed === 1 ? <CheckCircle size={20} /> : <Settings size={20} />}
                            </div>
                            <span className="fw-bold">{item.item_name}</span>
                          </div>
                          <div>
                            <button
                              className={`btn btn-sm ${item.completed === 1 ? 'btn-outline-danger' : 'btn-primary'} px-3 d-flex align-items-center gap-2`}
                              disabled={updatingItem === item.id || (!isTechnician && !canApprove) || ['Assigned', 'Accepted', 'Approved', 'Completed'].includes(project.status)}
                              onClick={() => toggleChecklist(item.id, item.completed)}
                            >
                              {updatingItem === item.id ? <span className="spinner-border spinner-border-sm" /> : (item.completed === 1 ? <Trash2 size={14} /> : <CheckCircle size={16} />)}
                              {item.completed === 1 ? 'Undo' : 'Complete'}
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="text-center text-muted py-4">No checklist items found.</div>
                  )}
                </div>
              )}

            </div>

          </div>
        )}

        {/* PROOFS (Files) */}
        {activeTab === 'proofs' && (
          <div>
            <div className="d-flex justify-content-between align-items-center mb-4">
              <h5 className="fw-bold mb-0">Installation Proofs</h5>
            </div>

            {/* Upload Area for Technicians (only after the installation has started) */}
            {isTechnician && installationNotStarted && renderNotStartedNotice('proof uploads')}
            {isTechnician && !installationNotStarted && !['Approved', 'Completed'].includes(project.status) && (
              <div className="mb-4 p-3 p-md-4 border rounded-4 border-dashed bg-light text-center">
                <UploadCloud size={32} className="text-primary mb-2" />
                <h6 className="fw-bold">Upload Images / PDFs</h6>
                <p className="text-muted small mb-3">Take photos one by one, or pick several from the gallery.</p>
                <div className="d-flex justify-content-center mb-3">
                  <PhotoInput
                    allowDocuments
                    multiple
                    onSelectImmediate={file => setFilesToUpload(prev => [...prev, file])}
                  />
                </div>
                {filesToUpload.length > 0 && (
                  <div className="small text-muted mb-3">
                    {filesToUpload.length} file(s) selected ·{' '}
                    <button type="button" className="btn btn-link btn-sm p-0 text-danger" onClick={() => setFilesToUpload([])} disabled={uploading}>Clear</button>
                  </div>
                )}
                <button
                  className="btn btn-primary fw-semibold px-4"
                  disabled={filesToUpload.length === 0 || uploading}
                  onClick={handleUploadProofs}
                >
                  {uploading ? 'Uploading...' : `Upload ${filesToUpload.length} file(s)`}
                </button>
              </div>
            )}

            {/* Gallery */}
            <div className="row g-3">
              {project.files.map(file => (
                <div className="col-6 col-md-4 col-lg-3" key={file.id}>
                  <div className="border rounded-3 p-2 text-center h-100 d-flex flex-column bg-light">
                    <div className="flex-grow-1 d-flex align-items-center justify-content-center bg-white rounded-2 mb-2 proof-thumb">
                      {file.file_type?.startsWith('image/') ? (
                        <img src={file.file_url} alt="Proof" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      ) : (
                        <ImageIcon size={48} className="text-muted" />
                      )}
                    </div>
                    <div className="d-flex gap-2 w-100">
                      <a href={file.file_url} target="_blank" rel="noreferrer" className="btn btn-sm btn-outline-secondary flex-grow-1 d-flex align-items-center justify-content-center gap-2">
                        <Download size={14} /> View
                      </a>
                      {(isTechnician || checkPermission('projects.edit')) && !['Approved', 'Completed'].includes(project.status) && (
                        <button 
                          className="btn btn-sm btn-outline-danger d-flex align-items-center justify-content-center"
                          onClick={() => {
                            console.log("Attempting to delete file:", file);
                            handleDeleteProof(file.id || file.file_id || file.fileId || file.uuid);
                          }}
                          title="Delete Proof"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              {project.files.length === 0 && (
                <div className="col-12 text-center py-5 text-muted">
                  No proofs uploaded yet.
                </div>
              )}
            </div>
          </div>
        )}

        {/* CHAT */}
        {activeTab === 'chat' && (
          <div className="d-flex flex-column h-100">
            {chatViewerImage && <ChatImageViewer image={chatViewerImage} onClose={closeChatViewer} />}
            <div className="flex-grow-1 overflow-auto mb-3 pe-2 project-chat-list">
              {project.messages.map(msg => {
                const isMine = msg.sender_id === user.id;
                return (
                  <div key={msg.id} className={`d-flex mb-3 ${isMine ? 'justify-content-end' : 'justify-content-start'}`}>
                    <div className={`chat-bubble p-3 rounded-4 ${isMine ? 'bg-primary text-white rounded-bottom-end-0' : 'bg-light text-dark border rounded-bottom-start-0'}`}>
                      <div className={`small fw-bold mb-1 ${isMine ? 'text-white-50' : 'text-muted'}`}>{msg.sender_name}</div>
                      {msg.message && <ChatText text={msg.message} isMine={isMine} />}
                      {msg.attachment && (
                        <ChatAttachment url={msg.attachment} isMine={isMine} onOpenImage={setChatViewerImage} />
                      )}
                      <div className={`small mt-1 text-end ${isMine ? 'text-white-50' : 'text-muted'}`} style={{ fontSize: '11px' }}>
                        {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    </div>
                  </div>
                );
              })}
              {project.messages.length === 0 && (
                <div className="text-center py-4 py-md-5 text-muted">No messages yet. Start the conversation!</div>
              )}
            </div>

            <form onSubmit={handleSendMessage} className="pt-3 border-top">
              {chatAttachment && (
                <div className="chat-selected-file d-flex align-items-center gap-2 mb-2 px-2 py-1 bg-light border rounded-3 small">
                  <Paperclip size={14} className="text-muted flex-shrink-0" />
                  <span className="text-truncate flex-grow-1" title={chatAttachment.name}>{chatAttachment.name}</span>
                  <span className="text-muted flex-shrink-0">{(chatAttachment.size / 1024 / 1024).toFixed(2)} MB</span>
                  <button type="button" className="btn btn-sm p-0 border-0 text-danger flex-shrink-0" onClick={clearChatAttachment} disabled={sendingMsg} aria-label="Remove attachment">
                    <X size={16} />
                  </button>
                </div>
              )}
              <div className="d-flex gap-2">
                <input ref={chatFileInputRef} type="file" className="d-none" id="chat-attachment" onChange={handleChatFileChange} />
                <label htmlFor="chat-attachment" className={`btn ${chatAttachment ? 'btn-success' : 'btn-light border'} d-flex align-items-center justify-content-center flex-shrink-0`} style={{ width: '45px' }} title="Attach a file">
                  <UploadCloud size={20} />
                </label>
                <input
                  type="text"
                  className="form-control form-control-premium flex-grow-1"
                  style={{ minWidth: 0 }}
                  placeholder="Type a message..."
                  value={chatMessage}
                  onChange={e => setChatMessage(e.target.value)}
                />
                <button type="submit" className="btn btn-primary px-3 px-sm-4 fw-semibold flex-shrink-0" disabled={sendingMsg || (!chatMessage.trim() && !chatAttachment)}>
                  {sendingMsg ? <span className="spinner-border spinner-border-sm" /> : 'Send'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* TIMELINE */}
        {activeTab === 'timeline' && (
          <div>
            <h5 className="fw-bold mb-4">Project Timeline</h5>
            {/* The line ends at the last entry instead of running on below it */}
            <div className="position-relative ms-3 border-start border-2 border-primary">
              {project.history.map((h, i) => (
                <div key={h.id} className={`position-relative ps-4 ${i < project.history.length - 1 ? 'mb-4' : ''}`}>
                  <div className="position-absolute bg-primary rounded-circle" style={{ width: '12px', height: '12px', left: '-7px', top: '5px' }}></div>
                  <div className="fw-bold text-dark">{h.status}</div>
                  <div className="text-muted small mb-1">{new Date(h.created_at).toLocaleString()} • by {h.changer_name}</div>
                  {h.remarks && <div className="p-2 bg-light rounded-3 text-dark small mt-2 border">{h.remarks}</div>}
                </div>
              ))}
            </div>
          </div>
        )}

      </div>
      {/* Reject Modal */}
      {showRejectModal && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow-lg">
              <div className="modal-header border-bottom p-4">
                <h5 className="modal-title fw-bold text-danger d-flex align-items-center gap-2">
                  <AlertCircle size={20} />
                  Request Changes
                </h5>
                <button type="button" className="btn-close" onClick={() => setShowRejectModal(false)}></button>
              </div>
              <div className="modal-body p-4">
                <label className="form-label fw-medium text-dark mb-2">Reason for rejection:</label>
                <textarea
                  className="form-control"
                  rows="3"
                  placeholder="e.g. Please upload a clearer photo of the device."
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                />
              </div>
              <div className="modal-footer bg-light p-3 border-top justify-content-end gap-2">
                <button type="button" className="btn btn-secondary fw-semibold px-4" onClick={() => setShowRejectModal(false)}>Cancel</button>
                <button
                  type="button"
                  className="btn btn-danger fw-semibold px-4"
                  disabled={!rejectReason.trim()}
                  onClick={() => {
                    updateStatus('Changes Requested', rejectReason.trim());
                    setShowRejectModal(false);
                    setRejectReason('');
                  }}
                >
                  Submit Request
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Calibration Edit Modal */}
      {showCalibrationModal && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }}>
          <div className="modal-dialog modal-lg modal-dialog-centered">
            <div className="modal-content border-0 rounded-4 shadow-lg">
              <div className="modal-header border-bottom p-4">
                <h5 className="modal-title fw-bold text-primary">Edit Calibration Data</h5>
                <button type="button" className="btn-close" onClick={() => setShowCalibrationModal(false)}></button>
              </div>
              <div className="modal-body p-4" style={{ maxHeight: '60vh', overflowY: 'auto' }}>
                <table className="table table-sm text-center">
                  <thead>
                    <tr>
                      <th className="py-2 text-muted fw-semibold">Liters</th>
                      <th className="py-2 text-muted fw-semibold">Sensor Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {calibrationData.map((row, i) => (
                      <tr key={i}>
                        <td className="py-2">
                          <input
                            type="number"
                            className="form-control form-control-sm text-center mx-auto"
                            style={{ maxWidth: '150px' }}
                            value={row.liters}
                            onChange={(e) => {
                              const newData = [...calibrationData];
                              newData[i].liters = parseFloat(e.target.value) || 0;
                              setCalibrationData(newData);
                            }}
                          />
                        </td>
                        <td className="py-2">
                          <input
                            type="number"
                            className="form-control form-control-sm text-center mx-auto"
                            style={{ maxWidth: '150px' }}
                            value={row.sensor}
                            onChange={(e) => {
                              const newData = [...calibrationData];
                              newData[i].sensor = parseFloat(e.target.value) || 0;
                              setCalibrationData(newData);
                            }}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="modal-footer bg-light p-3 border-top justify-content-end">
                <button type="button" className="btn btn-primary px-4 fw-semibold shadow-sm" onClick={() => setShowCalibrationModal(false)}>Done Editing</button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

    </div>
  );
}
