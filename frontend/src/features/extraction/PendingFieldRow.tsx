import { StatusBadge } from '../../components/StatusBadge';
import type { PendingFieldView } from './extractionView';

export const PendingFieldRow = ({ field }: { field: PendingFieldView }) => (
  <li className="extracted-row extracted-row--reading">
    <div className="extracted-row__header">
      <span className="extracted-row__label">{field.label || field.key}</span>
      <StatusBadge status={field.displayStatus} />
    </div>
  </li>
);
