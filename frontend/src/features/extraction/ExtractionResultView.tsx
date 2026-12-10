import { TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ResultPage } from '../../api/schemas';
import { FormCanvas } from '../../components/FormCanvas';
import { PageSwitcher } from '../../components/PageSwitcher';
import { formatDurationInSeconds } from '../../utils/formatDuration';
import { pageAt } from '../../utils/pages';
import { toImageSize } from '../templates/boxGeometry';
import { ExtractedValuesPanel } from './ExtractedValuesPanel';
import { ExtractionSummary } from './ExtractionSummary';
import {
  buildExtractionJson,
  isReadFieldView,
  toFieldViews,
  type EditedValues,
  type ExtractionProgress,
} from './extractionView';
import { JsonPanel } from './JsonPanel';
import { PreviewViewToggles, type PreviewView } from './PreviewViewToggles';
import { ResultFieldBox } from './ResultFieldBox';
import { StraighteningComparison } from './StraighteningComparison';

const AlignmentWarning = ({ pages }: { pages: ResultPage[] }) => {
  const { t, i18n } = useTranslation('extraction');
  const unalignedPageNumbers = pages
    .filter((page) => !page.isAligned)
    .map((page) => String(page.scanPageNumber));
  if (unalignedPageNumbers.length === 0) {
    return null;
  }
  const listFormatter = new Intl.ListFormat(i18n.language, { type: 'conjunction' });
  const message =
    pages.length > 1
      ? t('result.notAlignedPages', {
          count: unalignedPageNumbers.length,
          pages: listFormatter.format(unalignedPageNumbers),
        })
      : t('result.notAligned');

  return (
    <div className="banner banner--warning">
      <TriangleAlert aria-hidden="true" className="icon icon--md banner__icon" />
      <p>{message}</p>
    </div>
  );
};

export const ExtractionResultView = ({ progress }: { progress: ExtractionProgress }) => {
  const { t, i18n } = useTranslation('extraction');
  const [editedValues, setEditedValues] = useState<EditedValues>({});
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [previewView, setPreviewView] = useState<PreviewView>('scan');
  const fieldViews = toFieldViews(progress, editedValues);
  const { templateId, templateName, durationMs } = progress;
  const currentPage = pageAt(progress.pages, currentPageIndex);
  const imageSize = toImageSize(currentPage);
  const isMultiPage = progress.pages.length > 1;
  const percentFormatter = new Intl.NumberFormat(i18n.language, { style: 'percent' });
  const currentPageFields = fieldViews.filter((field) => field.pageIndex === currentPage.pageIndex);
  const imageAlt = isMultiPage
    ? t('result.imageAltPage', { number: currentPage.pageIndex + 1 })
    : t('result.imageAlt');
  const hasStraighteningPreview = progress.pages.some((page) => page.straighteningPreview !== undefined);
  const straighteningPreview =
    previewView === 'straightening' ? currentPage.straighteningPreview : undefined;

  const updateValue = (fieldId: string, value: string) =>
    setEditedValues((current) => ({ ...current, [fieldId]: value }));


  return (
    <div className="result">
      <ExtractionSummary fieldViews={fieldViews} durationMs={durationMs} />
      <AlignmentWarning pages={progress.pages} />
      <div className="result__body">
        <section className="panel result__preview" aria-labelledby="result-preview-heading">
          <div className="panel__header">
            <h2 id="result-preview-heading" className="panel__title">
              {t('result.previewHeading')}
            </h2>
            <PreviewViewToggles
              view={previewView}
              canCompareStraightening={hasStraighteningPreview}
              onViewChange={setPreviewView}
            />
          </div>
          <PageSwitcher
            pageCount={progress.pages.length}
            currentPageIndex={currentPageIndex}
            onPageChange={setCurrentPageIndex}
            getPageNumber={(pageIndex) => pageAt(progress.pages, pageIndex).pageIndex + 1}
          />
          {straighteningPreview === undefined ? (
            <FormCanvas imageUrl={currentPage.imageDataUrl} imageSize={imageSize} imageAlt={imageAlt}>
              {currentPageFields.map((field) => (
                <ResultFieldBox key={field.fieldId} field={field} imageSize={imageSize} />
              ))}
            </FormCanvas>
          ) : (
            <StraighteningComparison
              preview={straighteningPreview}
              pageNumber={isMultiPage ? currentPage.pageIndex + 1 : null}
            />
          )}
        </section>
        <ExtractedValuesPanel
          fieldViews={currentPageFields}
          pageNumber={isMultiPage ? currentPage.pageIndex + 1 : null}
          availableChecks={{
            boxCheck: fieldViews.some((field) => isReadFieldView(field) && field.boxCheck !== undefined),
            writingLines: fieldViews.some(
              (field) => isReadFieldView(field) && field.writingLines !== undefined,
            ),
          }}
          formatConfidence={(confidence) => percentFormatter.format(confidence)}
          formatDuration={(durationMs) => formatDurationInSeconds(durationMs, i18n.language)}
          onValueChange={updateValue}
        />
      </div>
      {durationMs !== null && (
        <JsonPanel
          json={buildExtractionJson(
            { templateId, templateName, durationMs },
            fieldViews.filter(isReadFieldView),
          )}
        />
      )}
    </div>
  );
};
