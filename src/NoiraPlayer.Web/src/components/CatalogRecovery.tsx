import { RotateCw } from 'lucide-react';
import { OrbitAction } from './OrbitAction';
import { FocusScope } from '../focus/FocusScope';
import { restoreProps, useContentFocus } from '../focus/usePageFocus';
import type { ReturnIntent } from '../focus/entryPolicy';
import { bilingual } from '../i18n';
import type { FocusRestoreRequest } from '../navigation/focusRequests';

interface CatalogRecoveryProps {
  error: string;
  hint?: string;
  retryLabel: string;
  scopeKey: string;
  retryFocusKey: string;
  restoreRequest?: FocusRestoreRequest | null;
  onRetry: (intent: ReturnIntent) => void;
}

export function CatalogRecovery({
  error, hint, retryLabel, scopeKey, retryFocusKey, restoreRequest, onRetry,
}: CatalogRecoveryProps) {
  const { clock } = useContentFocus();
  return (
    <div className="catalog-recovery">
      <div role="alert">
        <p>{error}</p>
        {hint ? <p className="catalog-recovery__hint">{hint}</p> : null}
      </div>
      <FocusScope
        defaultFocusKey={retryFocusKey}
        {...restoreProps(scopeKey, restoreRequest)}
        orderedKeys={[retryFocusKey]}
        scopeKey={scopeKey}
      >
        <OrbitAction
          aria-label={retryLabel}
          className="catalog-recovery__retry"
          icon={RotateCw}
          focusKey={retryFocusKey}
          onSelect={() => onRetry(clock.capture(null))}
        >
          {bilingual('重试', 'Retry')}
        </OrbitAction>
      </FocusScope>
    </div>
  );
}
