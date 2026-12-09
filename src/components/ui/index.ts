// Sistema de diseño de GastroOS: punto de entrada único de los componentes base.
// Ver docs/apple-design-system/04-COMPONENTES.md y la skill .claude/skills/gastroos-apple-design.
export { Icon, type IconName } from './Icon'
export { Button, IconButton, ButtonLink, ButtonGroup, buttonClass, type ButtonVariant, type ButtonSize } from './Button'
export {
    FormField, Input, Textarea, Select, SearchInput, CurrencyInput, Checkbox, Switch, SegmentedControl,
    QuantityControl, normalizeSearch, PhoneInput, PHONE_KEYPAD_PROPS, phoneDigits, type SegmentOption,
} from './Field'
export { Modal, AlertDialog, Drawer, type ModalSize, type AlertTone } from './Overlay'
export { ToastProvider, useToast, type ToastTone } from './Toast'
export {
    Spinner, LoadingState, Skeleton, EmptyState, ErrorState, InlineAlert, Badge, StatusIndicator, ProgressBar, Steps,
    type BadgeTone, type StatusTone, type InlineTone,
} from './Feedback'
export {
    Card, CardHeader, StatCard, SectionHeader, ListGroup, ListRow, DataTable, Pagination, Toolbar, Chips, Tabs, Avatar,
    KeyValue, Divider, type Column,
} from './Data'
export { Page, PageHeader, Section } from './Page'
