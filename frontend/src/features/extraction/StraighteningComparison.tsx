import { useTranslation } from 'react-i18next';
import type { StraighteningPreview } from '../../api/schemas';

const MAX_DEGREE_FRACTION_DIGITS = 2;
const IMAGE_ALT_KEYS = {
  before: { singlePage: 'result.beforeStraighteningAlt', perPage: 'result.beforeStraighteningAltPage' },
  after: { singlePage: 'result.afterStraighteningAlt', perPage: 'result.afterStraighteningAltPage' },
} as const;

type ImageAltKeys = (typeof IMAGE_ALT_KEYS)[keyof typeof IMAGE_ALT_KEYS];

type StraighteningComparisonProps = {
  preview: StraighteningPreview;
  pageNumber: number | null;
};

type ComparedPageProps = {
  label: string;
  imageUrl: string;
  imageAlt: string;
};

/** Level guide lines over the page make a small tilt visible against them. */
const ComparedPage = ({ label, imageUrl, imageAlt }: ComparedPageProps) => (
  <figure className="straightening__page">
    <figcaption className="straightening__label">{label}</figcaption>
    <div className="straightening__frame">
      <img className="straightening__image" src={imageUrl} alt={imageAlt} />
      <div className="straightening__guides" aria-hidden="true" />
    </div>
  </figure>
);

/** The page before and after it was turned level: for checking straightening in development. */
export const StraighteningComparison = ({ preview, pageNumber }: StraighteningComparisonProps) => {
  const { t, i18n } = useTranslation('extraction');
  const degreesFormatter = new Intl.NumberFormat(i18n.language, {
    style: 'unit',
    unit: 'degree',
    unitDisplay: 'narrow',
    maximumFractionDigits: MAX_DEGREE_FRACTION_DIGITS,
  });

  const describeImage = (altKeys: ImageAltKeys): string =>
    pageNumber === null ? t(altKeys.singlePage) : t(altKeys.perPage, { number: pageNumber });

  const describeTurn = (): string => {
    if (preview.tiltDegrees === 0) {
      return t('result.alreadyLevel');
    }
    const angle = degreesFormatter.format(Math.abs(preview.tiltDegrees));
    return preview.tiltDegrees > 0
      ? t('result.turnedClockwise', { angle })
      : t('result.turnedAnticlockwise', { angle });
  };

  return (
    <div className="straightening">
      <div className="straightening__pages">
        <ComparedPage
          label={t('result.beforeStraightening')}
          imageUrl={preview.uploadedImageDataUrl}
          imageAlt={describeImage(IMAGE_ALT_KEYS.before)}
        />
        <ComparedPage
          label={t('result.afterStraightening')}
          imageUrl={preview.straightenedImageDataUrl}
          imageAlt={describeImage(IMAGE_ALT_KEYS.after)}
        />
      </div>
      <p className="straightening__caption">{describeTurn()}</p>
    </div>
  );
};
