/**
 * glisse 适配层（3.4.3）：让现有页面用最小改动获得真实液态玻璃材质。
 * 旧 class 继续保留用于布局（CSS 已包在 @layer legacy，视觉让位于 glisse）；
 * glisse 样式是无层级的，因此 .lg-glass 的背景/折射/霜化会覆盖旧 .btn/.icon-btn/.panel 的视觉规则。
 */
import {
  Children, forwardRef, isValidElement, type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type ReactNode,
} from 'react';
import {
  Button as LGButton, Glass, Input as LGInput, Select as LGSelect, Slider as LGSlider, Switch as LGSwitch, type SelectItem,
} from 'glisse';
import { cn } from '../lib/format';

type GSize = 'sm' | 'md' | 'lg' | undefined;

export interface GButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'size'> {
  variant?: string;
  size?: string;
  icon?: ReactNode;
  loading?: boolean;
  block?: boolean;
  destructive?: boolean;
}

/** 兼容旧 <button className="btn btn-primary btn-sm"> 写法的 glisse Button。 */
export const GButton = forwardRef<HTMLButtonElement, GButtonProps>(function GButton(
  { className, children, variant, size, icon, loading, block, destructive, ...rest }, ref,
) {
  const tokens = String(className || '').split(/\s+/).filter(Boolean);
  const has = (t: string) => tokens.includes(t);
  const filled = variant === 'primary' || variant === 'filled' || has('btn-primary');
  const danger = !!destructive || variant === 'danger' || variant === 'destructive' || has('btn-danger');
  const sizeFromClass: GSize = has('btn-sm') ? 'sm' : has('btn-lg') ? 'lg' : has('btn-md') ? 'md' : undefined;
  const gsize: GSize = (size === 'sm' || size === 'md' || size === 'lg') ? size : sizeFromClass;
  const fullWidth = !!block || has('btn-block');
  const clean = tokens.filter((t) => !/^btn($|-)/.test(t));
  if (fullWidth) clean.push('lg-block');
  return (
    <LGButton
      ref={ref}
      variant={filled ? 'filled' : 'glass'}
      destructive={danger}
      size={gsize}
      icon={icon}
      loading={loading}
      className={clean.join(' ') || undefined}
      {...(rest as any)}
    >
      {children}
    </LGButton>
  );
});

export interface GInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'defaultValue' | 'onChange' | 'size'> {
  value?: any;
  defaultValue?: any;
  onChange?: (e: any) => void;
  size?: any;
}

function legacyEvent(value: string) {
  return { target: { value }, currentTarget: { value } } as any;
}

/** 兼容旧受控写法（value + onChange(e=>e.target.value)）的 glisse Input / Slider，原生类型自动回退。 */
export const GInput = forwardRef<HTMLInputElement, GInputProps>(function GInput(
  { className, onChange, value, defaultValue, size, type, ...rest }, ref,
) {
  if (type === 'range') {
    const { min, max, step, disabled, id, style, 'aria-label': ariaLabel, ...sliderRest } = rest as any;
    const num = Number(value ?? 0);
    return (
      <LGSlider
        ref={ref as any}
        className={className}
        value={Number.isFinite(num) ? num : 0}
        min={min !== undefined ? Number(min) : 0}
        max={max !== undefined ? Number(max) : 100}
        step={step !== undefined ? Number(step) : 1}
        disabled={disabled}
        id={id}
        style={style}
        aria-label={ariaLabel}
        onValueChange={(v: number) => onChange?.(legacyEvent(String(v)))}
        {...sliderRest}
      />
    );
  }
  if (type && ['checkbox', 'radio', 'color', 'file'].includes(type)) {
    return <input ref={ref} className={className} type={type} value={value} defaultValue={defaultValue} onChange={onChange as any} {...rest} />;
  }
  const tokens = String(className || '').split(/\s+/).filter(Boolean).filter((t) => t !== 'input');
  const gsize: GSize = (size === 'sm' || size === 'md' || size === 'lg') ? size : undefined;
  return (
    <LGInput
      ref={ref}
      type={type}
      className={tokens.join(' ') || undefined}
      value={value === undefined || value === null ? undefined : String(value)}
      defaultValue={defaultValue === undefined || defaultValue === null ? undefined : String(defaultValue)}
      onValueChange={(v: string) => onChange?.(legacyEvent(v))}
      size={gsize}
      {...(rest as any)}
    />
  );
});

function collectOptions(children: ReactNode): SelectItem[] {
  const out: SelectItem[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    const props = child.props as any;
    if (child.type === 'option') {
      const raw = props.children;
      const label = Array.isArray(raw) ? raw.join('') : String(raw ?? props.value ?? '');
      out.push({ value: String(props.value ?? label), label, disabled: !!props.disabled });
    } else if (props && props.children) {
      out.push(...collectOptions(props.children));
    }
  });
  return out;
}

/** 兼容 <select><option/></select> 写法的 glisse Select。 */
export const GSelect = forwardRef<HTMLSelectElement, any>(function GSelect(
  { className, children, onChange, value, defaultValue, size, ...rest }, ref,
) {
  const items = collectOptions(children);
  if (!items.length) {
    return <select ref={ref} className={className} value={value} defaultValue={defaultValue} onChange={onChange} {...rest}>{children}</select>;
  }
  return (
    <LGSelect
      ref={ref}
      items={items}
      className={className}
      value={value === undefined || value === null ? undefined : String(value)}
      defaultValue={defaultValue === undefined || defaultValue === null ? undefined : String(defaultValue)}
      onValueChange={(v: string) => onChange?.(legacyEvent(v))}
      size={size === 'sm' || size === 'md' || size === 'lg' ? size : undefined}
      {...rest}
    />
  );
});

export interface GlassPanelProps extends HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
  variant?: 'regular' | 'clear';
}

/** 用 glisse Glass 材质渲染的容器（保留旧的 panel 等 class 以维持布局与子选择器）。 */
export const GlassPanel = forwardRef<HTMLDivElement, GlassPanelProps>(function GlassPanel({ className, children, ...rest }, ref) {
  return <Glass ref={ref} className={cn('glisse-panel', className)} {...rest}>{children}</Glass>;
});

export { Glass as LGGlass, LGButton, LGInput, LGSelect, LGSlider, LGSwitch };
export { Dialog as LGDialog, Modal as LGModal, Progress as LGProgress, SegmentedControl as LGSegmentedControl, Toolbar as LGToolbar, TabBar as LGTabBar, SearchField as LGSearchField, Spinner as LGSpinner } from 'glisse';
