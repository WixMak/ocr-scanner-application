import { RotateCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export type PreviewView = 'scan' | 'straightening';

type PreviewViewTogglesProps = {
  view: PreviewView;
  canCompareStraightening: boolean;
  onViewChange: (view: PreviewView) => void;
};

export const PreviewViewToggles = ({ view, canCompareStraightening, onViewChange }: PreviewViewTogglesProps) => {
  const { t } = useTranslation('extraction');

  if (!canCompareStraightening) {
    return null;
  }

  const toggle = (toggledView: PreviewView) => onViewChange(view === toggledView ? 'scan' : toggledView);

  return (
    <div className="result__view-toggles">
      <button
        type="button"
        className="button button--secondary button--small result__view-toggle"
        aria-pressed={view === 'straightening'}
        onClick={() => toggle('straightening')}
      >
        <RotateCw aria-hidden="true" className="icon icon--sm" />
        {t('result.compareStraighteningToggle')}
      </button>
    </div>
  );
};
