import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { API_URL } from '../config';
import { roleName } from '../utils/roles';
import { Send, User, Loader2, MessageCircle, Paperclip, X, FileText, Image as ImageIcon, Download } from 'lucide-react';
import { useAuth } from '../App';
import { dbTime } from '../utils/savedTime';

export default function AssignmentChat({ invoiceId, onClose }) {
  const [messages, setMessages] = useState([]);
  const [newMessage, setNewMessage] = useState('');
  const [attachment, setAttachment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const messagesEndRef = useRef(null);
  const fileInputRef = useRef(null);
  const { user } = useAuth();

  useEffect(() => {
    if (invoiceId) {
      fetchMessages();
      // Optional: Set up an interval for polling if real-time sockets aren't used
      const interval = setInterval(() => {
        if (!document.hidden) fetchMessages();
      }, 10000);
      return () => clearInterval(interval);
    }
  }, [invoiceId]);

  const fetchMessages = async () => {
    try {
      const res = await axios.get(`${API_URL}/invoices/${invoiceId}/messages`, {
        headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
      });
      setMessages(res.data);
      scrollToBottom();
    } catch (error) {
      console.error('Error fetching messages:', error);
    } finally {
      setLoading(false);
    }
  };

  const scrollToBottom = () => {
    setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 100);
  };

  const handleSendMessage = async (e) => {
    e.preventDefault();
    if (!newMessage.trim() && !attachment) return;

    setSending(true);
    try {
      const formData = new FormData();
      formData.append('message', newMessage);
      if (attachment) {
        formData.append('attachment', attachment);
      }

      await axios.post(`${API_URL}/invoices/${invoiceId}/messages`, formData, {
        headers: { 
          Authorization: `Bearer ${localStorage.getItem('portal_token')}`
        }
      });
      setNewMessage('');
      setAttachment(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      fetchMessages();
    } catch (error) {
      console.error('Error sending message:', error);
    } finally {
      setSending(false);
    }
  };

  const formatTime = (dateString) => {
    return dbTime(dateString).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <div className="d-flex flex-column bg-white shadow-sm border rounded-3 overflow-hidden" style={{ height: '60vh', minHeight: '400px', maxHeight: '600px' }}>
      <div className="bg-primary text-white p-3 d-flex justify-content-between align-items-center">
        <h6 className="mb-0 fw-bold d-flex align-items-center gap-2">
          <MessageCircle size={18} /> Assignment Chat
        </h6>
        {onClose && (
          <button className="btn-close btn-close-white" onClick={onClose}></button>
        )}
      </div>

      <div className="flex-grow-1 p-3 overflow-auto" style={{ backgroundColor: '#f8f9fa' }}>
        {loading ? (
          <div className="d-flex justify-content-center align-items-center h-100">
            <Loader2 size={24} className="spin text-primary" />
          </div>
        ) : messages.length === 0 ? (
          <div className="text-center text-muted mt-5">
            <p>No messages yet. Start the conversation!</p>
          </div>
        ) : (
          <div className="d-flex flex-column gap-3">
            {messages.map((msg) => {
              const isMine = msg.sender_id === user?.id;
              return (
                <div key={msg.id} className={`d-flex flex-column ${isMine ? 'align-items-end' : 'align-items-start'}`}>
                  {!isMine && (
                    <span className="text-muted fw-bold mb-1" style={{ fontSize: '0.75rem', paddingLeft: '4px' }}>
                      {msg.sender_name} <span className="fw-normal">({roleName(msg.sender_role)})</span>
                    </span>
                  )}
                  <div 
                    className={`p-2 px-3 rounded-4 ${isMine ? 'bg-primary text-white' : 'bg-white border text-dark'}`}
                    style={{ maxWidth: '85%', display: 'inline-block', borderBottomRightRadius: isMine ? '4px' : '16px', borderBottomLeftRadius: !isMine ? '4px' : '16px' }}
                  >
                    {msg.attachment_url && (
                      <div className={`mb-2 rounded p-2 d-flex align-items-center gap-2 ${isMine ? 'bg-white bg-opacity-25' : 'bg-light'}`} style={{ cursor: 'pointer' }} onClick={() => window.open(msg.attachment_url, '_blank')}>
                        {msg.attachment_name?.match(/\.(jpeg|jpg|gif|png)$/i) ? (
                          <ImageIcon size={18} />
                        ) : (
                          <FileText size={18} />
                        )}
                        <span className="text-truncate fw-semibold" style={{ fontSize: '0.85rem', maxWidth: '150px' }}>
                          {msg.attachment_name || 'Attachment'}
                        </span>
                        <Download size={14} className="ms-auto" />
                      </div>
                    )}
                    {msg.message && <div style={{ wordBreak: 'break-word', fontSize: '0.9rem' }}>{msg.message}</div>}
                    <div className={`text-end mt-1 ${isMine ? 'text-white-50' : 'text-muted'}`} style={{ fontSize: '0.65rem' }}>
                      {formatTime(msg.created_at)}
                    </div>
                  </div>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      <div className="p-3 bg-white border-top">
        {attachment && (
          <div className="mb-2 d-flex align-items-center bg-light rounded-pill px-3 py-1" style={{ width: 'fit-content', fontSize: '0.85rem' }}>
            <FileText size={14} className="me-2 text-primary" />
            <span className="text-truncate fw-semibold" style={{ maxWidth: '150px' }}>{attachment.name}</span>
            <button className="btn btn-link text-danger p-0 ms-2 d-flex align-items-center" onClick={() => { setAttachment(null); if (fileInputRef.current) fileInputRef.current.value = ''; }}>
              <X size={14} />
            </button>
          </div>
        )}
        <form onSubmit={handleSendMessage} className="d-flex gap-2 align-items-end">
          <input
            type="file"
            ref={fileInputRef}
            className="d-none"
            onChange={(e) => {
              if (e.target.files && e.target.files[0]) {
                setAttachment(e.target.files[0]);
              }
            }}
          />
          <button
            type="button"
            className="btn btn-light rounded-circle d-flex align-items-center justify-content-center flex-shrink-0 border shadow-sm"
            style={{ width: '40px', height: '40px' }}
            onClick={() => fileInputRef.current?.click()}
            disabled={sending}
            title="Attach a file"
          >
            <Paperclip size={18} className="text-secondary" />
          </button>
          <input
            type="text"
            className="form-control form-control-premium rounded-pill px-3"
            placeholder="Type a message..."
            value={newMessage}
            onChange={(e) => setNewMessage(e.target.value)}
            disabled={sending}
            style={{ height: '40px' }}
          />
          <button 
            type="submit" 
            className="btn btn-primary rounded-circle d-flex align-items-center justify-content-center flex-shrink-0 shadow-sm"
            style={{ width: '40px', height: '40px' }}
            disabled={(!newMessage.trim() && !attachment) || sending}
          >
            {sending ? <Loader2 size={16} className="spin" /> : <Send size={16} />}
          </button>
        </form>
      </div>
    </div>
  );
}
