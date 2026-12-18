import type { ButtonHTMLAttributes, CSSProperties, HTMLAttributes, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Check, CircleAlert, Info, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import type { ToastMessage, WorkloadStatus } from '../types';
import { STATUS_LABELS, cn, statusTone } from '../lib/format';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'soft';
type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  loading?: boolean;
  block?: boolean;
}

export function Button({
  variant = 'secondary', size = 'md', icon, loading = false, block = false, className,
  children, disabled, type = 'button', ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn('btn', 'btn-' + variant, 'btn-' + size, block && 'btn-block', loading && 'is-loading', className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <LoaderCircle className="spin" size={16} aria-hidden="true" /> : icon}
      {children != null && <span className="btn-label">{children}</span>}
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  icon: ReactNode;
  variant?: 'plain' | 'soft' | 'outline' | 'topbar';
  size?: 'sm' | 'md';
  tone?: 'default' | 'danger';
}

export function IconButton({
  label, icon, variant = 'plain', size = 'md', tone = 'default', className, type = 'button', ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      className={cn('icon-btn', 'icon-btn-' + variant, 'icon-btn-' + size, tone === 'danger' && 'is-danger', className)}
      aria-label={label}
      title={label}
      {...rest}
    >
      {icon}
    </button>
  );
}

export type BadgeTone = 'good' | 'neutral' | 'warn' | 'danger' | 'info' | 'accent' | 'outline';

interface BadgeProps {
  tone?: BadgeTone;
  dot?: boolean;
  children: ReactNode;
  className?: string;
  title?: string;
}

export function Badge({ tone = 'neutral', dot = false, children, className, title }: BadgeProps) {
  return (
    <span className={cn('badge', 'badge-' + tone, className)} title={title}>
      {dot && <span className="badge-dot" aria-hidden="true" />}
      {children}
    </span>
  );
}

export function StatusBadge({ status, label }: { status: WorkloadStatus; label?: string }) {
  return (
    <Badge tone={statusTone(status)} dot>
      {label ?? STATUS_LABELS[status]}
    </Badge>
  );
}

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  count?: number;
}

interface SegmentedProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: SegmentOption<T>[];
  ariaLabel: string;
  className?: string;
  size?: 'sm' | 'md';
}

export function Segmented<T extends string>({ value, onChange, options, ariaLabel, className, size = 'md' }: SegmentedProps<T>) {
  return (
    <div className={cn('segmented', 'segmented-' + size, className)} role="group" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={cn('segmented-item', option.value === value && 'is-active')}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.icon}
          <span>{option.label}</span>
          {option.count !== undefined && <span className="segmented-count">{option.count}</span>}
        </button>
      ))}
    </div>
  );
}

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
  id?: string;
}

export function Switch({ checked, onChange, label, disabled = false, id }: SwitchProps) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={cn('switch', checked && 'is-on')}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-thumb" aria-hidden="true" />
    </button>
  );
}

interface MeterProps {
  value: number;
  label: string;
  tone?: 'accent' | 'good' | 'warn' | 'danger' | 'neutral';
  size?: 'sm' | 'md';
  showValue?: boolean;
  valueLabel?: string;
}

export function Meter({ value, label, tone = 'accent', size = 'sm', showValue = false, valueLabel }: MeterProps) {
  const safeValue = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className={cn('meter-wrap', 'meter-' + tone, 'meter-' + size)}>
      {showValue && (
        <div className="meter-head">
          <span>{label}</span>
          <span className="meter-value">{valueLabel ?? safeValue + '%'}</span>
        </div>
      )}
      <div
        className="meter"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={safeValue}
        aria-valuetext={valueLabel ?? safeValue + '%'}
      >
        <span className="meter-fill" style={{ '--meter-pct': safeValue / 100 } as CSSProperties} />
      </div>
    </div>
  );
}

interface EmptyStateProps {
  icon?: LucideIcon;
  eyebrow?: string;
  title: string;
  description: string;
  actions?: ReactNode;
  tone?: 'default' | 'danger' | 'warning';
  className?: string;
}

export function EmptyState({ icon: Icon, eyebrow, title, description, actions, tone = 'default', className }: EmptyStateProps) {
  return (
    <div className={cn('state-block', 'state-' + tone, className)} role={tone === 'danger' ? 'alert' : undefined}>
      {Icon && <div className="state-icon" aria-hidden="true"><Icon size={24} strokeWidth={1.7} /></div>}
      {eyebrow && <span className="state-eyebrow">{eyebrow}</span>}
      <h2>{title}</h2>
      <p>{description}</p>
      {actions && <div className="state-actions">{actions}</div>}
    </div>
  );
}

interface SectionTitleProps {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  as?: 'h2' | 'h3';
}

export function SectionTitle({ title, description, actions, className, as: Heading = 'h2' }: SectionTitleProps) {
  return (
    <div className={cn('section-title', className)}>
      <div>
        <Heading>{title}</Heading>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="section-actions">{actions}</div>}
    </div>
  );
}

interface AvatarProps {
  name: string;
  color?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function Avatar({ name, color = 'var(--accent)', size = 'md', className }: AvatarProps) {
  const text = /[\u4e00-\u9fff]/.test(name) ? name.slice(-1) : name.slice(0, 2).toUpperCase();
  const style: CSSProperties = { backgroundColor: color };
  return <span className={cn('avatar', 'avatar-' + size, className)} style={style} aria-hidden="true">{text}</span>;
}

interface FieldProps {
  label: string;
  htmlFor?: string;
  hint?: ReactNode;
  error?: string;
  optional?: boolean;
  children: ReactNode;
  className?: string;
}

export function Field({ label, htmlFor, hint, error, optional, children, className }: FieldProps) {
  return (
    <div className={cn('field', error && 'has-error', className)}>
      <label className="field-label" htmlFor={htmlFor}>
        {label}
        {optional && <span className="field-optional">可选</span>}
      </label>
      {children}
      {error ? <p className="field-error" role="alert">{error}</p> : hint ? <p className="field-hint">{hint}</p> : null}
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>;
}

export function Divider({ className }: { className?: string }) {
  return <div className={cn('divider', className)} role="separator" />;
}

export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return <span className={cn('skeleton', className)} style={style} aria-hidden="true" />;
}

export function Panel({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('panel', className)} {...rest}>{children}</div>;
}

interface ToastViewportProps {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}

const toastIcons = {
  success: Check,
  info: Info,
  warning: TriangleAlert,
  danger: CircleAlert,
};

export function ToastViewport({ toasts, onDismiss }: ToastViewportProps) {
  return (
    <div className="toast-viewport" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => {
        const Icon = toastIcons[toast.tone];
        return (
          <div key={toast.id} className={cn('toast', 'toast-' + toast.tone)} role="status">
            <span className="toast-icon" aria-hidden="true"><Icon size={17} /></span>
            <div className="toast-copy">
              <strong>{toast.title}</strong>
              {toast.description && <p>{toast.description}</p>}
            </div>
            <button type="button" className="toast-close" onClick={() => onDismiss(toast.id)} aria-label="关闭通知">
              <X size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
