
import React, { useState } from 'react';
import { api } from './api.js';

export default function Login({ onLogin }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleLogin = async (e) => {
    e.preventDefault();

    setError('');
    setLoading(true);

    try {
      if (!email.trim() || !password) {
        throw new Error('Please enter your email and password.');
      }

      const result = await api.login({
        email: email.trim(),
        password
      });

      if (typeof onLogin !== 'function') {
        throw new Error('Login is currently unavailable.');
      }

      onLogin(result.officer);

    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">

        <div className="login-brand">
          <div className="login-logo">S</div>
          <div>
            <h1>SENTINEL</h1>
            <p>IDENTITY VERIFICATION SYSTEM</p>
          </div>
        </div>

        <div className="login-heading">
          <span className="login-label">SECURE ACCESS PORTAL</span>
          <h2>Welcome back.</h2>
          <p>Sign in to access the document screening platform.</p>
        </div>

        <form onSubmit={handleLogin}>

          <label>Email address</label>
          <input
            type="email"
            placeholder="name@sentinel.gov"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />

          <label>Password</label>

          <div className="password-wrapper">
            <input
              type={showPassword ? 'text' : 'password'}
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />

            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              className="show-password"
            >
              {showPassword ? 'HIDE' : 'SHOW'}
            </button>
          </div>

          {error && (
            <div className="login-error">{error}</div>
          )}

          <button
            type="submit"
            className="login-button"
            disabled={loading}
          >
            {loading ? 'SIGNING IN...' : 'SIGN IN →'}
          </button>

        </form>

        <div className="login-footer">
          <span>SECURE ENVIRONMENT</span>
          <span>SENTINEL BUILD 2.4.1</span>
        </div>

      </div>
    </div>
  );
}
