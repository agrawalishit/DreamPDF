import type { ReactNode } from 'react';
import { IS_PHONE } from '../../lib/phone';
import { Button, cx, type ButtonProps } from '../ui';

interface Action {
  label: ReactNode;
  icon?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  /** Why it's disabled (hover text). */
  why?: string;
  /** Hover text, if it adds something to the label. */
  tip?: string;
  danger?: boolean;
}

function ActionButton({ a, variant, className, ...rest }: { a: Action; variant: ButtonProps['variant']; className?: string }) {
  return (
    <Button
      variant={a.danger ? 'danger' : variant}
      className={className}
      disabled={a.disabled}
      onClick={a.onClick}
      tip={a.tip ?? (a.disabled ? a.why : undefined)}
      why={a.tip ? a.why : undefined}
      {...rest}
    >
      {a.icon} {a.label}
    </Button>
  );
}

/**
 * A dialog's buttons. On the PC as in Windows: the main button first, Cancel at the far right; a
 * phone keeps the main button last. `start` (Remove, Add) and `note` stay on the left. Enter presses
 * the main button, unless `enter` is false (it would lose or overwrite something).
 */
export function DialogButtons({
  start,
  note,
  main,
  extra,
  onCancel,
  cancel = 'Cancel',
  enter = true,
}: {
  start?: Action;
  note?: ReactNode;
  main?: Action;
  /** A second way to finish, beside the main button. */
  extra?: Action;
  onCancel?: () => void;
  cancel?: string;
  enter?: boolean;
}) {
  const mainButton = main && <ActionButton key="main" a={main} variant="primary" {...(enter && { 'data-main': '' })} />;
  const extraButton = extra && <ActionButton key="extra" a={extra} variant="outline" />;
  const cancelButton = onCancel && (
    <Button key="cancel" variant="outline" onClick={onCancel}>
      {cancel}
    </Button>
  );
  return (
    <>
      {start && <ActionButton a={start} variant="outline" className={cx(!note && 'mr-auto')} />}
      {note && <p className={cx('mr-auto self-center text-xs leading-snug text-ink-muted', start && 'pl-1')}>{note}</p>}
      {IS_PHONE ? [cancelButton, extraButton, mainButton] : [mainButton, extraButton, cancelButton]}
    </>
  );
}
