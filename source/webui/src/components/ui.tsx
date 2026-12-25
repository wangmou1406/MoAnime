import { GButton, GlassPanel, LGSegmentedControl, LGSwitch, LGProgress } from './glisse';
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
    <GButton
      type={type}
      variant={variant}
      size={size}
      icon={icon}
      loading={loading}
      block={block}
      className={className}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {children != null && <span className="btn-label">{children}</span>}
    </GButton>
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
    <GButton
      type={type}
      icon={icon}
      size={size === 'sm' ? 'sm' : 'md'}
      destructive={tone === 'danger'}
      className={className}
      aria-label={label}
      title={label}
      {...rest}
    />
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
  const items = options.map((option) => ({
    value: option.value,
    label: (
      <span className="lg-seg-label">
        {option.icon}
        <span>{option.label}</span>
        {option.count !== undefined && <span className="segmented-count">{option.count}</span>}
      </span>
    ),
  }));
  return (
    <LGSegmentedControl
      items={items}
      value={value}
      onValueChange={(v) => onChange(v as T)}
      size={size}
      aria-label={ariaLabel}
      className={className}
    />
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
    <LGSwitch
      id={id}
      checked={checked}
      onCheckedChange={onChange}
      aria-label={label}
      disabled={disabled}
    />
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

export function Meter({ value, label, showValue = false, valueLabel }: MeterProps) {
  const safeValue = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className="meter-wrap">
      {showValue && (
        <div className="meter-head">
          <span>{label}</span>
          <span className="meter-value">{valueLabel ?? safeValue + '%'}</span>
        </div>
      )}
      <LGProgress value={safeValue} max={100} aria-label={label} />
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
  return <GlassPanel className={cn('panel', className)} {...rest}>{children}</GlassPanel>;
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
            <GButton type="button" className="toast-close" onClick={() => onDismiss(toast.id)} aria-label="关闭通知">
              <X size={15} />
            </GButton>
          </div>
        );
      })}
    </div>
  );
}
