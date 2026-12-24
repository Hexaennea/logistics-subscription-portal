import React from 'react';
import { motion } from 'framer-motion';

export default function StatCard({ title, value, icon: Icon, colorClass = 'primary', description }) {
  const badgeColors = {
    primary: 'var(--primary-light)',
    success: 'var(--success-light)',
    warning: 'var(--warning-light)',
    danger: 'var(--danger-light)',
    info: 'var(--info-light)',
  };

  const textColors = {
    primary: 'var(--primary)',
    success: 'var(--success)',
    warning: 'var(--warning)',
    danger: 'var(--danger)',
    info: 'var(--info)',
  };

  return (
    <motion.div 
      className="glass-card hover-lift"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: 'easeOut' }}
    >
      <div className="d-flex align-items-center justify-content-between mb-3">
        <span className="text-muted fw-semibold" style={{ fontSize: '0.9rem', letterSpacing: '-0.1px' }}>{title}</span>
        {Icon && (
          <div 
            className="rounded-3 d-flex align-items-center justify-content-center"
            style={{ 
              width: '42px', 
              height: '42px', 
              backgroundColor: badgeColors[colorClass],
              color: textColors[colorClass]
            }}
          >
            <Icon size={20} />
          </div>
        )}
      </div>
      <div className="d-flex flex-column">
        <span className="fs-2 fw-extrabold" style={{ letterSpacing: '-1px', color: 'var(--text-primary)' }}>
          {value}
        </span>
        {description && (
          <span className="text-muted mt-2 d-flex align-items-center gap-1" style={{ fontSize: '0.8rem' }}>
            {description}
          </span>
        )}
      </div>
    </motion.div>
  );
}
