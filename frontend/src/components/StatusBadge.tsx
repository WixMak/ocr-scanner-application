import {
  CircleCheck,
  CircleMinus,
  LoaderCircle,
  PencilLine,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { FieldStatus } from '../api/schemas';

export type DisplayStatus = FieldStatus | 'edited';

/** A field still being read has no value or status of its own yet. */
type BadgeStatus = DisplayStatus | 'reading';

const STATUS_ICONS: Record<BadgeStatus, LucideIcon> = {
  confirmed: CircleCheck,
  review: TriangleAlert,
  empty: CircleMinus,
  edited: PencilLine,
  reading: LoaderCircle,
};

export const StatusBadge = ({ status }: { status: BadgeStatus }) => {
  const { t } = useTranslation();
  const Icon = STATUS_ICONS[status];

  return (
    <span className={`status-badge status-badge--${status}`}>
      <Icon aria-hidden="true" className="icon icon--sm" />
      {t(`fieldStatus.${status}`)}
    </span>
  );
};
