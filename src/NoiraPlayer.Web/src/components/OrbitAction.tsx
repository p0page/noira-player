import { Play, type LucideIcon } from 'lucide-react';
import { Focusable, type FocusableProps } from '../focus/Focusable';

type OrbitActionProps = FocusableProps & { icon?: LucideIcon };

export function OrbitAction({ icon: Icon = Play, className = '', children, ...props }: OrbitActionProps) {
  return (
    <Focusable {...props} className={`orbit-action ${className}`}>
      <span className="play-orbit" aria-hidden="true">
        <Icon fill={Icon === Play ? 'currentColor' : 'none'} />
      </span>
      {children}
    </Focusable>
  );
}
