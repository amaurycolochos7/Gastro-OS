'use client'

import {
    forwardRef,
    useId,
    type InputHTMLAttributes,
    type ReactNode,
    type SelectHTMLAttributes,
    type TextareaHTMLAttributes,
} from 'react'
import { Icon, type IconName } from './Icon'

/* ── FormField: etiqueta + control + ayuda + error asociados ────────────── */
export function FormField({
    label,
    htmlFor,
    hint,
    error,
    optional,
    trailing,
    children,
    className,
}: {
    label?: ReactNode
    htmlFor?: string
    hint?: ReactNode
    error?: ReactNode
    optional?: boolean
    trailing?: ReactNode
    children: ReactNode
    className?: string
}) {
    return (
        <div className={['ui-field', className].filter(Boolean).join(' ')}>
            {label && (
                <label className="ui-field__label" htmlFor={htmlFor}>
                    <span>
                        {label}
                        {optional && <span className="ui-field__optional"> (opcional)</span>}
                    </span>
                    {trailing}
                </label>
            )}
            {children}
            {error ? (
                <div className="ui-field__error" role="alert" id={htmlFor ? `${htmlFor}-error` : undefined}>
                    <Icon name="alertCircle" size={16} />
                    <span>{error}</span>
                </div>
            ) : hint ? (
                <div className="ui-field__hint" id={htmlFor ? `${htmlFor}-hint` : undefined}>{hint}</div>
            ) : null}
        </div>
    )
}

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'prefix'> & {
    size?: 'md' | 'lg'
    invalid?: boolean
    leadingIcon?: IconName
    prefix?: ReactNode
    trailing?: ReactNode
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
    { size = 'md', invalid, leadingIcon, prefix, trailing, className, ...rest },
    ref,
) {
    const input = (
        <input
            ref={ref}
            className={['ui-input', size === 'lg' && 'ui-input--lg', className].filter(Boolean).join(' ')}
            aria-invalid={invalid || undefined}
            {...rest}
        />
    )
    if (!leadingIcon && !prefix && !trailing) return input
    return (
        <div className={['ui-affix', (leadingIcon || prefix) && 'ui-affix--start', trailing && 'ui-affix--end'].filter(Boolean).join(' ')}>
            {(leadingIcon || prefix) && (
                <span className="ui-affix__start">{leadingIcon ? <Icon name={leadingIcon} size={18} /> : prefix}</span>
            )}
            {input}
            {trailing && <span className="ui-affix__end">{trailing}</span>}
        </div>
    )
})

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(
    function Textarea({ invalid, className, ...rest }, ref) {
        return <textarea ref={ref} className={['ui-textarea', className].filter(Boolean).join(' ')} aria-invalid={invalid || undefined} {...rest} />
    },
)

export const Select = forwardRef<HTMLSelectElement, Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> & { invalid?: boolean; size?: 'md' | 'lg' }>(
    function Select({ invalid, size = 'md', className, children, ...rest }, ref) {
        return (
            <select ref={ref} className={['ui-select', size === 'lg' && 'ui-select--lg', className].filter(Boolean).join(' ')} aria-invalid={invalid || undefined} {...rest}>
                {children}
            </select>
        )
    },
)

/** Solo dígitos: quita letras, espacios, guiones y "+" (pegados o escritos). */
export function phoneDigits(v: string) {
    return (v || '').replace(/\D/g, '')
}

/**
 * Atributos para cualquier campo de teléfono/WhatsApp: el teclado del celular o iPad abre en modo
 * numérico (sin letras). `type="tel"` queda como respaldo para iOS anteriores a 12.2.
 */
export const PHONE_KEYPAD_PROPS = {
    type: 'tel',
    inputMode: 'numeric',
    pattern: '[0-9]*',
    autoCorrect: 'off',
    autoCapitalize: 'off',
    spellCheck: false,
} as const

/** Campo de teléfono/WhatsApp: teclado numérico y solo acepta dígitos. `onChange` recibe el texto ya limpio. */
export const PhoneInput = forwardRef<HTMLInputElement, Omit<InputProps, 'type' | 'inputMode' | 'onChange' | 'value'> & {
    value: string
    onChange: (digits: string) => void
}>(function PhoneInput({ value, onChange, maxLength = 15, ...rest }, ref) {
    return (
        <Input
            ref={ref}
            {...PHONE_KEYPAD_PROPS}
            maxLength={maxLength}
            value={value}
            onChange={(e) => onChange(phoneDigits(e.target.value).slice(0, maxLength))}
            {...rest}
        />
    )
})

/** Búsqueda: tolera acentos y mayúsculas mediante `normalizeSearch`. */
export function SearchInput({
    value,
    onChange,
    placeholder = 'Buscar',
    label = 'Buscar',
    autoFocus,
    inputRef,
    className,
    onKeyDown,
}: {
    value: string
    onChange: (v: string) => void
    placeholder?: string
    label?: string
    autoFocus?: boolean
    inputRef?: React.Ref<HTMLInputElement>
    className?: string
    onKeyDown?: React.KeyboardEventHandler<HTMLInputElement>
}) {
    return (
        <div className={['ui-affix ui-affix--start ui-search', value && 'ui-affix--end', className].filter(Boolean).join(' ')} role="search">
            <span className="ui-affix__start"><Icon name="search" size={18} /></span>
            <input
                ref={inputRef}
                type="search"
                className="ui-input"
                value={value}
                placeholder={placeholder}
                aria-label={label}
                autoFocus={autoFocus}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                onChange={(e) => onChange(e.target.value)}
                onKeyDown={onKeyDown}
            />
            {value && (
                <span className="ui-affix__end">
                    <button type="button" className="ui-search__clear" aria-label="Borrar búsqueda" onClick={() => onChange('')}>
                        <Icon name="x" size={16} />
                    </button>
                </span>
            )}
        </div>
    )
}

/** Quita acentos y pasa a minúsculas para comparar textos de búsqueda. */
export function normalizeSearch(s: string) {
    return (s || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .trim()
}

export const CurrencyInput = forwardRef<HTMLInputElement, Omit<InputProps, 'type' | 'prefix'> & { hero?: boolean }>(function CurrencyInput(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    { hero, className, onChange, size, invalid, leadingIcon, trailing, ...rest },
    ref,
) {
    return (
        <div className={['ui-affix ui-affix--start ui-currency', hero && 'ui-currency--hero', className].filter(Boolean).join(' ')}>
            <span className="ui-affix__start">$</span>
            <input
                ref={ref}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                className="ui-input"
                aria-invalid={invalid || undefined}
                onChange={(e) => {
                    // Solo dígitos y un punto decimal (misma regla que el cobro original).
                    const cleaned = e.target.value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1')
                    if (cleaned !== e.target.value) e.target.value = cleaned
                    onChange?.(e)
                }}
                {...rest}
            />
        </div>
    )
})

export function Checkbox({
    checked,
    onChange,
    label,
    description,
    disabled,
    id,
}: {
    checked: boolean
    onChange: (v: boolean) => void
    label: ReactNode
    description?: ReactNode
    disabled?: boolean
    id?: string
}) {
    const auto = useId()
    const cid = id || auto
    return (
        <label className="ui-check" htmlFor={cid}>
            <input id={cid} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
            <span className="ui-check__text">
                <span>{label}</span>
                {description && <span className="ui-check__desc">{description}</span>}
            </span>
        </label>
    )
}

export function Switch({
    checked,
    onChange,
    label,
    disabled,
    id,
}: {
    checked: boolean
    onChange: (v: boolean) => void
    /** Nombre accesible (obligatorio aunque el texto visible esté en otra parte). */
    label: string
    disabled?: boolean
    id?: string
}) {
    return (
        <span className="ui-switch">
            <input
                id={id}
                type="checkbox"
                role="switch"
                aria-checked={checked}
                aria-label={label}
                checked={checked}
                disabled={disabled}
                onChange={(e) => onChange(e.target.checked)}
            />
            <span className="ui-switch__track" aria-hidden="true" />
        </span>
    )
}

export type SegmentOption<T extends string> = { value: T; label: ReactNode; icon?: IconName; disabled?: boolean }

export function SegmentedControl<T extends string>({
    value,
    onChange,
    options,
    label,
    size = 'md',
    className,
}: {
    value: T
    onChange: (v: T) => void
    options: SegmentOption<T>[]
    label: string
    size?: 'md' | 'lg'
    className?: string
}) {
    return (
        <div className={['ui-segmented', size === 'lg' && 'ui-segmented--lg', className].filter(Boolean).join(' ')} role="radiogroup" aria-label={label}>
            {options.map((o) => (
                <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={o.value === value}
                    disabled={o.disabled}
                    className="ui-segmented__item"
                    onClick={() => onChange(o.value)}
                >
                    {o.icon && <Icon name={o.icon} size={16} />}
                    <span>{o.label}</span>
                </button>
            ))}
        </div>
    )
}

export function QuantityControl({
    value,
    onDecrement,
    onIncrement,
    min = 0,
    size = 'md',
    label = 'Cantidad',
}: {
    value: number
    onDecrement: () => void
    onIncrement: () => void
    min?: number
    size?: 'md' | 'lg'
    label?: string
}) {
    return (
        <div className={['ui-qty', size === 'lg' && 'ui-qty--lg'].filter(Boolean).join(' ')} role="group" aria-label={label}>
            <button type="button" className="ui-qty__btn" onClick={onDecrement} disabled={value <= min} aria-label={value <= 1 ? 'Quitar' : 'Restar uno'}>
                <Icon name={value <= 1 && min === 0 ? 'trash' : 'minus'} size={18} />
            </button>
            <span className="ui-qty__value" aria-live="polite">{value}</span>
            <button type="button" className="ui-qty__btn" onClick={onIncrement} aria-label="Sumar uno">
                <Icon name="plus" size={18} />
            </button>
        </div>
    )
}
