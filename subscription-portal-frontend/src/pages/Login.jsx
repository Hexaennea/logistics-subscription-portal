import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { Mail, Lock, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../App';
import axios from 'axios';
import { API_URL } from '../config';

export default function Login() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const { register, handleSubmit, formState: { errors } } = useForm();


  const onSubmit = async (data) => {
    setErrorMsg('');
    setSubmitting(true);

    try {
      const res = await axios.post(`${API_URL}/auth/login`, {
        email: data.email,
        password: data.password
      });

      // Get permissions
      const permsRes = await axios.get(`${API_URL}/auth/me`, {
        headers: { Authorization: `Bearer ${res.data.token}` }
      });

      login(res.data.user, res.data.token, permsRes.data.permissions);
      navigate('/');
    } catch (err) {
      console.error(err);
      setErrorMsg(err.response?.data?.message || 'Login failed. Please verify credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page">
      {/* Brand panel (large screens only) */}
      <aside className="login-brand">
        <img src="/logo/hexigo-logo.svg" alt="Hexigo" />
        <div className="my-auto" style={{ maxWidth: '28rem' }}>
          <h1>Field service for connected <span>fleets</span></h1>
          <ul>
            <li>Customers, plans, purchases and renewals in one place.</li>
            <li>Installation projects tracked from assignment to completion.</li>
            <li>Invoices, staff and device stock kept together.</li>
          </ul>
        </div>
      </aside>

      <main className="login-main">
      <div className="login-card">
      <div className="login-card-body">
        <img className="login-logo login-logo-light" src="/logo/hexigo-logo-dark.svg" alt="Hexigo" />
        <img className="login-logo login-logo-dark" src="/logo/hexigo-logo.svg" alt="Hexigo" />
        <h2>Sign in to Hexigo Portal</h2>
        <p className="text-muted mb-4" style={{ fontSize: '0.9rem' }}>Use your work email and password.</p>

        {errorMsg && (
          <div className="alert alert-danger d-flex align-items-center gap-2 py-2 px-3 border-0 rounded-3 mb-4" style={{ fontSize: '0.85rem' }}>
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)}>
          {/* Email */}
          <div className="mb-3">
            <label htmlFor="login-email" className="form-label text-muted fw-semibold" style={{ fontSize: '0.8rem' }}>Email Address</label>
            <div className="position-relative">
              <Mail
                className="position-absolute text-muted"
                size={18}
                style={{ left: '12px', top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                id="login-email"
                type="email"
                autoComplete="username"
                enterKeyHint="next"
                className={`form-control form-control-premium placeholder-light ps-5 ${errors.email ? 'is-invalid' : ''}`}
                placeholder="name@company.com"
                {...register('email', {
                  required: 'Email address is required',
                  pattern: { value: /^\S+@\S+$/i, message: 'Invalid email address format' }
                })}
              />
            </div>
            {errors.email && (
              <div className="invalid-feedback d-block mt-1" style={{ fontSize: '0.75rem' }}>
                {errors.email.message}
              </div>
            )}
          </div>

          {/* Password */}
          <div className="mb-4">
            <div className="d-flex justify-content-between align-items-center mb-1">
              <label htmlFor="login-password" className="form-label text-muted fw-semibold mb-0" style={{ fontSize: '0.8rem' }}>Password</label>
            </div>
            <div className="position-relative">
              <Lock
                className="position-absolute text-muted"
                size={18}
                style={{ left: '12px', top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                id="login-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                className={`form-control form-control-premium placeholder-light ps-5 ${errors.password ? 'is-invalid' : 'pe-5'}`}
                // When invalid, shift Bootstrap's red "!" icon left so it sits beside (not under) the eye toggle
                style={errors.password ? { paddingRight: '4.5rem', backgroundPosition: 'right 2.75rem center' } : undefined}
                placeholder="••••••••"
                {...register('password', {
                  required: 'Password is required',
                  minLength: { value: 6, message: 'Password must be at least 6 characters' }
                })}
              />
              <button
                type="button"
                className="btn btn-link text-decoration-none p-0 text-secondary login-eye"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword(!showPassword)}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            {errors.password && (
              <div className="invalid-feedback d-block mt-1" style={{ fontSize: '0.75rem' }}>
                {errors.password.message}
              </div>
            )}
          </div>

          <button
            type="submit"
            className="w-100 btn-premium py-3 d-flex align-items-center justify-content-center gap-2"
            disabled={submitting}
          >
            {submitting ? (
              <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span>
            ) : (
              <span>Sign in</span>
            )}
          </button>
        </form>

        <div className="text-center mt-4 login-help">
          <span className="text-muted" style={{ fontSize: '0.75rem' }}>
            Forgot your password? Ask your admin to reset it.
          </span>
        </div>
      </div>
      </div>
      </main>
    </div>
  );
}
